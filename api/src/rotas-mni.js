// Rotas do MNI do PJe (src/mni.js): credencial pessoal do advogado por tribunal, consulta do processo (valor da causa,
// partes com CPF/CNPJ, lista de documentos dos autos) e download de um documento na hora.
// Regras: a credencial é de quem a cadastrou e só ele a usa; senha e certificado ficam cifrados e nunca voltam; cada
// consulta e cada download ficam registrados; documentos não ficam guardados no Rito.
import { linha, linhas, query } from './db.js';
import { falha } from './http.js';
import { exigirJuridico, exigirAdvogado } from './auth.js';
import { cifrar, decifrar, CONTEXTO } from './segredos.js';
import { gravarConsultaMni, fusoDoTribunal, semMniDoPje } from './mni-gravar.js';
import { consultarProcessoMni, validarEndpoint, lerCertificado, ErroMni } from './mni.js';
import { registrarAuditoria } from './auditoria.js';

const LIMITE_PFX = 64 * 1024;
const LIMITE_DOCUMENTO = 25 * 1024 * 1024;

const apresentarCredencial = (c) => ({
  id: c.id, tribunal: c.tribunal, endpoint: c.endpoint, cpf: `•••.•••.${c.cpf.slice(6, 9)}-${c.cpf.slice(9)}`,
  usa_senha: !!c.senha_cifrada, usa_certificado: !!c.pfx_cifrado, certificado: c.certificado, ultimo_uso: c.ultimo_uso, ultimo_erro: c.ultimo_erro,
});

export async function credencialDe(u, tribunal) {
  const c = await linha('SELECT * FROM credenciais_mni WHERE usuario_id = $1 AND tribunal = $2', [u.id, tribunal]);
  if (!c) falha(409, `Cadastre a sua credencial do PJe do ${String(tribunal).toUpperCase()} (MNI) para consultar por aqui.`);
  const ctx = CONTEXTO.pje(c.conta_id, c.usuario_id);
  return {
    id: c.id, endpoint: c.endpoint, cpf: c.cpf, senha: decifrar(c.senha_cifrada, ctx),
    pfx: c.pfx_cifrado ? Buffer.from(decifrar(c.pfx_cifrado, ctx) || '', 'base64') : null, pfxSenha: decifrar(c.pfx_senha_cifrada, ctx),
  };
}

export async function registrar(u, processoId, acao, ok, { idDocumento = null, erro = null, credencialId = null } = {}) {
  await query('INSERT INTO mni_acessos (usuario_id, processo_id, acao, id_documento, ok, erro) VALUES ($1, $2, $3, $4, $5, $6)', [u.id, processoId, acao, idDocumento, ok, erro]);
  if (credencialId) await query('UPDATE credenciais_mni SET ultimo_uso = now(), ultimo_erro = $2 WHERE id = $1', [credencialId, ok ? null : erro]);
}
const traduzir = (e) => (e instanceof ErroMni ? falha(e.temporario ? 503 : 502, e.message) : (() => { throw e; })());

export async function rotasMni(req, caminho, corpo, u) {
  const m = req.method;
  let r;

  // ---------- credenciais (cada advogado cuida das suas) ----------
  if (caminho === '/api/mni/credenciais' && m === 'GET') {
    exigirJuridico(u);
    return [200, { credenciais: (await linhas('SELECT * FROM credenciais_mni WHERE usuario_id = $1 ORDER BY tribunal', [u.id])).map(apresentarCredencial) }];
  }
  if (caminho === '/api/mni/credenciais' && m === 'POST') {
    exigirAdvogado(u);
    if (u.via_token) falha(403, 'Cadastre credenciais com login, não com token.');
    const tribunal = String(corpo.tribunal || '').toLowerCase().trim();
    if (!/^[a-z0-9-]{2,12}$/.test(tribunal)) falha(400, 'tribunal: índice como tjmt, trt1, trf1.');
    const naoPje = await semMniDoPje(tribunal);
    if (naoPje) falha(400, naoPje);
    let endpoint;
    try { endpoint = validarEndpoint(corpo.endpoint); } catch (e) { falha(400, e.message); }
    const cpf = String(corpo.cpf || '').replace(/\D/g, '');
    if (cpf.length !== 11) falha(400, 'CPF com 11 dígitos (o mesmo do login no PJe).');
    // campo vazio mantém o que já estava guardado (reenviar só o certificado não apaga a senha, e vice-versa);
    // para tirar, mande remover_senha / remover_certificado
    const antes = await linha('SELECT senha_cifrada, pfx_cifrado, pfx_senha_cifrada, certificado FROM credenciais_mni WHERE usuario_id = $1 AND tribunal = $2', [u.id, tribunal]);
    const senha = typeof corpo.senha === 'string' && corpo.senha ? corpo.senha : null;
    let pfx = null, cert = null;
    if (corpo.pfx_base64) {
      pfx = Buffer.from(String(corpo.pfx_base64), 'base64');
      if (!pfx.length || pfx.length > LIMITE_PFX) falha(400, 'Arquivo de certificado inválido.');
      try { cert = lerCertificado(pfx, String(corpo.pfx_senha || '')); } catch (e) { falha(400, e.message); }
      if (cert.vencido) falha(400, `Certificado vencido em ${cert.valido_ate.slice(0, 10)}.`);
      // sem o CPF lido do certificado não dá para garantir que ele é do próprio advogado (o A1 de outra pessoa entraria)
      if (!cert.cpf) falha(400, 'Não foi possível ler o CPF do titular neste certificado. Use o certificado A1 ICP-Brasil de pessoa física com o seu CPF.');
      if (cert.cpf !== cpf) falha(400, 'O certificado é de outro CPF.');
    }
    const ctx = CONTEXTO.pje(u.conta_id, u.id);
    const senhaCifrada = senha ? cifrar(senha, ctx) : corpo.remover_senha === true ? null : antes?.senha_cifrada ?? null;
    const manterPfx = !pfx && corpo.remover_certificado !== true && antes?.pfx_cifrado;
    if (manterPfx && antes.certificado?.cpf && antes.certificado.cpf !== cpf) falha(400, 'O certificado guardado é de outro CPF: envie o certificado de novo ou remova.');
    const pfxCifrado = pfx ? cifrar(pfx.toString('base64'), ctx) : manterPfx ? antes.pfx_cifrado : null;
    const pfxSenhaCifrada = pfx ? cifrar(String(corpo.pfx_senha || ''), ctx) : manterPfx ? antes.pfx_senha_cifrada : null;
    const certificado = cert ? JSON.stringify((({ impressao: _i, ...resto }) => resto)(cert)) : manterPfx ? JSON.stringify(antes.certificado) : null;
    if (!senhaCifrada && !pfxCifrado) falha(400, 'Informe a senha do PJe e/ou o certificado A1.');
    const c = await linha(`INSERT INTO credenciais_mni (usuario_id, tribunal, endpoint, cpf, senha_cifrada, pfx_cifrado, pfx_senha_cifrada, certificado)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      ON CONFLICT (conta_id, usuario_id, tribunal) DO UPDATE SET endpoint = EXCLUDED.endpoint, cpf = EXCLUDED.cpf,
        senha_cifrada = EXCLUDED.senha_cifrada, pfx_cifrado = EXCLUDED.pfx_cifrado, pfx_senha_cifrada = EXCLUDED.pfx_senha_cifrada,
        certificado = EXCLUDED.certificado, ultimo_erro = NULL
      RETURNING *`, [u.id, tribunal, endpoint, cpf, senhaCifrada, pfxCifrado, pfxSenhaCifrada, certificado]);
    // trilha de auditoria: quem cadastrou/trocou a credencial de qual tribunal e de que tipo. Nunca senha, certificado,
    // CPF ou titular (o registro é imutável)
    await registrarAuditoria({ usuario: u, acao: antes ? 'mni.credencial_trocar' : 'mni.credencial_cadastrar', entidade: 'credenciais_mni', entidadeId: c.id,
      antes: antes ? { tribunal, usa_senha: !!antes.senha_cifrada, usa_certificado: !!antes.pfx_cifrado } : null,
      depois: { tribunal, endpoint: c.endpoint, usa_senha: !!c.senha_cifrada, usa_certificado: !!c.pfx_cifrado, certificado_novo: !!pfx }, req });
    return [201, { credencial: apresentarCredencial(c), aviso: 'Senha e certificado ficam cifrados e só você usa. Teste com um processo seu.' }];
  }
  if ((r = caminho.match(/^\/api\/mni\/credenciais\/(\d+)$/)) && m === 'DELETE') {
    exigirJuridico(u);
    const apagada = await linha('DELETE FROM credenciais_mni WHERE id = $1 AND usuario_id = $2 RETURNING id, tribunal, senha_cifrada IS NOT NULL AS usa_senha, pfx_cifrado IS NOT NULL AS usa_certificado', [Number(r[1]), u.id]);
    if (!apagada) falha(404, 'Credencial não encontrada.');
    await registrarAuditoria({ usuario: u, acao: 'mni.credencial_remover', entidade: 'credenciais_mni', entidadeId: apagada.id,
      antes: { tribunal: apagada.tribunal, usa_senha: apagada.usa_senha, usa_certificado: apagada.usa_certificado }, req });
    return [200, { ok: true }];
  }

  // ---------- consulta do processo pelo MNI ----------
  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/mni$/))) {
    exigirJuridico(u);
    const p = await linha('SELECT id, numero_limpo, numero_cnj, tribunal, valor_causa, competencia, codigo_localidade, nivel_sigilo, mni_consultado_em, mni_erro FROM processos WHERE id = $1', [Number(r[1])]);
    if (!p) falha(404, 'Processo não encontrado.');
    if (m === 'GET') {
      return [200, {
        consultado_em: p.mni_consultado_em, erro: p.mni_erro, sigiloso: Number(p.nivel_sigilo) > 0,
        valor_causa: p.valor_causa != null ? Number(p.valor_causa) : null, competencia: p.competencia, codigo_localidade: p.codigo_localidade,
        partes: await linhas('SELECT polo, nome, tipo_pessoa, documento, advogados FROM processo_partes WHERE processo_id = $1 ORDER BY polo, nome', [p.id]),
        documentos: await linhas(`SELECT id_documento, tipo, descricao, data_hora, mimetype, nivel_sigilo, vinculado_a FROM processo_documentos
          WHERE processo_id = $1 ORDER BY data_hora DESC NULLS LAST`, [p.id]),
      }];
    }
    if (m === 'POST') {
      exigirAdvogado(u);
      const cred = await credencialDe(u, p.tribunal);
      let res;
      try {
        res = await consultarProcessoMni({ ...cred, numero: p.numero_limpo, movimentos: false, fuso: await fusoDoTribunal(p.tribunal) });
      } catch (e) {
        await query('UPDATE processos SET mni_erro = $2 WHERE id = $1', [p.id, e.message]);
        await registrar(u, p.id, 'consulta', false, { erro: e.message, credencialId: cred.id });
        traduzir(e);
      }
      const gravado = await gravarConsultaMni(p.id, res);
      await registrar(u, p.id, 'consulta', true, { credencialId: cred.id });
      if (gravado.sigiloso) {
        return [200, { ok: true, sigiloso: true, valor_causa: res.valor_causa, partes: 0, documentos: 0,
          aviso: 'Processo em segredo de justiça: o Rito guarda só a capa (sem partes e sem lista de documentos). Consulte o resto no PJe.' }];
      }
      return [200, { ok: true, valor_causa: res.valor_causa, partes: res.partes.length, documentos: res.documentos.length,
        aviso: 'Consultar o processo pelo MNI não abre intimação nem conta prazo.',
        // alguns PJe não devolvem os metadados dos documentos com incluirDocumentos=false (a conferir no tribunal real)
        ...(res.documentos.length ? {} : { aviso_documentos: 'O tribunal não devolveu a lista de documentos nesta consulta. Em alguns PJe ela só vem pedindo os documentos; avise a equipe do Rito com o nome do tribunal.' }) }];
    }
  }

  // ---------- documento dos autos, baixado na hora ----------
  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/mni\/documentos\/([A-Za-z0-9._-]{1,80})$/)) && m === 'GET') {
    // baixar usa a credencial pessoal do PJe: é ato de advogado (estagiário recebe 403, e não "cadastre sua credencial")
    exigirAdvogado(u);
    const p = await linha('SELECT id, numero_limpo, tribunal, nivel_sigilo FROM processos WHERE id = $1', [Number(r[1])]);
    if (!p) falha(404, 'Processo não encontrado.');
    if (Number(p.nivel_sigilo) > 0) falha(403, 'Processo em segredo de justiça: o Rito não lista nem baixa os documentos. Consulte no PJe.');
    const meta = await linha('SELECT id_documento, descricao, mimetype FROM processo_documentos WHERE processo_id = $1 AND id_documento = $2', [p.id, r[2]]);
    if (!meta) falha(404, 'Documento não está na lista deste processo (consulte o processo pelo MNI antes).');
    const cred = await credencialDe(u, p.tribunal);
    let res;
    try {
      res = await consultarProcessoMni({ ...cred, numero: p.numero_limpo, movimentos: false, idsDocumentos: [meta.id_documento], fuso: await fusoDoTribunal(p.tribunal) });
    } catch (e) {
      await registrar(u, p.id, 'documento', false, { idDocumento: meta.id_documento, erro: e.message, credencialId: cred.id });
      traduzir(e);
    }
    const doc = res.documentos.find((d) => d.id_documento === meta.id_documento && d.conteudo);
    if (!doc) {
      await registrar(u, p.id, 'documento', false, { idDocumento: meta.id_documento, erro: 'sem conteúdo', credencialId: cred.id });
      falha(404, 'O tribunal não devolveu o conteúdo deste documento (pode ser sigiloso para o seu acesso).');
    }
    if (doc.conteudo.length > LIMITE_DOCUMENTO) falha(413, 'Documento grande demais para baixar por aqui.');
    await registrar(u, p.id, 'documento', true, { idDocumento: meta.id_documento, credencialId: cred.id });
    return [200, { documento: { id_documento: doc.id_documento, descricao: doc.descricao || meta.descricao, mimetype: doc.mimetype || meta.mimetype || 'application/octet-stream',
      tamanho: doc.conteudo.length, conteudo_base64: doc.conteudo.toString('base64') } }];
  }

  // mapa tribunal → sistema eletrônico (tabela tribunais_sistemas, igual para todos; editada por migração/SQL)
  if ((caminho === '/api/tribunais/sistemas' || (r = caminho.match(/^\/api\/tribunais\/([a-z0-9-]{2,12})$/))) && m === 'GET') {
    exigirJuridico(u);
    if (r) {
      const t = await linha('SELECT * FROM tribunais_sistemas WHERE sigla = $1', [r[1]]);
      if (!t) falha(404, 'Tribunal não encontrado na tabela.');
      return [200, { tribunal: t }];
    }
    return [200, { tribunais: await linhas('SELECT * FROM tribunais_sistemas ORDER BY segmento, sigla') }];
  }

  if (caminho === '/api/mni/acessos' && m === 'GET') {
    exigirJuridico(u);
    const todos = u.papel === 'dono';
    return [200, { acessos: await linhas(`SELECT a.id, a.acao, a.id_documento, a.ok, a.erro, a.criado_em, us.nome AS usuario, p.numero_cnj
      FROM mni_acessos a LEFT JOIN usuarios us ON us.id = a.usuario_id LEFT JOIN processos p ON p.id = a.processo_id
      WHERE ($1::boolean OR a.usuario_id = $2) ORDER BY a.id DESC LIMIT 200`, [todos, u.id]) }];
  }
  return null;
}
