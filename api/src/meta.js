// Meta (Facebook/Instagram) pelas APIs oficiais da Graph API, com o app da Meta do próprio escritório:
//
//   1. Lead Ads → lead no Rito. Quem preenche o formulário de um anúncio vira lead com origem "Meta Ads", campanha,
//      anúncio e formulário. Chega pelo webhook "leadgen" (página assinada no app) e, para quem não tem URL pública,
//      pelo botão/rotina "Buscar leads" (formulários da página → leads novos). Opcional: mensagem informativa no
//      WhatsApp para o lead com telefone (sem promessa nem captação: Provimento 205/2021 da OAB).
//   2. Direct do Instagram na caixa da equipe. A conta profissional do Instagram ligada à página manda as mensagens
//      pelo webhook (objeto "instagram"); a conversa entra em Conversas com canal "instagram" (jid "ig:<id>") e a equipe
//      responde pela própria caixa (Send API da página, janela de 24 h da Meta). Sem telefone, a conversa nunca é
//      ligada a cliente automaticamente: é sempre lead e vai para a equipe (o assistente não manda dado de processo).
//   3. Resultado das campanhas: gasto, leads e custo por lead da conta de anúncios (insights, só leitura), cruzados com
//      os leads do Rito daquela campanha que viraram cliente.
//
// Segurança: token e App Secret cifrados (CONTEXTO.meta); toda chamada leva o appsecret_proof; o token vai no
// cabeçalho, nunca na URL. O webhook tem token próprio por escritório na URL, a verificação pede o verify token e o
// POST precisa da assinatura X-Hub-Signature-256 com o App Secret.
import crypto from 'node:crypto';
import { banco, comConta, linha, linhas, query } from './db.js';
import { falha } from './http.js';
import { exigirDono, exigirJuridico } from './auth.js';
import { cifrar, decifrar, CONTEXTO, podeGuardarSegredos } from './segredos.js';
import { assinaturaMetaValida } from './wa-provedores.js';

const VERSAO = () => process.env.META_VERSAO || process.env.WA_META_VERSAO || 'v23.0';
// endereço da Graph API: trocado só em teste (nunca em produção)
const GRAPH = () => (process.env.NODE_ENV !== 'production' && process.env.META_GRAPH_URL) || 'https://graph.facebook.com';
const ROTA = /^\/api\/publico\/webhook-meta\/([0-9a-f]{48})$/;
const LIMITE = 1024 * 1024;
const CAMPOS_LEAD = 'created_time,field_data,ad_id,ad_name,adset_name,campaign_id,campaign_name,form_id,platform';
export const hashDoToken = (t) => crypto.createHash('sha256').update(String(t), 'utf8').digest('hex');

// ---------- configuração ----------
async function linhaMeta() { return linha('SELECT * FROM meta_integracao'); }

/** configuração do escritório com os segredos abertos (dentro de comConta) */
export async function lerMeta() {
  const r = await linhaMeta();
  if (!r) return null;
  const k = CONTEXTO.meta(r.conta_id);
  return { ...r, appSecret: decifrar(r.app_secret_cifrado, k), token: decifrar(r.token_cifrado, k) };
}

const apresentar = (r) => ({
  configurado: !!(r?.token_cifrado && r?.app_secret_cifrado && r?.pagina_id),
  tem_token: !!r?.token_cifrado, tem_app_secret: !!r?.app_secret_cifrado,
  pagina_id: r?.pagina_id || null, pagina_nome: r?.pagina_nome || null,
  instagram_id: r?.instagram_id || null, instagram_usuario: r?.instagram_usuario || null,
  conta_anuncios_id: r?.conta_anuncios_id || null,
  instagram_ligado: r?.instagram_ligado ?? true, leads_ligado: r?.leads_ligado ?? true, lead_whatsapp: r?.lead_whatsapp ?? false,
  verify_token: r?.verify_token || null, leads_buscados_em: r?.leads_buscados_em || null,
});

// ---------- Graph API ----------
export class ErroMeta extends Error {
  constructor(msg, status = 502, codigo = null) { super(msg); this.status = status; this.codigo = codigo; }
}

/** chamada à Graph API com o token no cabeçalho e o appsecret_proof; devolve o JSON ou lança ErroMeta */
export async function graph(cfg, caminho, { metodo = 'GET', params = {}, corpo = null, token = cfg.token, fetchFn = fetch } = {}) {
  if (!token) throw new ErroMeta('Falta o token da Meta (Configurações > Meta).', 409);
  const u = new URL(`${GRAPH()}/${VERSAO()}/${String(caminho).replace(/^\/+/, '')}`);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) u.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  if (cfg.appSecret) u.searchParams.set('appsecret_proof', crypto.createHmac('sha256', cfg.appSecret).update(token).digest('hex'));
  let r;
  try {
    r = await fetchFn(u, {
      method: metodo,
      headers: { Authorization: `Bearer ${token}`, ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
      body: corpo ? JSON.stringify(corpo) : undefined,
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new ErroMeta('A Meta não respondeu agora. Tente de novo em instantes.', 503);
  }
  const dados = await r.json().catch(() => null);
  if (!r.ok || dados?.error) {
    const e = dados?.error || {};
    const msg = e.code === 190 ? 'O token da Meta venceu ou foi revogado: gere outro e salve em Configurações > Meta.'
      : e.code === 10 || e.code === 200 ? `A Meta recusou por falta de permissão (${e.message || 'permissão'}). Confira as permissões do app.`
        : e.code === 551 || /outside of allowed window|24 hour/i.test(e.message || '') ? 'Fora da janela de 24 horas da Meta: só dá para responder no Instagram até 24 h depois da última mensagem da pessoa.'
          : `Meta: ${e.message || `erro ${r.status}`}`;
    throw new ErroMeta(msg, r.status >= 500 ? 503 : 502, e.code ?? null);
  }
  return dados;
}

// token da página (Send API do Instagram, assinatura da página, formulários): tirado do token do app e guardado em memória
const tokensPagina = new Map(); // conta → { token, ate }
async function tokenDaPagina(cfg, fetchFn) {
  const c = tokensPagina.get(cfg.conta_id);
  if (c && c.ate > Date.now()) return c.token;
  const p = await graph(cfg, cfg.pagina_id, { params: { fields: 'access_token' }, fetchFn });
  if (!p.access_token) throw new ErroMeta('O token não dá acesso à página (é preciso ser administrador da página).', 409);
  tokensPagina.set(cfg.conta_id, { token: p.access_token, ate: Date.now() + 30 * 60000 });
  return p.access_token;
}
export function _limparTokensPagina() { tokensPagina.clear(); }

// ---------- Lead Ads ----------
const valor = (campos, ...nomes) => {
  for (const n of nomes) {
    const c = campos.find((x) => x.name === n);
    if (c?.values?.length) return String(c.values[0]).trim();
  }
  return null;
};
const ROTULO_PLATAFORMA = { fb: 'Facebook', ig: 'Instagram', facebook: 'Facebook', instagram: 'Instagram' };

/** grava o lead (sem repetir o mesmo leadgen); devolve { lead, novo } */
export async function salvarLead(contaId, l, { fetchFn } = {}) {
  const campos = Array.isArray(l.field_data) ? l.field_data : [];
  const nome = valor(campos, 'full_name', 'nome_completo', 'nome') || [valor(campos, 'first_name'), valor(campos, 'last_name')].filter(Boolean).join(' ') || null;
  const telefone = valor(campos, 'phone_number', 'telefone', 'whatsapp');
  const email = valor(campos, 'email');
  const conhecidos = new Set(['full_name', 'nome_completo', 'nome', 'first_name', 'last_name', 'phone_number', 'telefone', 'whatsapp', 'email']);
  const respostas = Object.fromEntries(campos.filter((c) => !conhecidos.has(c.name)).map((c) => [String(c.name).slice(0, 80), (c.values || []).map(String).join(', ').slice(0, 1000)]));
  const plataforma = String(l.platform || '').toLowerCase().slice(0, 12) || null;
  const mensagem = [
    `Formulário do anúncio${l.campaign_name ? ` · campanha "${l.campaign_name}"` : ''}${plataforma ? ` · ${ROTULO_PLATAFORMA[plataforma] || plataforma}` : ''}`,
    ...Object.entries(respostas).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`),
  ].join('\n').slice(0, 5000);
  const novo = await linha(`INSERT INTO leads (nome, telefone, email, mensagem, origem, meta_lead_id, campanha_id, campanha_nome, anuncio_nome,
      formulario_id, plataforma, respostas, ultima_entrada_em)
    VALUES ($1, $2, $3, $4, 'meta_ads', $5, $6, $7, $8, $9, $10, $11, COALESCE($12::timestamptz, now()))
    ON CONFLICT (conta_id, meta_lead_id) WHERE meta_lead_id IS NOT NULL DO NOTHING RETURNING *`, [
    nome?.slice(0, 200) || null, telefone?.slice(0, 30) || null, email?.slice(0, 200) || null, mensagem, String(l.id),
    l.campaign_id ? String(l.campaign_id) : null, l.campaign_name ? String(l.campaign_name).slice(0, 300) : null,
    l.ad_name ? String(l.ad_name).slice(0, 300) : null, l.form_id ? String(l.form_id) : null, plataforma,
    JSON.stringify(respostas), l.created_time || null,
  ]);
  if (!novo) return { lead: await linha('SELECT * FROM leads WHERE meta_lead_id = $1', [String(l.id)]), novo: false };
  const cfg = await linhaMeta();
  if (cfg?.lead_whatsapp && telefone) await avisarLeadNoWhatsapp(contaId, novo, { fetchFn }).catch((e) => console.warn(`Meta (conta ${contaId}): aviso ao lead no WhatsApp falhou: ${e.message}`));
  return { lead: novo, novo: true };
}

// mensagem informativa (sem promessa, sem preço, sem captação): a conversa entra na caixa da equipe ligada ao lead
async function avisarLeadNoWhatsapp(contaId, lead) {
  const { jidDoTelefone, status } = await import('./whatsapp.js');
  const { responder } = await import('./atendimento.js');
  const jid = jidDoTelefone(lead.telefone);
  if (!jid || !(await status(contaId)).conectado) return;
  const conv = await linha(`INSERT INTO wa_conversas (jid, numero, nome, lead_id) VALUES ($1, $2, $3, $4)
    ON CONFLICT (conta_id, jid) DO UPDATE SET lead_id = COALESCE(wa_conversas.lead_id, EXCLUDED.lead_id), nome = COALESCE(wa_conversas.nome, EXCLUDED.nome)
    RETURNING *`, [jid, jid.split('@')[0], lead.nome, lead.id]);
  await query('UPDATE leads SET wa_contato_id = $2 WHERE id = $1', [lead.id, conv.id]);
  const escritorio = (await linha('SELECT nome FROM contas WHERE id = conta_atual()'))?.nome || 'escritório';
  const primeiro = String(lead.nome || '').trim().split(/\s+/)[0];
  await responder(contaId, conv, `Olá${primeiro ? `, ${primeiro}` : ''}! Recebemos o seu contato pelo formulário do ${escritorio}. Uma pessoa da equipe vai falar com você por aqui.`, { autor: 'sistema' });
}

/** busca um lead pelo id do leadgen (webhook) e grava */
export async function processarLeadgen(contaId, leadgenId, { fetchFn } = {}) {
  return comConta(contaId, async () => {
    const cfg = await lerMeta();
    if (!cfg?.token || !cfg.leads_ligado) return { ignorado: true };
    if (await linha('SELECT 1 FROM leads WHERE meta_lead_id = $1', [String(leadgenId)])) return { repetido: true };
    const l = await graph(cfg, String(leadgenId), { params: { fields: CAMPOS_LEAD }, fetchFn });
    return salvarLead(contaId, l, { fetchFn });
  });
}

/** busca na API os leads novos de todos os formulários da página (quem não tem URL pública, ou leads perdidos) */
export async function buscarLeads(cfg, { fetchFn, desde = null } = {}) {
  const tokenPg = await tokenDaPagina(cfg, fetchFn);
  const inicio = desde || cfg.leads_buscados_em || new Date(Date.now() - 30 * 86400000);
  const filtro = [{ field: 'time_created', operator: 'GREATER_THAN', value: Math.floor(new Date(inicio).getTime() / 1000) - 60 }];
  const res = { formularios: 0, novos: 0, ja_tinha: 0 };
  let formularios = await graph(cfg, `${cfg.pagina_id}/leadgen_forms`, { params: { fields: 'id,name', limit: '100' }, token: tokenPg, fetchFn });
  for (let pg = 0; pg < 5 && formularios; pg++) {
    for (const f of formularios.data || []) {
      res.formularios++;
      let leads = await graph(cfg, `${f.id}/leads`, { params: { fields: CAMPOS_LEAD, filtering: filtro, limit: '100' }, token: tokenPg, fetchFn });
      for (let p = 0; p < 10 && leads; p++) {
        for (const l of leads.data || []) {
          const { novo } = await salvarLead(cfg.conta_id, { ...l, form_id: l.form_id || f.id }, { fetchFn });
          if (novo) res.novos++; else res.ja_tinha++;
        }
        leads = leads.paging?.next && leads.paging?.cursors?.after
          ? await graph(cfg, `${f.id}/leads`, { params: { fields: CAMPOS_LEAD, filtering: filtro, limit: '100', after: leads.paging.cursors.after }, token: tokenPg, fetchFn })
          : null;
      }
    }
    formularios = formularios.paging?.next && formularios.paging?.cursors?.after
      ? await graph(cfg, `${cfg.pagina_id}/leadgen_forms`, { params: { fields: 'id,name', limit: '100', after: formularios.paging.cursors.after }, token: tokenPg, fetchFn })
      : null;
  }
  await query('UPDATE meta_integracao SET leads_buscados_em = now()');
  return res;
}

// ---------- Instagram ----------
const ROTULO_ANEXO = { image: '[imagem]', video: '[vídeo]', audio: '[áudio]', file: '[arquivo]', story_mention: '[menção no story]', share: '[publicação compartilhada]', reel: '[reel]', ig_reel: '[reel]' };

/** eventos do webhook do Instagram → mensagens para a caixa (ignora eco, apagadas e o que a própria conta mandou) */
export function lerMensagensInstagram(corpo, igContaId) {
  const msgs = [];
  for (const e of Array.isArray(corpo?.entry) ? corpo.entry : []) {
    for (const ev of Array.isArray(e.messaging) ? e.messaging : []) {
      const m = ev.message;
      const de = String(ev.sender?.id || '');
      if (!m || m.is_echo || m.is_deleted || !de || de === String(igContaId || '')) continue;
      const anexos = (Array.isArray(m.attachments) ? m.attachments : []).map((a) => ROTULO_ANEXO[a.type] || '[anexo]');
      const texto = [m.text, ...anexos].filter(Boolean).join(' ').trim();
      if (!texto) continue;
      msgs.push({ igsid: de, texto: texto.slice(0, 4000), mid: m.mid ? String(m.mid).slice(0, 200) : null });
    }
  }
  return msgs;
}

/** resposta da equipe pelo Instagram (chamada por whatsapp.enviarTexto quando o jid é "ig:") */
export async function enviarInstagram(contaId, jid, texto, { fetchFn } = {}) {
  const cfg = await lerMeta();
  if (!cfg?.token || !cfg.pagina_id) throw new ErroMeta('O Instagram do escritório não está conectado (Configurações > Meta).', 409);
  const igsid = String(jid).slice(3);
  const tokenPg = await tokenDaPagina(cfg, fetchFn);
  const r = await graph(cfg, `${cfg.pagina_id}/messages`, {
    metodo: 'POST', token: tokenPg, fetchFn,
    corpo: { recipient: { id: igsid }, message: { text: String(texto).slice(0, 1000) }, messaging_type: 'RESPONSE' },
  });
  return { wa_id: r.message_id ? String(r.message_id) : null };
}

async function nomeNoInstagram(cfg, igsid, fetchFn) {
  try {
    const tokenPg = await tokenDaPagina(cfg, fetchFn);
    const p = await graph(cfg, igsid, { params: { fields: 'name,username' }, token: tokenPg, fetchFn });
    return p.name || (p.username ? `@${p.username}` : null);
  } catch { return null; }
}

// ---------- webhook público ----------
function responder(res, status, corpo, tipo = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': tipo, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(typeof corpo === 'string' ? corpo : JSON.stringify(corpo));
}
async function lerCru(req) {
  const partes = [];
  let tam = 0;
  for await (const p of req) { tam += p.length; if (tam > LIMITE) return null; partes.push(p); }
  return Buffer.concat(partes);
}
async function destino(token) {
  const r = (await banco().query(`SELECT w.conta_id FROM meta_webhook_rotas w JOIN contas c ON c.id = w.conta_id
    WHERE w.token_hash = $1 AND c.ativo`, [hashDoToken(token)])).rows[0];
  if (!r) return null;
  const cfg = await comConta(r.conta_id, lerMeta);
  if (!cfg?.webhook_token || cfg.webhook_token.length !== token.length || !crypto.timingSafeEqual(Buffer.from(cfg.webhook_token), Buffer.from(token))) return null;
  return cfg;
}

/** GET (verificação) e POST (eventos) de /api/publico/webhook-meta/<token>; devolve true se a rota é deste módulo */
export async function rotaWebhookMeta(req, res, caminho, url, { fetchFn } = {}) {
  const m = ROTA.exec(caminho);
  if (!m) {
    if (caminho.startsWith('/api/publico/webhook-meta')) { responder(res, 404, { erro: 'Rota não encontrada.' }); return true; }
    return false;
  }
  if (req.method !== 'GET' && req.method !== 'POST') { responder(res, 405, { erro: 'Método não permitido.' }); return true; }
  const cfg = await destino(m[1]);
  if (!cfg) { req.resume(); responder(res, 404, { erro: 'Rota não encontrada.' }); return true; }
  if (req.method === 'GET') {
    const q = url.searchParams;
    if (cfg.verify_token && q.get('hub.mode') === 'subscribe' && q.get('hub.challenge') && q.get('hub.verify_token') === cfg.verify_token) {
      responder(res, 200, String(q.get('hub.challenge')).slice(0, 200), 'text/plain; charset=utf-8');
    } else responder(res, 403, { erro: 'Verificação recusada.' });
    return true;
  }
  const bruto = await lerCru(req);
  if (!bruto) { responder(res, 413, { erro: 'Conteúdo grande demais.' }); return true; }
  if (!assinaturaMetaValida(cfg.appSecret, bruto, req.headers['x-hub-signature-256'])) {
    console.warn(`[recusa] POST /api/publico/webhook-meta/… 401 conta=${cfg.conta_id} ${cfg.appSecret ? 'assinatura inválida' : 'App Secret não cadastrado'}`);
    responder(res, 401, { erro: 'Assinatura inválida.' });
    return true;
  }
  let corpo;
  try { corpo = JSON.parse(bruto.toString('utf8') || '{}'); } catch { responder(res, 400, { erro: 'JSON inválido.' }); return true; }
  // a Meta quer o 200 logo; o tratamento segue depois
  responder(res, 200, { ok: true });
  await tratarEventos(cfg, corpo, { fetchFn }).catch((e) => console.error(`Meta (webhook, conta ${cfg.conta_id}):`, e.message));
  return true;
}

export async function tratarEventos(cfg, corpo, { fetchFn } = {}) {
  const contaId = cfg.conta_id;
  if (corpo?.object === 'page') {
    for (const e of (corpo.entry || []).slice(0, 50)) {
      for (const ch of e.changes || []) {
        if (ch.field === 'leadgen' && ch.value?.leadgen_id) {
          await processarLeadgen(contaId, String(ch.value.leadgen_id), { fetchFn })
            .catch((err) => console.warn(`Meta (lead ${ch.value.leadgen_id}, conta ${contaId}): ${err.message}`));
        }
      }
    }
  }
  if (corpo?.object === 'instagram' && cfg.instagram_ligado) {
    const { receber } = await import('./atendimento.js');
    for (const msg of lerMensagensInstagram(corpo, cfg.instagram_id).slice(0, 50)) {
      const jid = `ig:${msg.igsid}`;
      const conhecida = await comConta(contaId, () => linha('SELECT nome FROM wa_conversas WHERE jid = $1', [jid]));
      const nome = conhecida?.nome || await comConta(contaId, () => nomeNoInstagram(cfg, msg.igsid, fetchFn));
      await receber(contaId, { jid, nome, texto: msg.texto, waId: msg.mid ? `ig:${msg.mid}` : null, canal: 'instagram' }, { fetchFn })
        .catch((err) => console.error(`Instagram (conta ${contaId}):`, err.message));
    }
  }
}

// ---------- resultado das campanhas ----------
const TIPOS_LEAD = ['lead', 'onsite_conversion.lead_grouped', 'leadgen_grouped', 'offsite_conversion.fb_pixel_lead'];
const cacheCampanhas = new Map(); // conta:dias → { ate, dados }

export async function campanhas(cfg, dias, { fetchFn } = {}) {
  const ate = new Date();
  const desde = new Date(Date.now() - dias * 86400000);
  const dia = (d) => d.toISOString().slice(0, 10);
  // lado do Rito: leads da campanha no período e quantos viraram cliente (e com processo)
  const doRito = await linhas(`SELECT l.campanha_id, max(l.campanha_nome) AS campanha_nome, count(*)::int AS leads,
      count(*) FILTER (WHERE l.situacao = 'virou_cliente' OR l.cliente_id IS NOT NULL)::int AS clientes,
      count(*) FILTER (WHERE l.cliente_id IS NOT NULL AND EXISTS (SELECT 1 FROM processo_clientes pc WHERE pc.cliente_id = l.cliente_id))::int AS com_processo
    FROM leads l WHERE l.origem = 'meta_ads' AND l.criado_em >= $1 GROUP BY l.campanha_id`, [desde]);
  let daMeta = [], aviso = null;
  if (cfg?.token && cfg.conta_anuncios_id) {
    const chave = `${cfg.conta_id}:${dias}`;
    const c = cacheCampanhas.get(chave);
    if (c && c.ate > Date.now()) daMeta = c.dados;
    else {
      try {
        const conta = cfg.conta_anuncios_id.startsWith('act_') ? cfg.conta_anuncios_id : `act_${cfg.conta_anuncios_id}`;
        const r = await graph(cfg, `${conta}/insights`, {
          params: { level: 'campaign', fields: 'campaign_id,campaign_name,spend,impressions,clicks,actions', time_range: { since: dia(desde), until: dia(ate) }, limit: '200' }, fetchFn,
        });
        daMeta = (r.data || []).map((x) => ({
          campanha_id: String(x.campaign_id), campanha_nome: x.campaign_name, gasto: Number(x.spend) || 0,
          impressoes: Number(x.impressions) || 0, cliques: Number(x.clicks) || 0,
          leads_meta: Math.max(0, ...((x.actions || []).filter((a) => TIPOS_LEAD.includes(a.action_type)).map((a) => Number(a.value) || 0))),
        }));
        cacheCampanhas.set(chave, { ate: Date.now() + 10 * 60000, dados: daMeta });
      } catch (e) {
        aviso = e.message;
      }
    }
  } else aviso = 'Sem conta de anúncios configurada: aparecem só os leads que chegaram ao Rito.';
  const ids = new Set([...daMeta.map((x) => x.campanha_id), ...doRito.map((x) => x.campanha_id || 'sem')]);
  const linhasRes = [...ids].map((id) => {
    const mt = daMeta.find((x) => x.campanha_id === id);
    const rt = doRito.find((x) => (x.campanha_id || 'sem') === id);
    const gasto = mt?.gasto ?? null;
    const clientes = rt?.clientes ?? 0;
    const leads = rt?.leads ?? 0;
    return {
      campanha_id: id === 'sem' ? null : id, campanha_nome: mt?.campanha_nome || rt?.campanha_nome || (id === 'sem' ? 'Sem campanha identificada' : id),
      gasto, impressoes: mt?.impressoes ?? null, cliques: mt?.cliques ?? null, leads_meta: mt?.leads_meta ?? null,
      leads_rito: leads, clientes, com_processo: rt?.com_processo ?? 0,
      custo_por_lead: gasto != null && (mt?.leads_meta || leads) ? Math.round((gasto / (mt?.leads_meta || leads)) * 100) / 100 : null,
      custo_por_cliente: gasto != null && clientes ? Math.round((gasto / clientes) * 100) / 100 : null,
    };
  }).sort((a, b) => (b.gasto ?? -1) - (a.gasto ?? -1) || b.leads_rito - a.leads_rito);
  const soma = (k) => linhasRes.reduce((s, x) => s + (Number(x[k]) || 0), 0);
  return {
    periodo: { desde: dia(desde), ate: dia(ate), dias }, campanhas: linhasRes, aviso,
    total: { gasto: daMeta.length ? Math.round(soma('gasto') * 100) / 100 : null, leads_rito: soma('leads_rito'), clientes: soma('clientes'), com_processo: soma('com_processo') },
  };
}

// ---------- rotas (com login) ----------
const urlWebhook = (token) => {
  const base = String(process.env.RITO_URL_PUBLICA || '').replace(/\/+$/, '');
  return base && token ? `${base}/api/publico/webhook-meta/${token}` : null;
};

export async function rotasMeta(req, caminho, corpo, u, params, { fetchFn } = {}) {
  if (!caminho.startsWith('/api/meta')) return null;
  const m = req.method;

  if (caminho === '/api/meta' && m === 'GET') {
    exigirJuridico(u);
    const r = await linhaMeta();
    const dono = u.papel === 'dono';
    return [200, { ...apresentar(r), webhook_url: dono ? urlWebhook(r?.webhook_token) : null, verify_token: dono ? r?.verify_token ?? null : null,
      url_publica: !!process.env.RITO_URL_PUBLICA }];
  }

  if (caminho === '/api/meta' && m === 'PUT') {
    exigirDono(u);
    if (u.via_token) falha(403, 'Configure a Meta com login, não com token de API.');
    if (!podeGuardarSegredos()) falha(409, 'O servidor não tem RITO_CHAVE_SEGREDOS: sem ela o Rito não guarda token nem App Secret.');
    const antes = await linhaMeta();
    const k = CONTEXTO.meta(u.conta_id);
    const mud = {};
    if (typeof corpo?.token === 'string' && corpo.token.trim()) {
      if (corpo.token.length > 1000) falha(400, 'Token longo demais.');
      mud.token_cifrado = cifrar(corpo.token.trim(), k);
    }
    if (typeof corpo?.app_secret === 'string' && corpo.app_secret.trim()) {
      if (!/^[0-9a-f]{32}$/i.test(corpo.app_secret.trim())) falha(400, 'O App Secret da Meta tem 32 caracteres (0-9, a-f).');
      mud.app_secret_cifrado = cifrar(corpo.app_secret.trim(), k);
    }
    if (corpo?.pagina_id !== undefined) {
      const p = String(corpo.pagina_id || '').trim();
      if (p && !/^\d{5,25}$/.test(p)) falha(400, 'ID da página: só números.');
      mud.pagina_id = p || null;
    }
    if (corpo?.conta_anuncios_id !== undefined) {
      const a = String(corpo.conta_anuncios_id || '').trim().replace(/^act_/, '');
      if (a && !/^\d{5,25}$/.test(a)) falha(400, 'Conta de anúncios: o número depois de "act_".');
      mud.conta_anuncios_id = a ? `act_${a}` : null;
    }
    for (const b of ['instagram_ligado', 'leads_ligado', 'lead_whatsapp']) if (typeof corpo?.[b] === 'boolean') mud[b] = corpo[b];
    if (!antes?.webhook_token) {
      mud.webhook_token = crypto.randomBytes(24).toString('hex');
      mud.verify_token = crypto.randomBytes(16).toString('hex');
    }
    const cols = Object.keys(mud);
    let r = antes;
    if (cols.length) {
      r = antes
        ? await linha(`UPDATE meta_integracao SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')}, atualizado_em = now() RETURNING *`, cols.map((c) => mud[c]))
        : await linha(`INSERT INTO meta_integracao (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, cols.map((c) => mud[c]));
      if (mud.webhook_token) {
        // tabela global (sem RLS): grava na mesma conexão da requisição
        await query(`INSERT INTO meta_webhook_rotas (token_hash, conta_id) VALUES ($1, $2)
          ON CONFLICT (conta_id) DO UPDATE SET token_hash = EXCLUDED.token_hash`, [hashDoToken(mud.webhook_token), u.conta_id]);
      }
      tokensPagina.delete(u.conta_id);
      cacheCampanhas.clear();
    }
    const { registrarAuditoria } = await import('./auditoria.js');
    await registrarAuditoria({ usuario: u, acao: 'meta.configurar', entidade: 'meta_integracao', entidadeId: u.conta_id,
      depois: { campos: cols.map((c) => c.replace(/_cifrado$/, '')) }, req });
    return [200, { ...apresentar(r), webhook_url: urlWebhook(r?.webhook_token), verify_token: r?.verify_token ?? null }];
  }

  // confere token, página, Instagram ligado e conta de anúncios; grava nomes encontrados
  if (caminho === '/api/meta/testar' && m === 'POST') {
    exigirDono(u);
    const cfg = await lerMeta();
    if (!cfg?.token) falha(409, 'Salve antes o token da Meta.');
    const res = { token: null, pagina: null, instagram: null, anuncios: null, erros: [] };
    try { res.token = (await graph(cfg, 'me', { params: { fields: 'id,name' }, fetchFn })).name || 'ok'; } catch (e) { res.erros.push(e.message); }
    if (cfg.pagina_id) {
      try {
        const p = await graph(cfg, cfg.pagina_id, { params: { fields: 'name,instagram_business_account{id,username}' }, fetchFn });
        res.pagina = p.name;
        res.instagram = p.instagram_business_account ? { id: p.instagram_business_account.id, usuario: p.instagram_business_account.username } : null;
        await query('UPDATE meta_integracao SET pagina_nome = $1, instagram_id = $2, instagram_usuario = $3', [p.name || null, res.instagram?.id || null, res.instagram?.usuario || null]);
        if (!res.instagram) res.erros.push('Nenhuma conta profissional do Instagram ligada a esta página (ligue no Instagram: Configurações > Conta > Página do Facebook).');
      } catch (e) { res.erros.push(e.message); }
    } else res.erros.push('Informe o ID da página do Facebook.');
    if (cfg.conta_anuncios_id) {
      try { res.anuncios = (await graph(cfg, cfg.conta_anuncios_id, { params: { fields: 'name,currency' }, fetchFn })).name; } catch (e) { res.erros.push(e.message); }
    }
    return [200, res];
  }

  // assina a página no app: leadgen (Lead Ads) e messages (Direct do Instagram)
  if (caminho === '/api/meta/assinar' && m === 'POST') {
    exigirDono(u);
    const cfg = await lerMeta();
    if (!cfg?.token || !cfg.pagina_id) falha(409, 'Salve antes o token e o ID da página.');
    try {
      const tokenPg = await tokenDaPagina(cfg, fetchFn);
      await graph(cfg, `${cfg.pagina_id}/subscribed_apps`, { metodo: 'POST', params: { subscribed_fields: 'leadgen,messages' }, token: tokenPg, fetchFn });
    } catch (e) { falha(e.status || 502, e.message); }
    return [200, { ok: true, aviso: 'Página assinada (leadgen e messages). No painel do app da Meta, em Webhooks, cadastre a URL e o verify token para os objetos Page e Instagram.' }];
  }

  if (caminho === '/api/meta/leads/buscar' && m === 'POST') {
    exigirDono(u);
    const cfg = await lerMeta();
    if (!cfg?.token || !cfg.pagina_id) falha(409, 'Salve antes o token e o ID da página (Configurações > Meta).');
    try { return [200, await buscarLeads(cfg, { fetchFn })]; } catch (e) { falha(e.status || 502, e.message); }
  }

  if (caminho === '/api/meta/campanhas' && m === 'GET') {
    exigirDono(u);
    const dias = [7, 30, 90, 180, 365].includes(Number(params?.get('dias'))) ? Number(params.get('dias')) : 30;
    return [200, await campanhas(await lerMeta(), dias, { fetchFn })];
  }
  return null;
}
