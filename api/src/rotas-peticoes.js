// Peticionamento (src/peticionar.js): rascunho da petição com anexos em PDF, conferência e protocolo pelo MNI com o
// certificado A1 do advogado, e o protocolo/recibo guardados no processo.
// Quem faz o quê: qualquer pessoa do jurídico monta e edita o rascunho (o estagiário prepara); só advogado protocola,
// com a credencial pessoal dele e com login (token de API não protocola). O protocolo exige o código de conferência do
// rascunho que o advogado viu (mudou o arquivo, muda o código) e nunca é repetido às cegas: se a conexão caiu depois do
// envio, a petição fica "incerta" e só sai de novo com a confirmação de que ela não está no PJe.
// A petição pode cumprir um prazo do processo: protocolada, o prazo vira "cumprido" na data do protocolo.
// Cada PDF passa pela conferência (src/peticionar.js conferirPdf) ao entrar: o que o PJe recusa é barrado já no rascunho.
import crypto from 'node:crypto';
import { linha, linhas, query, transacao } from './db.js';
import { falha } from './http.js';
import { exigirJuridico, exigirAdvogado } from './auth.js';
import { fusoDoTribunal, semMniDoPje } from './mni-gravar.js';
import { credencialDe, registrar } from './rotas-mni.js';
import { protocolarPeticao, conferirPdf } from './peticionar.js';
import { ErroMni } from './mni.js';

export const LIMITE_ARQUIVO = 5 * 1024 * 1024; // o PJe costuma aceitar até 5 MB por PDF (alguns tribunais, menos)
export const LIMITE_TOTAL = 15 * 1024 * 1024;
const MAX_ANEXOS = 20;
const ENVIANDO_TRAVADO_MS = 5 * 60_000;
const EDITAVEL = ['rascunho', 'recusada'];

const texto = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const tipoValido = (t) => /^[0-9A-Za-z._-]{1,20}$/.test(String(t || ''));
const hoje = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);

// código de conferência: muda se o título, o prazo, a ordem, o tipo ou o conteúdo de qualquer arquivo mudar
const conferencia = (p, arqs) => crypto.createHash('sha256')
  .update(JSON.stringify([p.id, p.titulo, p.prazo_id ?? null, arqs.map((a) => [a.ordem, a.tipo_documento, a.descricao, a.sha256])])).digest('hex').slice(0, 16);

// 'enviando' parado há minutos = o servidor caiu no meio: trata como incerta
const situacaoDe = (p) => (p.situacao === 'enviando' && p.enviado_em && Date.now() - new Date(p.enviado_em).getTime() > ENVIANDO_TRAVADO_MS ? 'incerta' : p.situacao);

const SELECT_PETICAO = `SELECT x.id, x.processo_id, x.titulo, x.situacao, x.protocolo, x.data_protocolo, x.mensagem, x.recibo IS NOT NULL AS tem_recibo,
  x.tentativas, x.criado_em, x.enviado_em, x.prazo_id, x.assinante, c.nome AS criado_por_nome, pp.nome AS protocolado_por_nome,
  pr.numero_cnj, pr.tribunal, z.descricao AS prazo_descricao, z.vencimento AS prazo_vencimento, z.situacao AS prazo_situacao
  FROM peticoes x JOIN processos pr ON pr.id = x.processo_id LEFT JOIN usuarios c ON c.id = x.criado_por LEFT JOIN usuarios pp ON pp.id = x.protocolado_por
  LEFT JOIN prazos z ON z.id = x.prazo_id`;

const dataIso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : null);
async function apresentar(p) {
  const arqs = await linhas('SELECT ordem, nome, descricao, tipo_documento, tamanho, sha256, paginas, avisos FROM peticao_arquivos WHERE peticao_id = $1 ORDER BY ordem', [p.id]);
  return {
    id: p.id, processo_id: p.processo_id, numero_cnj: p.numero_cnj, tribunal: p.tribunal, titulo: p.titulo, situacao: situacaoDe(p),
    protocolo: p.protocolo, data_protocolo: p.data_protocolo, mensagem: p.mensagem, tem_recibo: !!p.tem_recibo, tentativas: p.tentativas,
    criado_em: p.criado_em, enviado_em: p.enviado_em, criado_por: p.criado_por_nome || null, protocolado_por: p.protocolado_por_nome || null,
    assinante: p.assinante || null,
    prazo: p.prazo_id ? { id: p.prazo_id, descricao: p.prazo_descricao, vencimento: dataIso(p.prazo_vencimento), situacao: p.prazo_situacao } : null,
    arquivos: arqs.map(({ sha256: _s, ...a }) => a), paginas: arqs.reduce((s, a) => s + (a.paginas || 0), 0),
    conferencia: conferencia(p, arqs),
  };
}

async function peticao(id) {
  const p = await linha(`${SELECT_PETICAO} WHERE x.id = $1`, [id]);
  if (!p) falha(404, 'Petição não encontrada.');
  return p;
}

// prazo aberto do mesmo processo (ou null para tirar)
async function prazoDoProcesso(valor, processoId) {
  if (valor === null || valor === '' || valor === undefined) return null;
  const z = await linha("SELECT id FROM prazos WHERE id = $1 AND processo_id = $2 AND situacao = 'aberto'", [Number(valor) || 0, processoId]);
  if (!z) falha(400, 'Escolha um prazo aberto deste processo.');
  return z.id;
}

// lista final de arquivos: cada item é um arquivo novo (conteudo_base64) ou um que já está no rascunho (de: ordem atual)
async function lerArquivos(lista, existentes = new Map()) {
  if (!Array.isArray(lista) || !lista.length) falha(400, 'Envie a petição em PDF.');
  if (lista.length > MAX_ANEXOS + 1) falha(400, `No máximo ${MAX_ANEXOS} anexos por petição.`);
  let total = 0;
  const saida = [];
  for (const [ordem, a] of lista.entries()) {
    const antigo = a?.de !== undefined && a?.de !== null ? existentes.get(Number(a.de)) : null;
    if (a?.de !== undefined && a?.de !== null && !antigo) falha(400, 'Arquivo do rascunho não encontrado: abra a petição de novo.');
    const conteudo = antigo ? antigo.conteudo : Buffer.from(String(a?.conteudo_base64 || ''), 'base64');
    const nome = texto(a?.nome, 200) || antigo?.nome || (ordem ? `anexo-${ordem}.pdf` : 'peticao.pdf');
    if (!conteudo.length) falha(400, `"${nome}" está vazio.`);
    if (conteudo.length > LIMITE_ARQUIVO) falha(413, `"${nome}" passa de 5 MB: divida o arquivo ou reduza a resolução das imagens.`);
    total += conteudo.length;
    if (total > LIMITE_TOTAL) falha(413, 'Os arquivos somam mais de 15 MB: protocole os anexos em outra petição.');
    const tipo = a?.tipo_documento || antigo?.tipo_documento;
    if (!tipoValido(tipo)) falha(400, `Escolha o tipo de documento de "${nome}".`);
    let paginas = antigo?.paginas ?? null, avisos = antigo?.avisos ?? [];
    if (!antigo) {
      const c = await conferirPdf(conteudo);
      if (c.erro) falha(400, `"${nome}" ${c.erro}.`);
      ({ paginas, avisos } = c);
    }
    const descricao = texto(a?.descricao, 200) || antigo?.descricao || nome.replace(/\.pdf$/i, '');
    saida.push({ ordem, nome, descricao, tipo_documento: String(tipo), conteudo, paginas, avisos,
      sha256: antigo?.sha256 ?? crypto.createHash('sha256').update(conteudo).digest('hex') });
  }
  return saida;
}
const gravarArquivos = async (peticaoId, arquivos) => {
  for (const a of arquivos) {
    await query(`INSERT INTO peticao_arquivos (peticao_id, ordem, nome, descricao, tipo_documento, tamanho, sha256, conteudo, paginas, avisos)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`, [peticaoId, a.ordem, a.nome, a.descricao, a.tipo_documento, a.conteudo.length, a.sha256, a.conteudo, a.paginas, a.avisos]);
  }
};

const prazosAbertos = (processoId) => linhas(`SELECT id, descricao, to_char(vencimento, 'YYYY-MM-DD') AS vencimento FROM prazos
  WHERE processo_id = $1 AND situacao = 'aberto' ORDER BY vencimento, id`, [processoId]);

export async function rotasPeticoes(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;

  // fila do escritório: o que espera protocolo (ou foi protocolado nos últimos 60 dias), prazo mais perto primeiro
  if (caminho === '/api/peticoes' && m === 'GET') {
    exigirJuridico(u);
    const protocoladas = params?.get('situacao') === 'protocoladas';
    const lista = await linhas(`${SELECT_PETICAO}
      WHERE ${protocoladas ? "x.situacao = 'protocolada' AND x.data_protocolo > now() - interval '60 days'" : "x.situacao <> 'protocolada'"}
      ORDER BY ${protocoladas ? 'x.data_protocolo DESC' : 'z.vencimento ASC NULLS LAST, x.id DESC'} LIMIT 200`);
    const peticoes = [];
    for (const p of lista) peticoes.push(await apresentar(p));
    const contagem = await linha(`SELECT count(*) FILTER (WHERE situacao IN ('rascunho', 'recusada'))::int AS a_protocolar,
      count(*) FILTER (WHERE situacao IN ('incerta', 'enviando'))::int AS conferir FROM peticoes`);
    return [200, { peticoes, contagem }];
  }

  // tipos de documento que este tribunal já usou nos autos consultados (a tabela do PJe é de cada tribunal)
  if (caminho === '/api/peticoes/tipos' && m === 'GET') {
    exigirJuridico(u);
    const proc = await linha('SELECT tribunal FROM processos WHERE id = $1', [Number(params?.get('processo')) || 0]);
    if (!proc) falha(404, 'Processo não encontrado.');
    const tipos = await linhas(`SELECT d.tipo AS codigo, mode() WITHIN GROUP (ORDER BY d.descricao) AS descricao, count(*)::int AS vezes
      FROM processo_documentos d JOIN processos p ON p.id = d.processo_id
      WHERE p.tribunal = $1 AND d.tipo ~ '^[0-9A-Za-z._-]{1,20}$' GROUP BY d.tipo ORDER BY count(*) DESC LIMIT 60`, [proc.tribunal]);
    // os já usados em petições deste escritório no mesmo tribunal entram também (o advogado digitou o código uma vez)
    const usados = await linhas(`SELECT a.tipo_documento AS codigo, mode() WITHIN GROUP (ORDER BY a.descricao) AS descricao, count(*)::int AS vezes
      FROM peticao_arquivos a JOIN peticoes x ON x.id = a.peticao_id JOIN processos p ON p.id = x.processo_id
      WHERE p.tribunal = $1 GROUP BY a.tipo_documento ORDER BY count(*) DESC LIMIT 30`, [proc.tribunal]);
    for (const t of usados) if (!tipos.some((x) => x.codigo === t.codigo)) tipos.push(t);
    return [200, { tribunal: proc.tribunal, tipos,
      aviso: tipos.length ? null : 'Ainda não há tipos deste tribunal: consulte um processo dele pelo MNI, ou informe o código do tipo como está no PJe do tribunal.' }];
  }

  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/peticoes$/))) {
    exigirJuridico(u);
    const proc = await linha('SELECT id, tribunal, numero_limpo FROM processos WHERE id = $1', [Number(r[1])]);
    if (!proc) falha(404, 'Processo não encontrado.');
    if (m === 'GET') {
      const lista = await linhas(`${SELECT_PETICAO} WHERE x.processo_id = $1 ORDER BY x.id DESC LIMIT 100`, [proc.id]);
      const peticoes = [];
      for (const p of lista) peticoes.push(await apresentar(p));
      return [200, { peticoes, prazos: await prazosAbertos(proc.id) }];
    }
    if (m === 'POST') {
      if (!proc.numero_limpo) falha(400, 'O processo precisa do número CNJ para receber petição.');
      const naoPje = await semMniDoPje(proc.tribunal);
      if (naoPje) falha(400, naoPje.replace(/ As intimações.*$/, ' Protocole pelo sistema do tribunal.'));
      const titulo = texto(corpo.titulo, 200);
      if (!titulo) falha(400, 'Dê um título à petição (ex.: Manifestação sobre o laudo).');
      const prazoId = await prazoDoProcesso(corpo.prazo_id, proc.id);
      const arquivos = await lerArquivos(corpo.arquivos);
      const id = await transacao(async () => {
        const p = await linha('INSERT INTO peticoes (processo_id, titulo, criado_por, prazo_id) VALUES ($1, $2, $3, $4) RETURNING id', [proc.id, titulo, u.id, prazoId]);
        await gravarArquivos(p.id, arquivos);
        return p.id;
      });
      return [201, { peticao: await apresentar(await peticao(id)) }];
    }
  }

  if ((r = caminho.match(/^\/api\/peticoes\/(\d+)$/))) {
    exigirJuridico(u);
    const p = await peticao(Number(r[1]));
    if (m === 'GET') return [200, { peticao: await apresentar(p) }];
    if (m === 'PATCH') {
      if (!EDITAVEL.includes(p.situacao)) falha(409, 'Só rascunho (ou petição recusada) pode ser editado.');
      const titulo = corpo.titulo !== undefined ? texto(corpo.titulo, 200) : p.titulo;
      if (!titulo) falha(400, 'Dê um título à petição.');
      const prazoId = corpo.prazo_id !== undefined ? await prazoDoProcesso(corpo.prazo_id, p.processo_id) : p.prazo_id;
      let arquivos = null;
      if (corpo.arquivos !== undefined) {
        const atuais = await linhas('SELECT ordem, nome, descricao, tipo_documento, conteudo, sha256, paginas, avisos FROM peticao_arquivos WHERE peticao_id = $1', [p.id]);
        arquivos = await lerArquivos(corpo.arquivos, new Map(atuais.map((a) => [a.ordem, a])));
      }
      await transacao(async () => {
        // editar uma recusada volta a ser rascunho (a mensagem do tribunal fica até o próximo envio)
        const mudou = await query(`UPDATE peticoes SET titulo = $2, prazo_id = $3, situacao = 'rascunho', atualizado_em = now()
          WHERE id = $1 AND situacao IN ('rascunho', 'recusada')`, [p.id, titulo, prazoId]);
        if (!mudou.rowCount) falha(409, 'A petição foi enviada enquanto você editava.');
        if (arquivos) {
          await query('DELETE FROM peticao_arquivos WHERE peticao_id = $1', [p.id]);
          await gravarArquivos(p.id, arquivos);
        }
      });
      return [200, { peticao: await apresentar(await peticao(p.id)) }];
    }
    if (m === 'DELETE') {
      if (!EDITAVEL.includes(p.situacao)) falha(409, 'Petição protocolada (ou em envio) não se apaga: ela é o registro do que foi ao tribunal.');
      await query("DELETE FROM peticoes WHERE id = $1 AND situacao IN ('rascunho', 'recusada')", [p.id]);
      return [200, { ok: true }];
    }
  }

  if ((r = caminho.match(/^\/api\/peticoes\/(\d+)\/arquivos\/(\d+)$/)) && m === 'GET') {
    exigirJuridico(u);
    const p = await peticao(Number(r[1]));
    const a = await linha('SELECT nome, conteudo FROM peticao_arquivos WHERE peticao_id = $1 AND ordem = $2', [p.id, Number(r[2])]);
    if (!a) falha(404, 'Arquivo não encontrado.');
    return [200, { arquivo: { nome: a.nome, mimetype: 'application/pdf', conteudo_base64: a.conteudo.toString('base64') } }];
  }

  if ((r = caminho.match(/^\/api\/peticoes\/(\d+)\/recibo$/)) && m === 'GET') {
    exigirJuridico(u);
    const x = await linha('SELECT protocolo, recibo FROM peticoes WHERE id = $1', [Number(r[1])]);
    if (!x?.recibo) falha(404, 'O tribunal não devolveu recibo para esta petição.');
    return [200, { recibo: { nome: `recibo-${x.protocolo || r[1]}.pdf`, mimetype: 'application/pdf', conteudo_base64: x.recibo.toString('base64') } }];
  }

  // o que o advogado precisa ver antes de protocolar: com que certificado assina, o prazo, os avisos de cada PDF e o
  // que impede o envio (sem credencial, sem A1, A1 vencido)
  if ((r = caminho.match(/^\/api\/peticoes\/(\d+)\/preparo$/)) && m === 'GET') {
    exigirAdvogado(u);
    const p = await apresentar(await peticao(Number(r[1])));
    const cred = await linha('SELECT endpoint, pfx_cifrado IS NOT NULL AS tem_a1, certificado FROM credenciais_mni WHERE usuario_id = $1 AND tribunal = $2', [u.id, p.tribunal]);
    const impedimentos = [];
    const avisos = [];
    const cert = cred?.certificado || null;
    if (!cred) impedimentos.push(`Cadastre a sua credencial do PJe do ${String(p.tribunal).toUpperCase()} com o certificado A1 em Configurações › Tribunais (PJe).`);
    else if (!cred.tem_a1) impedimentos.push('A sua credencial deste tribunal está sem o certificado A1: envie o .pfx em Configurações › Tribunais (PJe).');
    if (cert?.valido_ate) {
      const dias = Math.floor((new Date(cert.valido_ate).getTime() - Date.now()) / 86_400_000);
      if (dias < 0) impedimentos.push(`O seu certificado A1 venceu em ${new Date(cert.valido_ate).toLocaleDateString('pt-BR')}: renove e envie o novo.`);
      else if (dias <= 15) avisos.push(`O seu certificado A1 vence em ${dias} dia${dias === 1 ? '' : 's'}.`);
    }
    if (p.prazo?.vencimento && p.prazo.situacao === 'aberto' && p.prazo.vencimento < hoje()) avisos.push(`O prazo ligado a esta petição venceu em ${p.prazo.vencimento.split('-').reverse().join('/')}.`);
    for (const a of p.arquivos) for (const x of a.avisos || []) avisos.push(`${a.ordem === 0 ? 'Petição' : `Anexo ${a.ordem}`}: ${x}.`);
    let host = null;
    try { host = cred ? new URL(cred.endpoint).host : null; } catch { /* endereço já validado no cadastro */ }
    return [200, { peticao: p, impedimentos, avisos,
      assinante: cert ? { titular: cert.titular || null, emissor: cert.emissor || null, valido_ate: cert.valido_ate || null, icp_brasil: cert.icp_brasil ?? null } : null,
      tribunal: { sigla: p.tribunal, endereco: host } }];
  }

  if ((r = caminho.match(/^\/api\/peticoes\/(\d+)\/protocolar$/)) && m === 'POST') {
    exigirAdvogado(u);
    if (u.via_token) falha(403, 'Protocole com login, não com token.');
    const p = await peticao(Number(r[1]));
    const situacao = situacaoDe(p);
    if (situacao === 'protocolada') falha(409, `Esta petição já foi protocolada${p.protocolo ? ` (protocolo ${p.protocolo})` : ''}.`);
    if (situacao === 'enviando') falha(409, 'Esta petição está sendo enviada agora. Aguarde a resposta do tribunal.');
    if (situacao === 'incerta' && corpo.conferi_no_pje !== true) {
      falha(409, 'O último envio pode ter entrado: a conexão caiu depois que a petição saiu. Confira no PJe se ela está nos autos antes de mandar de novo.');
    }
    const arqs = await linhas('SELECT ordem, nome, descricao, tipo_documento, sha256, conteudo FROM peticao_arquivos WHERE peticao_id = $1 ORDER BY ordem', [p.id]);
    if (!arqs.length) falha(409, 'A petição está sem arquivo.');
    if (String(corpo.confirmar || '') !== conferencia(p, arqs)) falha(409, 'A petição mudou desde que você conferiu. Abra de novo e confira antes de protocolar.');
    const proc = await linha('SELECT id, tribunal, numero_limpo FROM processos WHERE id = $1', [p.processo_id]);
    if (!(await linha('SELECT 1 FROM credenciais_mni WHERE usuario_id = $1 AND tribunal = $2', [u.id, proc.tribunal]))) {
      falha(409, `Para protocolar, cadastre a sua credencial do PJe do ${String(proc.tribunal).toUpperCase()} com o certificado A1 em Configurações › Tribunais (PJe).`);
    }
    const cred = await credencialDe(u, proc.tribunal);
    if (!cred.pfx) falha(409, 'Para protocolar, cadastre o seu certificado A1 em Configurações › Tribunais (PJe): a petição é assinada com ele.');

    // trava: só um envio por vez (a segunda tentativa simultânea não acha a linha na situação de antes)
    const trava = await query(`UPDATE peticoes SET situacao = 'enviando', enviado_em = now(), protocolado_por = $2, tentativas = tentativas + 1, atualizado_em = now()
      WHERE id = $1 AND (situacao IN ('rascunho', 'recusada', 'incerta') OR (situacao = 'enviando' AND enviado_em < now() - interval '5 minutes'))`, [p.id, u.id]);
    if (!trava.rowCount) falha(409, 'Esta petição está sendo enviada agora. Aguarde a resposta do tribunal.');

    let res;
    try {
      res = await protocolarPeticao({ ...cred, numero: proc.numero_limpo, fuso: await fusoDoTribunal(proc.tribunal),
        arquivos: arqs.map((a) => ({ conteudo: a.conteudo, descricao: a.descricao, tipo_documento: a.tipo_documento })) });
    } catch (e) {
      if (!(e instanceof ErroMni)) {
        await query("UPDATE peticoes SET situacao = 'incerta', mensagem = $2, atualizado_em = now() WHERE id = $1", [p.id, 'Erro interno durante o envio.']);
        throw e;
      }
      const nova = e.incerto ? 'incerta' : 'recusada';
      await query('UPDATE peticoes SET situacao = $2, mensagem = $3, atualizado_em = now() WHERE id = $1', [p.id, nova, e.message]);
      await registrar(u, proc.id, 'peticao', false, { erro: e.message, credencialId: cred.id });
      if (e.incerto) falha(504, `${e.message} A petição pode ter entrado: confira no PJe antes de mandar de novo.`);
      falha(e.temporario ? 503 : 502, e.message);
    }
    await query(`UPDATE peticoes SET situacao = 'protocolada', protocolo = $2, data_protocolo = COALESCE($3, now()), mensagem = $4, recibo = $5,
      assinante = $6, atualizado_em = now() WHERE id = $1`, [p.id, res.protocolo, res.data_protocolo, res.mensagem, res.recibo, JSON.stringify(res.assinante || null)]);
    await registrar(u, proc.id, 'peticao', true, { idDocumento: res.protocolo ? String(res.protocolo).slice(0, 80) : null, credencialId: cred.id });
    // prazo ligado: cumprido na data do protocolo (só se ainda estava aberto)
    let prazoCumprido = false;
    if (p.prazo_id) {
      prazoCumprido = (await query(`UPDATE prazos SET situacao = 'cumprido', cumprido_em = COALESCE($2::timestamptz, now()), cumprido_por = $3
        WHERE id = $1 AND situacao = 'aberto'`, [p.prazo_id, res.data_protocolo, u.id])).rowCount > 0;
    }
    return [200, { peticao: await apresentar(await peticao(p.id)), prazo_cumprido: prazoCumprido,
      aviso: `Petição protocolada${res.protocolo ? ` (protocolo ${res.protocolo})` : ''}.${prazoCumprido ? ' O prazo ligado a ela foi marcado como cumprido.' : ''} O recibo do tribunal fica guardado aqui.` }];
  }
  return null;
}
