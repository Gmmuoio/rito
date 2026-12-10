// Módulo de Conexões multi-provedor do WhatsApp do escritório.
// Suporta configuração por escritório (isolamento via RLS em wa_conexoes) para:
//   - Simulador local (testes sem envio externo)
//   - QR Code (WhatsApp Web / Baileys — não oficial)
//   - API oficial da Meta (Cloud API)
//   - Gateways de mercado: Evolution API, WAHA, Z-API e UAZAPI
// Todos os campos secretos são cifrados com AES-256-GCM (RITO_CHAVE_SEGREDOS) e nunca voltam em texto claro.
import crypto from 'node:crypto';
import { linha, query } from './db.js';
import { falha, opcao } from './http.js';
import { exigirDono } from './auth.js';
import * as wa from './whatsapp.js';
import { cifrar, podeGuardarSegredos, CONTEXTO } from './segredos.js';
import { registrarAuditoria } from './auditoria.js';
import { hashDoToken } from './webhook-whatsapp.js';
import { GATEWAYS, PROVEDORES_COM_SEGREDO, camposDecifrados, configurarWebhook } from './wa-provedores.js';

// gateways (Evolution, WAHA, Z-API, UAZAPI) também pareiam por QR, gerado no servidor do gateway e mostrado aqui
const USA_QR_GATEWAY = true;

export const PROVEDORES_CONEXAO = {
  simulador: {
    id: 'simulador',
    label: 'Simulador local',
    hint: 'Nada sai para o WhatsApp de verdade. Ideal para testar o fluxo de atendimento e o assistente sem risco.',
    official: true,
    banRisk: false,
    usesQr: true,
    fields: [],
  },
  baileys: {
    id: 'baileys',
    label: 'QR Code (WhatsApp Web)',
    hint: 'Lê o QR com o celular do escritório, como no WhatsApp Web. Grátis, mas não é cliente oficial.',
    official: false,
    banRisk: true,
    usesQr: true,
    fields: [],
  },
  meta: {
    id: 'meta',
    label: 'API oficial da Meta',
    hint: 'Número verificado na Cloud API da Meta. Recomendado para produção, volume alto e conformidade com os termos.',
    official: true,
    banRisk: false,
    usesQr: false,
    fields: [
      { key: 'phoneNumberId', label: 'Phone Number ID', secret: false, required: true, placeholder: 'Ex.: 104298765432100' },
      { key: 'token', label: 'Token de acesso permanente', secret: true, required: true, placeholder: 'EAAG...' },
      // os dois protegem o webhook: sem eles, quem soubesse a URL injetaria mensagem falsa
      { key: 'verifyToken', label: 'Verify token do webhook', secret: false, required: true, placeholder: 'O mesmo que você puser no painel da Meta' },
      { key: 'appSecret', label: 'App Secret (assinatura do webhook)', secret: true, required: true, placeholder: 'Painel do app → Configurações → Básico' },
    ],
  },
  evolution: {
    id: 'evolution',
    label: 'Evolution API',
    hint: 'Servidor Evolution API operado pelo escritório.',
    official: false,
    banRisk: true,
    usesQr: USA_QR_GATEWAY,
    fields: [
      { key: 'url', label: 'URL da Evolution', secret: false, required: true, isUrl: true, placeholder: 'https://evolution.seuescritorio.com.br' },
      { key: 'instancia', label: 'Instância', secret: false, required: true, placeholder: 'escritorio-principal' },
      { key: 'apiKey', label: 'API Key', secret: true, required: true, placeholder: 'Chave da instância' },
    ],
  },
  waha: {
    id: 'waha',
    label: 'WAHA',
    hint: 'Servidor WAHA (WhatsApp HTTP API) conectado ao escritório.',
    official: false,
    banRisk: true,
    usesQr: USA_QR_GATEWAY,
    fields: [
      { key: 'url', label: 'URL do WAHA', secret: false, required: true, isUrl: true, placeholder: 'https://waha.seuescritorio.com.br' },
      { key: 'session', label: 'Sessão (padrão: default)', secret: false, required: false, placeholder: 'default' },
      { key: 'apiKey', label: 'X-Api-Key (opcional)', secret: true, required: false, placeholder: 'Chave opcional' },
      // com ela, o webhook só aceita o que o WAHA assinou (X-Webhook-Hmac); sem ela, só o token da URL protege
      { key: 'hmacKey', label: 'Chave HMAC do webhook (recomendado)', secret: true, required: false, placeholder: 'A mesma de webhooks → hmac.key no WAHA' },
    ],
  },
  zapi: {
    id: 'zapi',
    label: 'Z-API',
    hint: 'Instância contratada na Z-API.',
    official: false,
    banRisk: true,
    usesQr: USA_QR_GATEWAY,
    fields: [
      { key: 'instancia', label: 'ID da instância', secret: false, required: true, placeholder: 'Ex.: 3C9A...' },
      { key: 'token', label: 'Token da instância', secret: true, required: true, placeholder: 'Token Z-API' },
      { key: 'clientToken', label: 'Client-Token (opcional)', secret: true, required: false, placeholder: 'Opcional' },
    ],
  },
  uazapi: {
    id: 'uazapi',
    label: 'UAZAPI',
    hint: 'Instância contratada na UAZAPI.',
    official: false,
    banRisk: true,
    usesQr: USA_QR_GATEWAY,
    fields: [
      { key: 'url', label: 'URL da UAZAPI', secret: false, required: true, isUrl: true, placeholder: 'https://sua-instancia.uazapi.com' },
      { key: 'token', label: 'Token', secret: true, required: true, placeholder: 'Token UAZAPI' },
    ],
  },
};

export function validarUrlGateway(valor, label) {
  let u;
  try {
    u = new URL(valor);
  } catch {
    falha(400, `${label}: informe uma URL válida (ex.: https://gateway.seuescritorio.com.br).`);
  }
  const emProducao = process.env.NODE_ENV === 'production';
  if (u.protocol !== 'https:' && (emProducao || u.protocol !== 'http:')) {
    falha(400, `${label}: use endereço https://.`);
  }
  // só o endereço base do gateway: usuário/senha, ?consulta e #fragmento deixavam o escritório montar caminho e
  // parâmetros arbitrários num serviço interno (com o gateway local liberado)
  if (u.username || u.password || u.search || u.hash) falha(400, `${label}: informe só o endereço base, sem usuário, "?" ou "#".`);
  return u.toString().replace(/\/+$/, '');
}

// a rota pública do webhook acha o escritório pelo hash do token (tabela sem RLS, uma linha por escritório)
async function registrarRotaWebhook(contaId, token) {
  await query(`INSERT INTO wa_webhook_rotas (token_hash, conta_id) VALUES ($1, $2)
    ON CONFLICT (conta_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, criado_em = now()`, [hashDoToken(token), contaId]);
}

async function garantirConfigConexao(contaId) {
  let row = await linha('SELECT * FROM wa_conexoes');
  if (!row) {
    // provedor_ativo vazio = o padrão do servidor (WHATSAPP_PROVEDOR) até o responsável escolher
    const token = crypto.randomBytes(24).toString('hex');
    row = await linha(
      `INSERT INTO wa_conexoes (provedor, webhook_token, config_provedores)
       VALUES ($1, $2, '{}'::jsonb) RETURNING *`,
      [wa.provedor(), token],
    );
    await registrarRotaWebhook(contaId, token);
  } else if (!row.webhook_token) {
    const token = crypto.randomBytes(24).toString('hex');
    row = await linha('UPDATE wa_conexoes SET webhook_token = $1, atualizado_em = now() RETURNING *', [token]);
    await registrarRotaWebhook(contaId, token);
  }
  return row;
}

function montarCatalogoProvedores(configSalva = {}) {
  const out = {};
  for (const [id, def] of Object.entries(PROVEDORES_CONEXAO)) {
    const salvo = configSalva?.[id] || {};
    out[id] = {
      id: def.id,
      label: def.label,
      hint: def.hint,
      official: def.official,
      banRisk: def.banRisk,
      usesQr: def.usesQr,
      configured: id === 'simulador' || id === 'baileys'
        ? true
        : def.fields.filter((f) => f.required).every((f) => Boolean(salvo[f.key] || salvo[`${f.key}_cifrado`])),
      fields: def.fields.map((f) => ({
        key: f.key,
        label: f.label,
        secret: f.secret,
        required: f.required,
        placeholder: f.placeholder || '',
        value: f.secret ? '' : String(salvo[f.key] || ''),
        hasSecret: f.secret ? Boolean(salvo[`${f.key}_cifrado`]) : false,
        secretHint: f.secret && salvo[`${f.key}_fim`] ? `••••${salvo[`${f.key}_fim`]}` : '',
      })),
    };
  }
  return out;
}

// endereço que o provedor vai chamar: o configurado no servidor (RITO_URL_PUBLICA); sem ele, o da requisição, só se
// tiver forma de host (o cabeçalho vem de quem chama e não pode virar outra coisa na tela). Em produção, só o
// RITO_URL_PUBLICA: um Host/X-Forwarded-Host forjado faria o escritório cadastrar no gateway a URL de outra pessoa.
const SEM_URL_PUBLICA = 'Defina RITO_URL_PUBLICA (https://...) no servidor: em produção o endereço do webhook não vem do cabeçalho da requisição.';
export function origemPublica(req) {
  if (process.env.RITO_URL_PUBLICA) return process.env.RITO_URL_PUBLICA.replace(/\/+$/, '');
  if (process.env.NODE_ENV === 'production') return '';
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? 'https' : 'http';
  return /^[a-z0-9.-]+(:\d{1,5})?$/i.test(host) ? `${proto}://${host}` : '';
}

export async function rotasConexoes(req, caminho, corpo, u) {
  if (!caminho.startsWith('/api/conexoes/')) return null;
  const m = req.method;

  if (caminho === '/api/conexoes/whatsapp' && m === 'GET') {
    exigirDono(u);
    const row = await garantirConfigConexao(u.conta_id);
    const status = await wa.status(u.conta_id);
    // sem escolha do escritório, vale o do servidor. "painel" (integração antiga) não está no catálogo: a tela mostra o
    // aviso e nenhum cartão como ativo
    const doServidor = ({ qr: 'baileys', simulador: 'simulador' })[wa.provedor()] ?? null;
    const provedorAtivo = row.provedor_ativo || doServidor;
    return [200, {
      conexao: status,
      provedor_ativo: provedorAtivo,
      ...(provedorAtivo ? {} : { aviso_servidor: 'O número está ligado pelo painel do escritório (integração, WHATSAPP_PROVEDOR=painel). Escolha um provedor abaixo para o Rito enviar direto.' }),
      provedores: montarCatalogoProvedores(row.config_provedores || {}),
      webhook: {
        url: `${origemPublica(req)}/api/publico/webhook-whatsapp/${row.webhook_token}`,
        token_fim: row.webhook_token ? row.webhook_token.slice(-6) : '',
        ...(origemPublica(req) ? {} : { erro: SEM_URL_PUBLICA }),
      },
      pode_guardar_segredos: podeGuardarSegredos(),
    }];
  }

  if (caminho === '/api/conexoes/whatsapp/provedor' && m === 'PUT') {
    exigirDono(u);
    const provId = opcao(corpo.provedor, Object.keys(PROVEDORES_CONEXAO), { campo: 'provedor', obrigatorio: true });
    const def = PROVEDORES_CONEXAO[provId];
    const row = await garantirConfigConexao(u.conta_id);
    const atual = { ...(row.config_provedores || {}) };
    const anterior = { ...(atual[provId] || {}) };
    const campos = corpo.campos && typeof corpo.campos === 'object' ? corpo.campos : {};
    const novo = { ...anterior };

    // antes de cifrar qualquer campo: sem a chave mestra, a mensagem certa (e não o 503 genérico de cifrar())
    if (def.fields.some((f) => f.secret) && !podeGuardarSegredos()) {
      falha(409, 'Defina RITO_CHAVE_SEGREDOS no servidor antes de guardar credenciais de provedor.');
    }
    for (const f of def.fields) {
      const val = campos[f.key] !== undefined ? String(campos[f.key] || '').trim() : undefined;
      if (f.secret) {
        if (val) {
          if (val.length > 500) falha(400, `${f.label} é longo demais.`);
          novo[`${f.key}_cifrado`] = cifrar(val, CONTEXTO.waProvedor(u.conta_id, provId));
          novo[`${f.key}_fim`] = val.slice(-4);
          delete novo[f.key];
        }
        if (f.required && !novo[`${f.key}_cifrado`]) {
          falha(400, `Preencha o campo obrigatório: ${f.label}.`);
        }
      } else {
        if (val !== undefined) {
          if (val.length > 500) falha(400, `${f.label} é longo demais.`);
          novo[f.key] = val && f.isUrl ? validarUrlGateway(val, f.label) : val;
        }
        if (f.required && !novo[f.key]) {
          falha(400, `Preencha o campo obrigatório: ${f.label}.`);
        }
      }
    }

    // credencial/instância mudou: o gateway novo ainda não tem o segredo do webhook; volta a aceitar sem ele até o
    // primeiro que chegar com ele (botão "configurar webhook" cadastra de novo)
    if (Object.keys(campos).length && novo.webhookSegredo_ok) novo.webhookSegredo_ok = false;
    atual[provId] = novo;
    await query(
      `UPDATE wa_conexoes SET provedor_ativo = $1, config_provedores = $2::jsonb, atualizado_em = now()`,
      [provId, JSON.stringify(atual)],
    );
    // conexão anterior (QR aberto, situação do gateway em memória) não vale para o novo provedor
    await wa.trocouProvedor(u.conta_id, provId);
    await registrarAuditoria({
      usuario: u,
      acao: 'conexao.whatsapp_provedor',
      entidade: 'wa_conexao',
      depois: { provedor_ativo: provId },
      req,
    });
    return [200, {
      ok: true,
      provedor_ativo: provId,
      provedores: montarCatalogoProvedores(atual),
    }];
  }

  if (caminho === '/api/conexoes/whatsapp/webhook/rotacionar' && m === 'POST') {
    exigirDono(u);
    if (!origemPublica(req)) falha(503, SEM_URL_PUBLICA);
    await garantirConfigConexao(u.conta_id);
    const token = crypto.randomBytes(24).toString('hex');
    await query('UPDATE wa_conexoes SET webhook_token = $1, atualizado_em = now()', [token]);
    await registrarRotaWebhook(u.conta_id, token);
    await registrarAuditoria({
      usuario: u,
      acao: 'conexao.whatsapp_webhook_rotacionar',
      entidade: 'wa_conexao',
      depois: { token_fim: token.slice(-6) },
      req,
    });
    return [200, {
      webhook: {
        url: `${origemPublica(req)}/api/publico/webhook-whatsapp/${token}`,
        token_fim: token.slice(-6),
      },
    }];
  }

  // cadastra a URL do webhook do Rito no gateway (Evolution, Z-API, UAZAPI); Meta e WAHA: passo a passo na resposta
  if (caminho === '/api/conexoes/whatsapp/webhook/configurar' && m === 'POST') {
    exigirDono(u);
    const row = await garantirConfigConexao(u.conta_id);
    const prov = row.provedor_ativo;
    if (!GATEWAYS.includes(prov)) falha(409, 'Escolha e salve um provedor por webhook (Meta, Evolution, WAHA, Z-API ou UAZAPI) primeiro.');
    const origem = origemPublica(req);
    if (!origem) falha(503, SEM_URL_PUBLICA);
    if (!/^https:\/\//.test(origem) && process.env.NODE_ENV === 'production') falha(409, 'Defina RITO_URL_PUBLICA com https:// no servidor.');
    const url = `${origem}/api/publico/webhook-whatsapp/${row.webhook_token}`;
    const contexto = CONTEXTO.waProvedor(u.conta_id, prov);
    const campos = camposDecifrados(row.config_provedores?.[prov], contexto);
    // segredo do webhook: reaproveita o que já existe (cadastrar de novo não reabre a janela sem segredo)
    const segredo = PROVEDORES_COM_SEGREDO.includes(prov) && podeGuardarSegredos() ? campos.webhookSegredo || crypto.randomBytes(24).toString('hex') : null;
    try {
      await configurarWebhook(prov, campos, url, { segredo });
    } catch (e) {
      falha(e.status && e.status < 500 ? e.status : 502, e.message);
    }
    // grava só depois que o gateway aceitou: antes, um segredo que o gateway não conhece recusaria as mensagens
    if (segredo && segredo !== campos.webhookSegredo) {
      await query(`UPDATE wa_conexoes SET config_provedores = jsonb_set(config_provedores, ARRAY[$1::text], COALESCE(config_provedores->$1::text, '{}'::jsonb) || $2::jsonb),
        atualizado_em = now()`, [prov, JSON.stringify({ webhookSegredo_cifrado: cifrar(segredo, contexto), webhookSegredo_ok: false })]);
    }
    await registrarAuditoria({ usuario: u, acao: 'conexao.whatsapp_webhook_configurar', entidade: 'wa_conexao', depois: { provedor: prov }, req });
    return [200, { ok: true, provedor: prov }];
  }

  // mensagem de teste pelo provedor ativo (confere credencial, número e envio de ponta a ponta)
  if (caminho === '/api/conexoes/whatsapp/testar' && m === 'POST') {
    exigirDono(u);
    const jid = wa.jidDoTelefone(corpo.numero);
    if (!jid) falha(400, 'Número inválido: use DDD + número (ex.: 11987654321).');
    try {
      const r = await wa.enviarTexto(u.conta_id, jid, 'Teste do Rito: o WhatsApp do escritório está enviando mensagens.');
      return [200, { ok: true, simulado: !!r.simulado, na_fila: !!r.na_fila, wa_id: r.wa_id || null }];
    } catch (e) {
      falha(e.status && e.status < 500 ? e.status : 502, e.message);
    }
  }

  return null;
}
