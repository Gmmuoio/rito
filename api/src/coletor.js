// Coletor do token: o certificado do advogado (A3 no token USB, ou A1 instalado no Windows) fica no computador dele.
// Um programa pequeno (coletor/rito-coletor.cmd) roda lá, busca as tarefas aqui e faz a conexão com o MNI do PJe usando
// o certificado da máquina. O Rito monta as consultas, lê as respostas e grava no processo; a chave nunca sai do token.
//
// Rotas do advogado (com login): parear o computador, configurar o endereço do MNI de cada tribunal, pedir um teste ou
// uma coleta, acompanhar o andamento e o registro (log).
// Rotas do coletor (/api/coletor/agente/*, só com o token de escopo "coletor"): olá, próxima tarefa, resultado de cada
// processo, linha de log e fim.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { banco, ctx, linha, linhas, query, transacao, comConta, foraDoContexto } from './db.js';
import { falha, texto, opcao, inteiro } from './http.js';
import { exigirJuridico, exigirAdvogado, contextoProcessos } from './auth.js';
import { decifrar, CONTEXTO } from './segredos.js';
import { registrarAuditoria } from './auditoria.js';
import { envelopeConsulta, separarMtom, lerRespostaSegura, validarEndpoint, consultarProcessoMni, lerCertificado, ErroMni } from './mni.js';
import { gravarConsultaMni, fusoDoTribunal, semMniDoPje } from './mni-gravar.js';

const PASTA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'coletor');
export const SOAP_ACTION = 'http://www.cnj.jus.br/servico-intercomunicacao-2.2.2/consultarProcesso';
export const VERSAO_COLETOR = '1.0.0';
const ONLINE_S = 25;          // o coletor pergunta a cada 3 s (10 s se o Rito falhar); 25 s sem notícia = fechado
const ESPERA_MIN = 2;         // pedido que nenhum coletor pegou em 2 min = erro (o programa foi fechado)
const TRAVADA_MIN = 10;       // tarefa em andamento sem notícia por 10 min = erro
const MAX_PROCESSOS = 500;
const MAX_COLETORES = 3;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

// ---------- registro ----------
export async function registrarLog({ coletaId = null, coletorId = null, usuarioId = null, processoId = null, nivel = 'info', origem = 'servidor', mensagem }) {
  await query(`INSERT INTO coleta_log (coleta_id, coletor_id, usuario_id, processo_id, nivel, origem, mensagem)
    VALUES ($1, $2, $3, $4, $5, $6, $7)`, [coletaId, coletorId, usuarioId, processoId, nivel, origem, String(mensagem).slice(0, 1000)]);
}

const apresentarColetor = (c) => ({
  id: c.id, nome: c.nome, maquina: c.maquina, versao: c.versao, certificado: c.certificado, ultimo_contato: c.ultimo_contato,
  online: !!c.ultimo_contato && Date.now() - new Date(c.ultimo_contato).getTime() < ONLINE_S * 1000, criado_em: c.criado_em,
  // o arquivo que está rodando é o que o Rito publicou? (null = coletor de versão antiga, que não manda o hash)
  arquivo_confere: c.arquivo_confere ?? null,
});

// o programa exatamente como é baixado (com o endereço deste Rito e quebras de linha do Windows) e o SHA-256 desses
// bytes: o advogado confere o arquivo com Get-FileHash e o próprio coletor manda o hash no "olá"
function programaDoColetor(req) {
  const conteudo = fs.readFileSync(path.join(PASTA, 'rito-coletor.cmd'), 'utf8').replace('__RITO_SERVIDOR__', urlPublica(req)).replace(/\r?\n/g, '\r\n');
  return { conteudo, sha256: crypto.createHash('sha256').update(Buffer.from(conteudo, 'utf8')).digest('hex') };
}

// tribunal -> { endpoint, cpf, senha } do advogado: endereço do coletor; se não tiver, o da credencial do MNI
async function enderecosDe(usuarioId) {
  const mapa = new Map();
  for (const c of await linhas('SELECT conta_id, usuario_id, tribunal, endpoint, cpf, senha_cifrada FROM credenciais_mni WHERE usuario_id = $1', [usuarioId])) {
    mapa.set(c.tribunal, { tribunal: c.tribunal, endpoint: c.endpoint, cpf: c.cpf, senhaCifrada: c.senha_cifrada, ctx: CONTEXTO.pje(c.conta_id, c.usuario_id), fonte: 'credencial' });
  }
  for (const c of await linhas('SELECT tribunal, endpoint, cpf FROM coletor_tribunais WHERE usuario_id = $1', [usuarioId])) {
    const antes = mapa.get(c.tribunal);
    // senha do PJe salva na credencial vai junto se o endereço for o mesmo (alguns tribunais pedem CPF + senha mesmo com certificado)
    mapa.set(c.tribunal, { tribunal: c.tribunal, endpoint: c.endpoint, cpf: c.cpf || antes?.cpf || null,
      senhaCifrada: antes && antes.endpoint === c.endpoint ? antes.senhaCifrada : null, ctx: antes?.ctx, fonte: 'coletor' });
  }
  return mapa;
}

const ultimaVarredura = new Map(); // escritório → quando varreu (o coletor pergunta a cada 3 s)
async function expirarTravadas({ sempre = false } = {}) {
  const conta = ctx()?.contaId || 0;
  if (!sempre && Date.now() - (ultimaVarredura.get(conta) || 0) < 30000) return;
  ultimaVarredura.set(conta, Date.now());
  const travadas = await linhas(`UPDATE coletas SET status = 'erro', concluido_em = now(), atualizado_em = now(),
      resumo = CASE WHEN status = 'pendente' THEN 'O Rito Coletor não pegou o pedido (o programa estava fechado?).' ELSE 'O coletor parou de responder.' END
    WHERE (status = 'andamento' AND atualizado_em < now() - make_interval(mins => $1))
       OR (status = 'pendente' AND criado_em < now() - make_interval(mins => $2)) RETURNING id, usuario_id, resumo`, [TRAVADA_MIN, ESPERA_MIN]);
  for (const t of travadas) {
    await query(`UPDATE coleta_itens SET status = 'erro', erro = 'não processado' WHERE coleta_id = $1 AND status = 'pendente'`, [t.id]);
    await registrarLog({ coletaId: t.id, usuarioId: t.usuario_id, nivel: 'erro', mensagem: `${t.resumo} Pedido encerrado.` });
    await salvarValidacao(t.id);
  }
}

// texto curto e seguro vindo do coletor
const curto = (v, max = 200) => (v === undefined || v === null ? null : String(v).replace(/[\u0000-\u001f]/g, ' ').slice(0, max));
function certificadoDoColetor(c) {
  if (!c || typeof c !== 'object') return null;
  return {
    titular: curto(c.titular), cpf: /^\d{11}$/.test(String(c.cpf || '')) ? String(c.cpf) : null, emissor: curto(c.emissor),
    valido_ate: curto(c.valido_ate, 40), impressao: curto(c.impressao, 80), icp_brasil: c.icp_brasil === true,
    origem: opcao(c.origem, ['token', 'windows', 'arquivo'], { campo: 'origem', padrao: 'windows' }),
  };
}

// ---------- validação: ao fim de cada teste/coleta, o relatório completo fica salvo (para conferir depois) ----------
// mascara CPF/CNPJ e números longos do que veio do tribunal (o relatório serve para validar, não para guardar dados)
export const mascarar = (t) => String(t ?? '').replace(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}|\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g, '•••');
export async function salvarValidacao(coletaId) {
  try {
    const c = await linha('SELECT * FROM coletas WHERE id = $1', [coletaId]);
    if (!c || ['pendente', 'andamento'].includes(c.status)) return null;
    const col = c.coletor_id ? await linha('SELECT id, nome, maquina, versao, certificado FROM coletores WHERE id = $1', [c.coletor_id]) : null;
    const creds = c.modo === 'servidor' ? await linhas(`SELECT tribunal, endpoint, senha_cifrada IS NOT NULL AS usa_senha, pfx_cifrado IS NOT NULL AS usa_a1, certificado
      FROM credenciais_mni WHERE usuario_id = $1 ORDER BY tribunal`, [c.usuario_id]) : [];
    const us = await linha('SELECT nome FROM usuarios WHERE id = $1', [c.usuario_id]);
    const itens = await linhas(`SELECT i.tribunal, p.numero_cnj, i.status, i.erro, i.duracao_ms, i.detalhe FROM coleta_itens i
      LEFT JOIN processos p ON p.id = i.processo_id WHERE i.coleta_id = $1 ORDER BY i.id`, [c.id]);
    const log = await linhas('SELECT em, origem, nivel, mensagem FROM coleta_log WHERE coleta_id = $1 ORDER BY id', [c.id]);
    const ok = c.status === 'concluida' && c.falhas === 0;
    const cert = col?.certificado || creds.find((x) => x.certificado)?.certificado || null;
    const relatorio = {
      gerado_em: new Date().toISOString(), servidor: process.env.RITO_URL_PUBLICA || null, versao_api: VERSAO_COLETOR,
      pedido: { id: c.id, tipo: c.tipo, modo: c.modo, status: c.status, resumo: c.resumo, total: c.total, ok: c.ok, falhas: c.falhas,
        criado_em: c.criado_em, iniciado_em: c.iniciado_em, concluido_em: c.concluido_em,
        duracao_s: c.iniciado_em && c.concluido_em ? Math.round((new Date(c.concluido_em) - new Date(c.iniciado_em)) / 100) / 10 : null },
      usuario: us?.nome || null,
      certificado: cert ? { titular: cert.titular, cpf: cert.cpf ? `•••.•••.${cert.cpf.slice(6, 9)}-${cert.cpf.slice(9)}` : null, emissor: cert.emissor,
        valido_ate: cert.valido_ate, icp_brasil: cert.icp_brasil ?? null, origem: cert.origem || (c.modo === 'servidor' ? 'A1 no site' : null) } : null,
      coletor: col ? { nome: col.nome, maquina: col.maquina, versao: col.versao } : null,
      credenciais: creds.map((x) => ({ tribunal: x.tribunal, endpoint: x.endpoint, usa_senha: x.usa_senha, usa_a1: x.usa_a1 })),
      itens, log,
    };
    const v = await linha(`INSERT INTO validacoes_token (usuario_id, coleta_id, tipo, modo, ok, resumo, relatorio) VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (conta_id, coleta_id) DO UPDATE SET ok = EXCLUDED.ok, resumo = EXCLUDED.resumo, relatorio = EXCLUDED.relatorio, criado_em = now()
      RETURNING id`, [c.usuario_id, c.id, c.tipo, c.modo, ok, c.resumo, JSON.stringify(relatorio)]);
    // uma linha no log do servidor (journal) para quem acompanha a validação
    console.log(`[validacao] #${v.id} pedido ${c.id} ${c.tipo}/${c.modo} ${ok ? 'OK' : 'FALHA'} · ${c.ok}/${c.total} · ${c.resumo || ''}`
      + (itens.some((i) => i.erro) ? ` · erros: ${[...new Set(itens.filter((i) => i.erro).map((i) => i.erro))].slice(0, 3).join(' | ')}` : ''));
    return v.id;
  } catch (e) {
    console.error(`validação do pedido ${coletaId}:`, e.message);
    return null;
  }
}

// ---------- no próprio site: credencial do PJe do advogado (CPF + senha e/ou A1 guardados cifrados) ----------
async function credenciaisDe(usuarioId) {
  const mapa = new Map();
  for (const c of await linhas('SELECT id, conta_id, usuario_id, tribunal, endpoint, cpf, senha_cifrada, pfx_cifrado, pfx_senha_cifrada FROM credenciais_mni WHERE usuario_id = $1 ORDER BY tribunal', [usuarioId])) {
    mapa.set(c.tribunal, { id: c.id, tribunal: c.tribunal, endpoint: c.endpoint, cpf: c.cpf, senhaCifrada: c.senha_cifrada, pfxCifrado: c.pfx_cifrado, pfxSenhaCifrada: c.pfx_senha_cifrada, ctx: CONTEXTO.pje(c.conta_id, c.usuario_id) });
  }
  return mapa;
}
const abrirCredencial = (c) => ({
  endpoint: c.endpoint, cpf: c.cpf, senha: decifrar(c.senhaCifrada, c.ctx),
  pfx: c.pfxCifrado ? Buffer.from(decifrar(c.pfxCifrado, c.ctx) || '', 'base64') : null, pfxSenha: decifrar(c.pfxSenhaCifrada, c.ctx),
});
const PAUSA_MS = Number(process.env.COLETA_PAUSA_MS ?? 400); // sem pressa: não sobrecarrega o tribunal

// roda depois da resposta, uma conexão por passo (não prende o banco durante a coleta inteira)
function rodarNoSite(u, coletaId) {
  const em = (fn) => comConta(u.conta_id, fn, contextoProcessos(u));
  foraDoContexto(() => setImmediate(() => executarNoSite(em, u, coletaId).catch(async (e) => {
    console.error(`coleta ${coletaId} no site:`, e);
    await em(async () => {
      await query(`UPDATE coletas SET status = 'erro', resumo = 'Erro interno na coleta.', concluido_em = now(), atualizado_em = now() WHERE id = $1 AND status = 'andamento'`, [coletaId]);
      await registrarLog({ coletaId, usuarioId: u.id, nivel: 'erro', mensagem: 'Erro interno na coleta. Tente de novo.' });
    }).catch(() => {});
  })));
}

async function consultarNoSite(em, u, coletaId, cred, processo) {
  const t0 = Date.now();
  try {
    const fuso = await em(() => fusoDoTribunal(cred.tribunal));
    const res = await consultarProcessoMni({ ...abrirCredencial(cred), numero: processo.numero_limpo, movimentos: false, fuso });
    const ms = Date.now() - t0;
    await em(async () => {
      const g = await gravarConsultaMni(processo.id, res);
      await query('INSERT INTO mni_acessos (usuario_id, processo_id, acao, ok) VALUES ($1, $2, $3, true)', [u.id, processo.id, 'consulta']);
      await query('UPDATE credenciais_mni SET ultimo_uso = now(), ultimo_erro = NULL WHERE id = $1', [cred.id]);
      await registrarLog({ coletaId, usuarioId: u.id, processoId: processo.id, nivel: 'ok',
        mensagem: `${processo.numero_cnj}: atualizado (${g.sigiloso ? 'segredo de justiça: guardada só a capa' : `${g.partes} partes, ${g.documentos} documentos`}${res.valor_causa != null ? `, valor da causa R$ ${res.valor_causa.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : ''}) em ${ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`}.` });
    });
    return { ok: true, ms };
  } catch (e) {
    if (!(e instanceof ErroMni)) throw e;
    await em(async () => {
      await query('UPDATE processos SET mni_erro = $2 WHERE id = $1', [processo.id, e.message]);
      await query('INSERT INTO mni_acessos (usuario_id, processo_id, acao, ok, erro) VALUES ($1, $2, $3, false, $4)', [u.id, processo.id, 'consulta', e.message]);
      await query('UPDATE credenciais_mni SET ultimo_uso = now(), ultimo_erro = $2 WHERE id = $1', [cred.id, e.message]);
      await registrarLog({ coletaId, usuarioId: u.id, processoId: processo.id, nivel: 'erro', mensagem: `${processo.numero_cnj}: ${e.message}` });
    });
    return { ok: false, erro: e.message, temporario: e.temporario, ms: Date.now() - t0, detalhe: { etapa: 'consulta pelo site', http_status: e.status ?? null, temporario: !!e.temporario } };
  }
}

async function executarNoSite(em, u, coletaId) {
  const { c, creds } = await em(async () => {
    const c = await linha(`UPDATE coletas SET status = 'andamento', iniciado_em = now(), atualizado_em = now() WHERE id = $1 AND status = 'pendente' RETURNING *`, [coletaId]);
    return { c, creds: await credenciaisDe(u.id) };
  });
  if (!c) return;
  const fim = (erro, resumo) => em(async () => {
    await query(`UPDATE coleta_itens SET status = 'erro', erro = 'não processado', concluido_em = now() WHERE coleta_id = $1 AND status = 'pendente'`, [c.id]);
    const f = await linha(`UPDATE coletas SET status = $2, concluido_em = now(), atualizado_em = now(),
      falhas = (SELECT count(*) FROM coleta_itens WHERE coleta_id = $1 AND status = 'erro'),
      resumo = COALESCE($3, COALESCE($4, '') || ok || ' de ' || total || ' processos atualizados')
      WHERE id = $1 AND status = 'andamento' RETURNING *`, [c.id, erro ? 'erro' : 'concluida', c.tipo === 'teste' ? (erro || resumo) : null, erro ? `${erro} ` : null]);
    if (f) await registrarLog({ coletaId: c.id, usuarioId: u.id, nivel: erro ? 'erro' : 'ok', mensagem: `Fim: ${f.resumo}` });
    if (f && c.tipo === 'teste') await query('INSERT INTO mni_acessos (usuario_id, acao, ok, erro) VALUES ($1, $2, $3, $4)', [u.id, 'teste', !erro, erro]);
    if (f) await salvarValidacao(c.id);
  });
  const log = (nivel, mensagem) => em(() => registrarLog({ coletaId: c.id, usuarioId: u.id, nivel, mensagem }));

  if (c.tipo === 'teste') {
    let ok = true;
    for (const cred of creds.values()) {
      let okTribunal = true;
      const T = cred.tribunal.toUpperCase();
      const partes = [`CPF •••.•••.${cred.cpf.slice(6, 9)}-${cred.cpf.slice(9)}`, cred.senhaCifrada ? 'senha do PJe' : 'sem senha'];
      if (cred.pfxCifrado) {
        try {
          const a = lerCertificado(Buffer.from(decifrar(cred.pfxCifrado, cred.ctx) || '', 'base64'), decifrar(cred.pfxSenhaCifrada, cred.ctx) || '');
          partes.push(`certificado A1 de ${a.titular}, válido até ${a.valido_ate.slice(0, 10)}${a.vencido ? ' (VENCIDO)' : ''}`);
          if (a.vencido) okTribunal = false;
        } catch (e) { okTribunal = false; partes.push(`certificado A1 com problema: ${e.message}`); }
      }
      if (!okTribunal) ok = false;
      await log(okTribunal ? 'ok' : 'erro', `${T}: credencial com ${partes.join(', ')}.`);
      // consulta de verdade com um processo deste tribunal (prova CPF, senha e certificado juntos)
      const p = await em(() => linha(`SELECT id, numero_cnj, numero_limpo FROM processos WHERE tribunal = $1 AND arquivado_em IS NULL ORDER BY id DESC LIMIT 1`, [cred.tribunal]));
      if (!p) { await log('aviso', `${T}: nenhum processo deste tribunal para testar a consulta.`); continue; }
      const r = await consultarNoSite(em, u, c.id, cred, p);
      if (!r.ok) ok = false;
    }
    const n = creds.size;
    return fim(ok ? null : 'Teste com falhas: veja o registro.', `Credencial ok em ${n} tribunal(is).`);
  }

  let seguidas = 0;
  // tribunal que recusou a senha ou o certificado não é tentado de novo nesta coleta: insistir com o CPF do advogado
  // (até centenas de logins errados) pode bloquear o acesso dele no PJe do tribunal
  const recusados = new Set();
  for (;;) {
    const passo = await em(async () => {
      const atual = await linha('SELECT status FROM coletas WHERE id = $1', [c.id]);
      if (atual?.status !== 'andamento') return { parar: true };
      const it = await linha(`SELECT i.id, i.tribunal, p.id AS processo_id, p.numero_cnj, p.numero_limpo FROM coleta_itens i
        JOIN processos p ON p.id = i.processo_id WHERE i.coleta_id = $1 AND i.status = 'pendente' ORDER BY i.id LIMIT 1`, [c.id]);
      return { it };
    });
    if (passo.parar) return;              // cancelada no Rito
    if (!passo.it) return fim(null);
    const it = passo.it;
    const cred = recusados.has(it.tribunal) ? null : creds.get(it.tribunal);
    const r = recusados.has(it.tribunal)
      ? { ok: false, erro: `${it.tribunal.toUpperCase()}: o tribunal recusou a senha ou o certificado nesta coleta; confira a credencial do PJe antes de coletar de novo.` }
      : cred ? await consultarNoSite(em, u, c.id, cred, { id: it.processo_id, numero_cnj: it.numero_cnj, numero_limpo: it.numero_limpo })
      : { ok: false, erro: `Sem credencial do PJe de ${it.tribunal.toUpperCase()}.` };
    await em(async () => {
      const marcado = await query(`UPDATE coleta_itens SET status = $2, erro = $3, duracao_ms = $4, detalhe = $5, concluido_em = now() WHERE id = $1 AND status = 'pendente'`, [it.id, r.ok ? 'ok' : 'erro', r.ok ? null : r.erro, r.ms ?? null, r.detalhe ? JSON.stringify(r.detalhe) : null]);
      if (marcado.rowCount) await query(`UPDATE coletas SET ${r.ok ? 'ok = ok + 1' : 'falhas = falhas + 1'}, atualizado_em = now() WHERE id = $1 AND status = 'andamento'`, [c.id]);
    });
    if (cred && !r.ok && acessoRecusado(r)) recusados.add(it.tribunal);
    seguidas = r.ok || !r.temporario ? 0 : seguidas + 1;
    if (seguidas >= 3) return fim('Três falhas de conexão seguidas com o tribunal.');
    if (PAUSA_MS) await new Promise((ok) => setTimeout(ok, PAUSA_MS));
  }
}

// o tribunal disse que a senha, o usuário ou o certificado não valem (não é queda de conexão)
function acessoRecusado(r) {
  const st = r.detalhe?.http_status;
  if (st === 401 || st === 403) return true;
  return !r.temporario && /senha|usu[aá]rio|autentic|credencia|certificad|acesso negado|n[aã]o autorizad|bloquead/i.test(String(r.erro || ''));
}

// na subida do servidor: coleta no site que estava em andamento parou junto com o processo anterior
export async function encerrarColetasInterrompidas() {
  const contas = (await banco().query('SELECT id FROM contas WHERE ativo')).rows;
  for (const { id } of contas) {
    await comConta(id, async () => {
      const paradas = await linhas(`UPDATE coletas SET status = 'erro', resumo = 'O servidor reiniciou durante a coleta. Peça de novo.', concluido_em = now(), atualizado_em = now()
        WHERE modo = 'servidor' AND status IN ('pendente', 'andamento') RETURNING id, usuario_id`);
      for (const p of paradas) {
        await query(`UPDATE coleta_itens SET status = 'erro', erro = 'não processado' WHERE coleta_id = $1 AND status = 'pendente'`, [p.id]);
        await registrarLog({ coletaId: p.id, usuarioId: p.usuario_id, nivel: 'erro', mensagem: 'O servidor reiniciou durante a coleta. Pedido encerrado.' });
        await salvarValidacao(p.id);
      }
    }).catch((e) => console.error(`Coletas (conta ${id}):`, e.message));
  }
}

// ---------- coletor (programa no computador do advogado) ----------
async function rotasAgente(req, caminho, corpo, u) {
  const m = req.method;
  let r;
  const col = await linha('SELECT * FROM coletores WHERE token_id = $1 AND revogado_em IS NULL', [u.token_id]);
  if (!col) falha(401, 'Este computador não está mais pareado. Pareie de novo pelo Rito.');
  await query("UPDATE coletores SET ultimo_contato = now() WHERE id = $1 AND (ultimo_contato IS NULL OR ultimo_contato < now() - interval '10 seconds')", [col.id]);

  if (caminho === '/api/coletor/agente/ola' && m === 'POST') {
    const cert = certificadoDoColetor(corpo.certificado);
    // o coletor manda o SHA-256 do próprio arquivo: confere com o que este Rito publica
    const hash = typeof corpo.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(corpo.sha256) ? corpo.sha256.toLowerCase() : null;
    let publicado = null;
    try { publicado = programaDoColetor(req).sha256; } catch { /* endereço do servidor não resolvido aqui: não dá para conferir */ }
    const confere = hash && publicado ? hash === publicado : null;
    await query('UPDATE coletores SET maquina = $2, versao = $3, certificado = $4, arquivo_sha256 = $5, arquivo_confere = $6 WHERE id = $1',
      [col.id, curto(corpo.maquina, 80), curto(corpo.versao, 20), cert ? JSON.stringify(cert) : null, hash, confere]);
    if (confere === false && col.arquivo_confere !== false) {
      await registrarLog({ coletorId: col.id, usuarioId: u.id, origem: 'coletor', nivel: 'erro',
        mensagem: `O arquivo do Rito Coletor em ${curto(corpo.maquina, 80) || 'computador'} não é o que o Rito publicou (SHA-256 diferente). Apague esse arquivo e baixe de novo pelo Rito.` });
    }
    const mudou = JSON.stringify(cert) !== JSON.stringify(col.certificado) || !col.maquina;
    if (mudou) {
      await registrarLog({ coletorId: col.id, usuarioId: u.id, origem: 'coletor', nivel: cert ? 'info' : 'aviso',
        mensagem: cert ? `Coletor ligado em ${curto(corpo.maquina, 80) || 'computador'} com o certificado de ${cert.titular || '?'} (${cert.origem}, válido até ${String(cert.valido_ate || '?').slice(0, 10)}).`
          : `Coletor ligado em ${curto(corpo.maquina, 80) || 'computador'}, mas sem certificado escolhido.` });
    }
    return [200, { ok: true, coletor_id: col.id, intervalo_s: 3, versao_atual: VERSAO_COLETOR, usuario: u.nome, escritorio: u.conta_nome, arquivo_confere: confere }];
  }

  if (caminho === '/api/coletor/agente/proxima' && m === 'POST') {
    await expirarTravadas();
    return [200, await transacao(async () => {
      const c = await linha(`SELECT * FROM coletas WHERE usuario_id = $1 AND status = 'pendente' AND modo = 'coletor' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`, [u.id]);
      if (!c) return { tarefa: null };
      await query(`UPDATE coletas SET status = 'andamento', coletor_id = $2, iniciado_em = now(), atualizado_em = now() WHERE id = $1`, [c.id, col.id]);
      await registrarLog({ coletaId: c.id, coletorId: col.id, usuarioId: u.id, mensagem: `Coletor ${col.nome} pegou a tarefa.` });
      const enderecos = await enderecosDe(u.id);
      const endpoints = [...enderecos.values()].map((e) => ({ tribunal: e.tribunal, endpoint: e.endpoint }));
      if (c.tipo === 'teste') return { tarefa: { id: c.id, tipo: 'teste' }, endpoints };
      const cpfCert = col.certificado?.cpf || null;
      const itens = [];
      for (const it of await linhas(`SELECT i.id, i.processo_id, i.tribunal, p.numero_limpo, p.numero_cnj FROM coleta_itens i
        JOIN processos p ON p.id = i.processo_id WHERE i.coleta_id = $1 AND i.status = 'pendente' ORDER BY i.id`, [c.id])) {
        const e = enderecos.get(it.tribunal);
        const cpf = e?.cpf || cpfCert;
        if (!e || !cpf) {
          const erro = !e ? `Sem endereço do MNI para ${it.tribunal.toUpperCase()}.` : 'Sem CPF: o certificado não informa e não foi cadastrado.';
          await query(`UPDATE coleta_itens SET status = 'erro', erro = $2, concluido_em = now() WHERE id = $1`, [it.id, erro]);
          await query('UPDATE coletas SET falhas = falhas + 1 WHERE id = $1', [c.id]);
          await registrarLog({ coletaId: c.id, usuarioId: u.id, processoId: it.processo_id, nivel: 'erro', mensagem: `${it.numero_cnj}: ${erro}` });
          continue;
        }
        itens.push({ id: it.id, processo: it.numero_cnj, tribunal: it.tribunal, endpoint: e.endpoint,
          envelope: envelopeConsulta({ cpf, senha: (e.senhaCifrada && decifrar(e.senhaCifrada, e.ctx)) || null, numero: it.numero_limpo, movimentos: false, cabecalho: true, documentos: false }) });
      }
      return { tarefa: { id: c.id, tipo: 'coleta' }, soap_action: SOAP_ACTION, endpoints, itens };
    })];
  }

  if ((r = caminho.match(/^\/api\/coletor\/agente\/coletas\/(\d+)\/(item|log|fim)$/)) && m === 'POST') {
    const c = await linha('SELECT * FROM coletas WHERE id = $1 AND usuario_id = $2 AND coletor_id = $3', [Number(r[1]), u.id, col.id]);
    if (!c) falha(404, 'Tarefa não encontrada.');
    const ativa = c.status === 'andamento';
    if (r[2] === 'log') {
      const nivel = opcao(corpo.nivel, ['info', 'ok', 'aviso', 'erro'], { campo: 'nivel', padrao: 'info' });
      await registrarLog({ coletaId: c.id, coletorId: col.id, usuarioId: u.id, origem: 'coletor', nivel, mensagem: texto(corpo.mensagem, { campo: 'mensagem', max: 1000, obrigatorio: true }) });
      if (ativa) await query('UPDATE coletas SET atualizado_em = now() WHERE id = $1', [c.id]);
      return [200, { ok: true, continuar: ativa }];
    }
    if (!ativa) return [409, { erro: c.status === 'cancelada' ? 'Tarefa cancelada no Rito.' : 'Tarefa já encerrada.', continuar: false }];

    if (r[2] === 'item') {
      return transacao(async () => { // item travado: o mesmo resultado reenviado (timeout no agente) não conta duas vezes
      const it = await linha(`SELECT i.*, p.numero_cnj, p.numero_limpo FROM coleta_itens i JOIN processos p ON p.id = i.processo_id
        WHERE i.id = $1 AND i.coleta_id = $2 FOR UPDATE OF i`, [inteiro(corpo.item_id, { campo: 'item_id', obrigatorio: true }), c.id]);
      if (!it) falha(404, 'Item não encontrado.');
      if (it.status !== 'pendente') return [200, { ok: true, repetido: true }];
      const duracao = Math.max(0, Math.min(Number(corpo.duracao_ms) || 0, 3600000));
      let erro = null, res = null, detalhe = null;
      if (corpo.erro) {
        erro = curto(corpo.erro, 400);
        detalhe = { etapa: 'conexão no computador do token', mensagem: mascarar(curto(corpo.erro, 1000)) };
      } else {
        const status = Number(corpo.http_status) || 0;
        const bruto = Buffer.from(String(corpo.resposta_base64 || ''), 'base64');
        try {
          if (status >= 400 && !/Fault/.test(bruto.toString('utf8', 0, 4000))) {
            throw new ErroMni(status === 401 || status === 403 ? 'O tribunal recusou o acesso com este certificado.' : `O tribunal respondeu HTTP ${status}.`);
          }
          const { xml, anexos } = separarMtom(bruto, String(corpo.content_type || ''));
          res = lerRespostaSegura(xml, anexos, { fuso: await fusoDoTribunal(it.tribunal) });
          // a resposta vem do computador do token, não do tribunal: tem de ser DESTE processo, senão um coletor com
          // defeito (ou token roubado) gravaria as partes e documentos de um processo em outro
          const numeroResposta = String(res.numero || '').replace(/\D/g, '');
          if (numeroResposta !== it.numero_limpo) {
            res = null;
            throw new ErroMni(numeroResposta ? 'A resposta é de outro processo (número diferente do pedido): nada foi gravado.'
              : 'A resposta não informa o número do processo: nada foi gravado.');
          }
        } catch (e) {
          if (!(e instanceof ErroMni)) throw e;
          erro = e.message;
          // para validar basta o código, o tipo e a estrutura (nomes das tags): o corpo pode ter nomes e dados das partes
          const inicio = bruto.toString('utf8', 0, 4000);
          detalhe = { etapa: 'resposta do tribunal', http_status: status, content_type: curto(corpo.content_type, 120),
            fault: mascarar(curto((inicio.match(/<(?:\w+:)?faultstring[^>]*>([^<]{0,300})/) || [])[1], 300)) || null,
            estrutura: [...new Set([...inicio.matchAll(/<([\w:.-]{1,60})[\s>/]/g)].map((x) => x[1]))].slice(0, 40) };
        }
      }
      if (res) {
        const g = await gravarConsultaMni(it.processo_id, res);
        await query(`UPDATE coleta_itens SET status = 'ok', duracao_ms = $2, concluido_em = now() WHERE id = $1`, [it.id, duracao]);
        await query('UPDATE coletas SET ok = ok + 1, atualizado_em = now() WHERE id = $1', [c.id]);
        await registrarLog({ coletaId: c.id, coletorId: col.id, usuarioId: u.id, processoId: it.processo_id, nivel: 'ok',
          mensagem: `${it.numero_cnj}: atualizado (${g.sigiloso ? 'segredo de justiça: guardada só a capa' : `${g.partes} partes, ${g.documentos} documentos`}${res.valor_causa != null ? `, valor da causa R$ ${res.valor_causa.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : ''}) em ${duracao < 1000 ? `${duracao} ms` : `${(duracao / 1000).toFixed(1)} s`}.` });
      } else {
        await query('UPDATE processos SET mni_erro = $2 WHERE id = $1', [it.processo_id, erro]);
        await query(`UPDATE coleta_itens SET status = 'erro', erro = $2, duracao_ms = $3, detalhe = $4, concluido_em = now() WHERE id = $1`, [it.id, erro, duracao, detalhe ? JSON.stringify(detalhe) : null]);
        await query('UPDATE coletas SET falhas = falhas + 1, atualizado_em = now() WHERE id = $1', [c.id]);
        await registrarLog({ coletaId: c.id, coletorId: col.id, usuarioId: u.id, processoId: it.processo_id, nivel: 'erro', mensagem: `${it.numero_cnj}: ${erro}` });
      }
      await query('INSERT INTO mni_acessos (usuario_id, processo_id, acao, ok, erro) VALUES ($1, $2, $3, $4, $5)', [u.id, it.processo_id, 'consulta', !!res, erro]);
      return [200, { ok: !!res, erro, continuar: true }];
      });
    }

    // fim (só de pedido ainda em andamento: não troca "cancelada" por "concluída")
    const erro = curto(corpo.erro, 400);
    const f = await transacao(async () => {
      await query(`UPDATE coleta_itens SET status = 'erro', erro = 'não processado', concluido_em = now() WHERE coleta_id = $1 AND status = 'pendente'`, [c.id]);
      return linha(`UPDATE coletas SET status = $2, concluido_em = now(), atualizado_em = now(),
        falhas = (SELECT count(*) FROM coleta_itens WHERE coleta_id = $1 AND status = 'erro'),
        resumo = CASE WHEN tipo = 'teste' THEN $3 ELSE COALESCE($4, '') || ok || ' de ' || total || ' processos atualizados' END
        WHERE id = $1 AND status = 'andamento' RETURNING *`, [c.id, erro ? 'erro' : 'concluida', erro || curto(corpo.resumo, 300) || 'Teste concluído.', erro ? `${erro} ` : null]);
    });
    if (!f) return [409, { erro: 'Tarefa já encerrada.', continuar: false }];
    await registrarLog({ coletaId: c.id, coletorId: col.id, usuarioId: u.id, nivel: erro ? 'erro' : 'ok', mensagem: `Fim: ${f.resumo}` });
    if (c.tipo === 'teste') await query('INSERT INTO mni_acessos (usuario_id, acao, ok, erro) VALUES ($1, $2, $3, $4)', [u.id, 'teste', !erro, erro]);
    const validacao = await salvarValidacao(c.id);
    return [200, { ok: true, validacao }];
  }
  return null;
}

// ---------- advogado (com login) ----------
function urlPublica(req) {
  if (process.env.RITO_URL_PUBLICA) return process.env.RITO_URL_PUBLICA.replace(/\/+$/, '');
  // em produção o endereço não sai de cabeçalho da requisição (X-Forwarded-Host/Host vêm de quem chama): um link
  // envenenado faria o coletor mandar o token e a senha do PJe para outro servidor
  if (process.env.NODE_ENV === 'production') {
    falha(409, 'Defina RITO_URL_PUBLICA (https://...) no servidor para baixar o Rito Coletor.');
  }
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) falha(400, 'Endereço do servidor inválido.');
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? 'https' : 'http';
  // o coletor leva o token e a senha do PJe: em texto claro (http) só no próprio computador
  if (proto === 'http' && !/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host)) {
    falha(409, 'Defina RITO_URL_PUBLICA com https:// no servidor para baixar o Rito Coletor (ele não conversa com o Rito sem criptografia).');
  }
  return `${proto}://${host}`;
}

export async function rotasColetor(req, caminho, corpo, u, params) {
  if (!caminho.startsWith('/api/coletor')) return null;
  const m = req.method;
  let r;
  const ehAgente = caminho.startsWith('/api/coletor/agente/');
  if (ehAgente !== (u.via_token === true && u.escopo === 'coletor')) {
    falha(403, ehAgente ? 'Só o Rito Coletor usa estas rotas.' : 'Este token só serve ao Rito Coletor.');
  }
  if (ehAgente) { exigirAdvogado(u); return rotasAgente(req, caminho, corpo, u); }
  exigirJuridico(u);

  if (caminho === '/api/coletor' && m === 'GET') {
    await expirarTravadas({ sempre: true });
    const enderecos = await enderecosDe(u.id);
    return [200, {
      coletores: (await linhas('SELECT * FROM coletores WHERE usuario_id = $1 AND revogado_em IS NULL ORDER BY id', [u.id])).map(apresentarColetor),
      tribunais: [...enderecos.values()].map((e) => ({ tribunal: e.tribunal, endpoint: e.endpoint, cpf: e.cpf ? `•••.•••.${e.cpf.slice(6, 9)}-${e.cpf.slice(9)}` : null, fonte: e.fonte })),
      coletas: await linhas(`SELECT id, tipo, modo, status, total, ok, falhas, resumo, criado_em, iniciado_em, concluido_em FROM coletas
        WHERE usuario_id = $1 ORDER BY id DESC LIMIT 15`, [u.id]),
      versao_coletor: VERSAO_COLETOR,
    }];
  }

  if (caminho === '/api/coletor/programa' && m === 'GET') {
    const { conteudo, sha256 } = programaDoColetor(req);
    return [200, { nome: 'Rito Coletor.cmd', conteudo, sha256,
      conferir: `No PowerShell, na pasta onde salvou: (Get-FileHash '.\\Rito Coletor.cmd' -Algorithm SHA256).Hash  → tem que dar ${sha256.toUpperCase()}` }];
  }

  if (caminho === '/api/coletor/parear' && m === 'POST') {
    exigirAdvogado(u);
    if (u.via_token) falha(403, 'Pareie com login, não com token.');
    const nome = texto(corpo.nome, { campo: 'o nome', max: 60 }) || 'Computador do token';
    const ativos = Number((await linha('SELECT count(*) AS n FROM coletores WHERE usuario_id = $1 AND revogado_em IS NULL', [u.id])).n);
    if (ativos >= MAX_COLETORES) falha(409, `Limite de ${MAX_COLETORES} computadores pareados. Remova um antes.`);
    const segredo = crypto.randomBytes(32).toString('base64url');
    const t = await linha(`INSERT INTO tokens_api (conta_id, usuario_id, nome, hash, fim, escopo, expira_em)
      VALUES ($1, $2, $3, $4, $5, 'coletor', now() + interval '365 days') RETURNING id`, [u.conta_id, u.id, `Coletor: ${nome}`, sha(segredo), segredo.slice(-4)]);
    const c = await linha('INSERT INTO coletores (usuario_id, token_id, nome) VALUES ($1, $2, $3) RETURNING *', [u.id, t.id, nome]);
    await registrarLog({ coletorId: c.id, usuarioId: u.id, mensagem: `Computador "${nome}" pareado por ${u.nome}.` });
    // o código do coletor dá acesso à senha do PJe do advogado: parear e remover ficam na auditoria do escritório
    await registrarAuditoria({ usuario: u, acao: 'coletor.parear', entidade: 'coletor', entidadeId: c.id, depois: { nome, token_id: t.id }, req });
    return [201, { codigo: `ritopat_${t.id}_${segredo}`, coletor: apresentarColetor(c),
      aviso: 'Cole este código no Rito Coletor quando ele pedir. Ele não aparece de novo.' }];
  }

  if ((r = caminho.match(/^\/api\/coletor\/coletores\/(\d+)$/)) && m === 'DELETE') {
    const c = await linha('UPDATE coletores SET revogado_em = now() WHERE id = $1 AND usuario_id = $2 AND revogado_em IS NULL RETURNING *', [Number(r[1]), u.id]);
    if (!c) falha(404, 'Computador não encontrado.');
    await query('UPDATE tokens_api SET revogado_em = now() WHERE id = $1 AND revogado_em IS NULL', [c.token_id]);
    await registrarLog({ coletorId: c.id, usuarioId: u.id, nivel: 'aviso', mensagem: `Computador "${c.nome}" removido por ${u.nome}.` });
    await registrarAuditoria({ usuario: u, acao: 'coletor.remover', entidade: 'coletor', entidadeId: c.id, antes: { nome: c.nome }, req });
    return [200, { ok: true }];
  }

  if (caminho === '/api/coletor/tribunais' && m === 'POST') {
    exigirAdvogado(u);
    const tribunal = String(corpo.tribunal || '').toLowerCase().trim();
    if (!/^[a-z0-9-]{2,12}$/.test(tribunal)) falha(400, 'tribunal: índice como tjmt, trt1, trf1.');
    const naoPje = await semMniDoPje(tribunal);
    if (naoPje) falha(400, naoPje);
    let endpoint;
    try { endpoint = validarEndpoint(corpo.endpoint); } catch (e) { falha(400, e.message); }
    const cpf = corpo.cpf ? String(corpo.cpf).replace(/\D/g, '') : null;
    if (cpf && cpf.length !== 11) falha(400, 'CPF com 11 dígitos (ou deixe vazio para usar o do certificado).');
    await query(`INSERT INTO coletor_tribunais (usuario_id, tribunal, endpoint, cpf) VALUES ($1, $2, $3, $4)
      ON CONFLICT (conta_id, usuario_id, tribunal) DO UPDATE SET endpoint = EXCLUDED.endpoint, cpf = EXCLUDED.cpf`, [u.id, tribunal, endpoint, cpf]);
    return [201, { ok: true, tribunal, endpoint }];
  }
  if ((r = caminho.match(/^\/api\/coletor\/tribunais\/([a-z0-9-]{2,12})$/)) && m === 'DELETE') {
    if (!(await query('DELETE FROM coletor_tribunais WHERE usuario_id = $1 AND tribunal = $2', [u.id, r[1]])).rowCount) falha(404, 'Tribunal não configurado no coletor.');
    return [200, { ok: true }];
  }

  if (caminho === '/api/coletor/coletas' && m === 'POST') {
    exigirAdvogado(u);
    const tipo = opcao(corpo.tipo, ['teste', 'coleta'], { campo: 'tipo', padrao: 'coleta' });
    await expirarTravadas({ sempre: true });
    // onde roda: no próprio site (credencial do PJe: CPF + senha e/ou A1) ou no Rito Coletor (token A3 no computador)
    const online = await linha(`SELECT id FROM coletores WHERE usuario_id = $1 AND revogado_em IS NULL AND ultimo_contato > now() - make_interval(secs => $2) LIMIT 1`, [u.id, ONLINE_S]);
    const credenciais = await credenciaisDe(u.id);
    let modo = opcao(corpo.modo, ['auto', 'servidor', 'coletor'], { campo: 'modo', padrao: 'auto' });
    if (modo === 'auto') modo = online ? 'coletor' : credenciais.size ? 'servidor' : null;
    if (!modo) falha(409, 'Cadastre aqui a sua credencial do PJe (CPF + senha e/ou certificado A1) para rodar direto no site. Token A3 só funciona com o Rito Coletor aberto no computador dele.');
    if (modo === 'coletor' && !online) falha(409, 'O Rito Coletor não está aberto. Abra o programa no computador com o token plugado e tente de novo.');
    if (modo === 'servidor' && !credenciais.size) falha(409, 'Cadastre a sua credencial do PJe (CPF + senha e/ou certificado A1) para rodar direto no site.');
    const ativa = await linha(`SELECT id, tipo FROM coletas WHERE usuario_id = $1 AND status IN ('pendente', 'andamento') LIMIT 1`, [u.id]);
    if (ativa) falha(409, `Já há ${ativa.tipo === 'teste' ? 'um teste' : 'uma coleta'} em andamento (nº ${ativa.id}).`, { coleta_id: ativa.id });
    const enderecos = modo === 'servidor' ? credenciais : await enderecosDe(u.id);
    let processos = [], aviso = null;
    if (tipo === 'coleta') {
      const ids = Array.isArray(corpo.processo_ids) ? corpo.processo_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, MAX_PROCESSOS) : null;
      const todos = await linhas(`SELECT id, numero_cnj, tribunal FROM processos WHERE arquivado_em IS NULL AND tribunal IS NOT NULL
        AND ($1::int[] IS NULL OR id = ANY($1)) ORDER BY mni_consultado_em NULLS FIRST, id LIMIT $2`, [ids, MAX_PROCESSOS]);
      processos = todos.filter((p) => enderecos.has(p.tribunal));
      const fora = [...new Set(todos.filter((p) => !enderecos.has(p.tribunal)).map((p) => p.tribunal.toUpperCase()))];
      if (!processos.length) {
        falha(409, fora.length ? `Cadastre ${modo === 'servidor' ? 'a credencial do PJe' : 'o endereço do MNI'} de ${fora.join(', ')} para coletar.` : `Nenhum processo para coletar: cadastre ou importe primeiro um processo ${[...enderecos.keys()].map((t) => `do ${t.toUpperCase()}`).join(' ou ')}.`);
      }
      aviso = fora.length ? `Ficaram de fora processos de ${fora.join(', ')} (${modo === 'servidor' ? 'sem credencial do PJe' : 'sem endereço do MNI configurado'}).` : null;
    }
    const c = await transacao(async () => {
      const nova = await linha('INSERT INTO coletas (usuario_id, tipo, total, modo) VALUES ($1, $2, $3, $4) RETURNING *', [u.id, tipo, processos.length, modo]);
      for (const p of processos) await query('INSERT INTO coleta_itens (coleta_id, processo_id, tribunal) VALUES ($1, $2, $3)', [nova.id, p.id, p.tribunal]);
      return nova;
    });
    const onde = modo === 'servidor' ? 'direto no site' : 'pelo Rito Coletor (token)';
    await registrarLog({ coletaId: c.id, usuarioId: u.id, mensagem: tipo === 'teste'
      ? `${u.nome} pediu um teste ${onde} (${enderecos.size} tribunal(is) configurado(s)).`
      : `${u.nome} pediu a coleta de ${processos.length} processo(s) ${onde}.` });
    if (aviso) await registrarLog({ coletaId: c.id, usuarioId: u.id, nivel: 'aviso', mensagem: aviso });
    if (modo === 'servidor') rodarNoSite(u, c.id);
    return [201, { coleta: c, aviso: aviso || null }];
  }

  if ((r = caminho.match(/^\/api\/coletor\/coletas\/(\d+)$/)) && m === 'GET') {
    await expirarTravadas({ sempre: true });
    const c = await linha('SELECT * FROM coletas WHERE id = $1 AND usuario_id = $2', [Number(r[1]), u.id]);
    if (!c) falha(404, 'Coleta não encontrada.');
    return [200, {
      coleta: c,
      itens: await linhas(`SELECT i.id, i.processo_id, p.numero_cnj, i.tribunal, i.status, i.erro, i.duracao_ms FROM coleta_itens i
        LEFT JOIN processos p ON p.id = i.processo_id WHERE i.coleta_id = $1 ORDER BY i.id`, [c.id]),
      log: await linhas('SELECT id, nivel, origem, mensagem, em FROM coleta_log WHERE coleta_id = $1 ORDER BY id', [c.id]),
    }];
  }
  if ((r = caminho.match(/^\/api\/coletor\/coletas\/(\d+)\/cancelar$/)) && m === 'POST') {
    const c = await linha(`UPDATE coletas SET status = 'cancelada', resumo = 'Cancelada no Rito.', concluido_em = now(), atualizado_em = now()
      WHERE id = $1 AND usuario_id = $2 AND status IN ('pendente', 'andamento') RETURNING id`, [Number(r[1]), u.id]);
    if (!c) falha(404, 'Nada a cancelar.');
    await query(`UPDATE coleta_itens SET status = 'erro', erro = 'cancelada' WHERE coleta_id = $1 AND status = 'pendente'`, [c.id]);
    await registrarLog({ coletaId: c.id, usuarioId: u.id, nivel: 'aviso', mensagem: `${u.nome} cancelou.` });
    await salvarValidacao(c.id);
    return [200, { ok: true }];
  }

  // validações salvas: o advogado vê as dele; o responsável pelo escritório vê as de todos
  if (caminho === '/api/coletor/validacoes' && m === 'GET') {
    return [200, { validacoes: await linhas(`SELECT v.id, v.coleta_id, v.tipo, v.modo, v.ok, v.resumo, v.criado_em, us.nome AS usuario
      FROM validacoes_token v LEFT JOIN usuarios us ON us.id = v.usuario_id
      WHERE ($1::boolean OR v.usuario_id = $2) ORDER BY v.id DESC LIMIT 100`, [u.papel === 'dono', u.id]) }];
  }
  if ((r = caminho.match(/^\/api\/coletor\/validacoes\/(\d+)$/)) && m === 'GET') {
    const v = await linha('SELECT * FROM validacoes_token WHERE id = $1 AND ($2::boolean OR usuario_id = $3)', [Number(r[1]), u.papel === 'dono', u.id]);
    if (!v) falha(404, 'Validação não encontrada.');
    return [200, { validacao: v }];
  }

  // registro: o advogado vê o dele; o responsável pelo escritório vê o de todos
  if (caminho === '/api/coletor/log' && m === 'GET') {
    const todos = u.papel === 'dono';
    const coleta = Number.isInteger(Number(params?.get('coleta'))) && Number(params.get('coleta')) > 0 ? Number(params.get('coleta')) : null;
    const limite = Math.max(1, Math.min(Math.trunc(Number(params?.get('limite'))) || 200, 500)); // ?limite=-5 não vira LIMIT -5
    return [200, { log: await linhas(`SELECT l.id, l.coleta_id, l.processo_id, l.nivel, l.origem, l.mensagem, l.em, us.nome AS usuario
      FROM coleta_log l LEFT JOIN usuarios us ON us.id = l.usuario_id
      WHERE ($1::boolean OR l.usuario_id = $2) AND ($3::int IS NULL OR l.coleta_id = $3) ORDER BY l.id DESC LIMIT $4`, [todos, u.id, coleta, limite]) }];
  }
  return null;
}
