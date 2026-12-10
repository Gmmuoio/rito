// Site do escritório (a landing em /landing): o responsável preenche textos e troca fotos no painel
// (Configurações › Site) e a landing lê tudo pela rota pública, sem precisar mexer em arquivo.
//   logado:  GET /api/site · PUT /api/site { dados } · PUT /api/site/fotos/:slot { imagem } · DELETE /api/site/fotos/:slot
//   público: GET /api/publico/site/:conta (textos + endereço das fotos) · GET /api/publico/site/:conta/foto/:slot
// Só o responsável muda (exigirDono). A rota pública só devolve o que está aqui: nada de cliente, processo ou equipe.
import { banco, comConta, linha, linhas, query } from './db.js';
import { cabecalhosSeguranca, falha } from './http.js';
import { exigirDono } from './auth.js';

/** campos de texto da landing → tamanho máximo (os nomes são os mesmos do landing/config.js e dos data-cfg) */
export const CAMPOS_SITE = {
  escritorio: 120, oab: 60, cidade: 80, desde: 20, atendimento: 60,
  whatsapp: 20, telefoneExibicao: 30, email: 120,
  enderecoLinha1: 140, enderecoLinha2: 140, horarioLinha1: 60, horarioLinha2: 60,
  topoTitulo: 120, topoFrase: 300,
  advogadoNome: 120, apresentacao: 1200, citacao: 300,
  formacao: 120, especializacao: 120, atendimentoForma: 120,
};
export const FOTOS_SITE = [
  { slot: 'foto-1', nome: 'Fundo do topo (computador)', dica: 'Horizontal, com o assunto à direita' },
  { slot: 'foto-1-celular', nome: 'Fundo do topo (celular)', dica: 'Vertical' },
  { slot: 'foto-2', nome: 'Área: Família · passo 2', dica: 'Quadrada' },
  { slot: 'foto-3', nome: 'Área: Contratos · passo 3', dica: 'Horizontal' },
  { slot: 'foto-4', nome: 'Área: Consumidor · detalhe', dica: 'Vertical' },
  { slot: 'foto-5', nome: 'Retrato do advogado', dica: 'Vertical, ~1000×1250' },
  { slot: 'foto-6', nome: 'Passo 1 do atendimento', dica: 'Horizontal' },
  { slot: 'foto-7', nome: 'Estátua (sem fundo)', dica: 'PNG ou WebP com fundo transparente' },
];
const SLOTS = new Set(FOTOS_SITE.map((f) => f.slot));
const MAX_FOTO = 3 * 1024 * 1024;
const MAX_DUVIDAS = 12;

function limparDados(bruto) {
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) falha(400, 'dados inválidos.');
  const out = {};
  for (const [campo, max] of Object.entries(CAMPOS_SITE)) {
    const v = bruto[campo];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'string') falha(400, `${campo} precisa ser texto.`);
    const t = v.replace(/\r\n/g, '\n').trim();
    if (t.length > max) falha(400, `${campo} passa de ${max} caracteres.`);
    if (t) out[campo] = t;
  }
  if (out.whatsapp && !/^\+?\d{10,15}$/.test(out.whatsapp.replace(/[\s().-]/g, ''))) falha(400, 'WhatsApp inválido (use DDI + DDD + número).');
  if (out.whatsapp) out.whatsapp = out.whatsapp.replace(/\D/g, '');
  if (out.email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(out.email)) falha(400, 'E-mail inválido.');
  if (out.telefoneExibicao) out.telefoneLink = `+${out.telefoneExibicao.replace(/\D/g, '')}`.replace(/^\+(?=\d{10,11}$)/, '+55');
  if (bruto.duvidas !== undefined) {
    if (!Array.isArray(bruto.duvidas) || bruto.duvidas.length > MAX_DUVIDAS) falha(400, `Até ${MAX_DUVIDAS} perguntas.`);
    out.duvidas = bruto.duvidas.map((d, i) => {
      const p = typeof d?.pergunta === 'string' ? d.pergunta.trim() : '';
      const r = typeof d?.resposta === 'string' ? d.resposta.trim() : '';
      if (!p || !r) falha(400, `Pergunta ${i + 1}: preencha a pergunta e a resposta.`);
      if (p.length > 160 || r.length > 800) falha(400, `Pergunta ${i + 1}: texto longo demais.`);
      return { pergunta: p, resposta: r };
    });
  }
  return out;
}

// imagem: data URL de JPEG, PNG ou WebP; confere a assinatura dos bytes (SVG/HTML disfarçado não passa)
function lerImagem(valor) {
  if (typeof valor !== 'string' || valor.length > Math.ceil(MAX_FOTO * 1.37) + 40) falha(413, 'Foto grande demais (até 3 MB).');
  const m = valor.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!m) falha(400, 'Foto inválida (use JPEG, PNG ou WebP).');
  const b = Buffer.from(m[2], 'base64');
  if (b.length > MAX_FOTO) falha(413, 'Foto grande demais (até 3 MB).');
  const ok = m[1] === 'image/png' ? b[0] === 0x89 && b.subarray(1, 4).toString('latin1') === 'PNG'
    : m[1] === 'image/jpeg' ? b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
      : b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
  if (!ok) falha(400, 'Foto inválida (o arquivo não é a imagem que diz ser).');
  return { tipo: m[1], dados: b };
}

async function fotosDaConta() {
  const rs = await linhas('SELECT slot, length(dados) AS tamanho, atualizado_em FROM site_fotos ORDER BY slot');
  return Object.fromEntries(rs.map((r) => [r.slot, { tamanho: Number(r.tamanho), versao: new Date(r.atualizado_em).getTime() }]));
}

export async function rotasSite(req, caminho, corpo, u) {
  let r;
  if (caminho === '/api/site' && req.method === 'GET') {
    const s = await linha('SELECT dados, atualizado_em FROM site_escritorio');
    return [200, { dados: s?.dados || {}, atualizado_em: s?.atualizado_em || null, fotos: await fotosDaConta(), slots: FOTOS_SITE, conta_id: u.conta_id }];
  }
  if (caminho === '/api/site' && req.method === 'PUT') {
    exigirDono(u);
    const dados = limparDados(corpo.dados);
    await query(`INSERT INTO site_escritorio (dados) VALUES ($1)
      ON CONFLICT (conta_id) DO UPDATE SET dados = EXCLUDED.dados, atualizado_em = now()`, [JSON.stringify(dados)]);
    return [200, { dados }];
  }
  if ((r = caminho.match(/^\/api\/site\/fotos\/([a-z0-9-]{1,20})$/))) {
    if (!SLOTS.has(r[1])) falha(404, 'Foto não encontrada.');
    if (req.method === 'PUT') {
      exigirDono(u);
      const { tipo, dados } = lerImagem(corpo?.imagem);
      await query(`INSERT INTO site_fotos (slot, tipo, dados) VALUES ($1, $2, $3)
        ON CONFLICT (conta_id, slot) DO UPDATE SET tipo = EXCLUDED.tipo, dados = EXCLUDED.dados, atualizado_em = now()`, [r[1], tipo, dados]);
      return [200, { fotos: await fotosDaConta() }];
    }
    if (req.method === 'DELETE') {
      exigirDono(u);
      await query('DELETE FROM site_fotos WHERE slot = $1', [r[1]]);
      return [200, { fotos: await fotosDaConta() }];
    }
  }
  return null;
}

// pública: devolve true se respondeu. Dados públicos por natureza (é o site do escritório): qualquer origem lê, sem cookie.
export async function rotaSitePublico(req, res, caminho) {
  const r = caminho.match(/^\/api\/publico\/site\/(\d{1,9})(?:\/foto\/([a-z0-9-]{1,20}))?$/);
  if (!r) return false;
  const publico = { ...cabecalhosSeguranca(), 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' };
  const json = (status, obj) => { res.writeHead(status, { ...publico, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60' }); res.end(JSON.stringify(obj)); return true; };
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(405, { erro: 'Só leitura.' });
  const contaId = Number(r[1]);
  const conta = (await banco().query('SELECT id FROM contas WHERE id = $1 AND ativo', [contaId])).rows[0];
  if (!conta) return json(404, { erro: 'Escritório não encontrado.' });
  if (r[2]) {
    if (!SLOTS.has(r[2])) return json(404, { erro: 'Foto não encontrada.' });
    const f = await comConta(contaId, () => linha('SELECT tipo, dados FROM site_fotos WHERE slot = $1', [r[2]]));
    if (!f) return json(404, { erro: 'Foto não encontrada.' });
    res.writeHead(200, { ...publico, 'Content-Type': f.tipo, 'Content-Length': f.dados.length, 'Cache-Control': 'public, max-age=300',
      'Content-Security-Policy': "default-src 'none'; sandbox" });
    res.end(req.method === 'HEAD' ? undefined : f.dados);
    return true;
  }
  const [s, fotos] = await comConta(contaId, async () => [await linha('SELECT dados FROM site_escritorio'), await fotosDaConta()]);
  const base = `/api/publico/site/${contaId}/foto`;
  return json(200, { dados: s?.dados || {}, fotos: Object.fromEntries(Object.entries(fotos).map(([slot, f]) => [slot, `${base}/${slot}?v=${f.versao}`])) });
}
