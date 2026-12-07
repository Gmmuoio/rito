// Rito: API do painel do escritório. Node.js 22+, sem framework, PostgreSQL com Row Level Security.
// Rotas em README.md. Configuração no .env (veja .env.example).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { abrirBanco, comConta } from './src/db.js';
import { migrar } from './src/migrar.js';
import { enviar, lerJson, ErroHttp } from './src/http.js';
import { rotasAuth, rotasConta, usuarioDaRequisicao, veTodosProcessos } from './src/auth.js';
import { rotasProcessos } from './src/rotas-processos.js';
import { rotasEscritorio, rotaContatoPublico } from './src/rotas-escritorio.js';
import { rotasRadar } from './src/radar.js';
import { rotasAjustes } from './src/ajustes.js';
import { iniciarMonitor } from './src/monitor.js';
import { rotasIntimacoes } from './src/rotas-intimacoes.js';
import { iniciarRotinaDjen } from './src/intimacoes.js';
import { rotasWhatsapp } from './src/rotas-whatsapp.js';
import { iniciarWhatsapp } from './src/whatsapp.js';
import { receber } from './src/atendimento.js';
import { rotasSecretaria, iniciarSecretaria } from './src/secretaria.js';
import { rotasIntegracao, rotasIntegracoes } from './src/integracao.js';
import { rotasConsultas } from './src/rotas-consultas.js';
import { rotasWebhooks, iniciarWebhooks } from './src/webhooks.js';

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const ORIGENS = new Set(String(process.env.CORS_ORIGENS || '').split(',').map((s) => s.trim()).filter(Boolean));

// Painel visual de teste (hud/index.html): só fora de produção, e dá para desligar com HUD=0.
const HUD_LIGADO = process.env.NODE_ENV !== 'production' && process.env.HUD !== '0';
function enviarHud(res, arquivo = 'index.html') {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'" });
  fs.createReadStream(path.join(PASTA, 'hud', arquivo)).pipe(res);
}

const ROTAS_LOGADO = [rotasConta, rotasIntegracoes, rotasRadar, rotasIntimacoes, rotasSecretaria, rotasWhatsapp, rotasConsultas, rotasWebhooks, rotasProcessos, rotasEscritorio, rotasAjustes];

function cors(req, res) {
  const origem = req.headers.origin;
  if (origem && ORIGENS.has(origem)) {
    res.setHeader('Access-Control-Allow-Origin', origem);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' });
      res.end();
      return true;
    }
  }
  return false;
}

export async function tratar(req, res) {
  const url = new URL(req.url, 'http://local');
  const caminho = url.pathname.replace(/\/+$/, '') || '/';
  try {
    if (cors(req, res)) return;
    if (HUD_LIGADO && req.method === 'GET' && (caminho === '/' || caminho === '/hud')) return enviarHud(res);
    if (HUD_LIGADO && req.method === 'GET' && caminho === '/whatsapp') return enviarHud(res, 'whatsapp.html');
    if (!caminho.startsWith('/api/')) return enviar(res, 404, { erro: 'Rota não encontrada.' });
    if (caminho === '/api/saude' && req.method === 'GET') return enviar(res, 200, { ok: true, servico: 'rito-api' });
    // proteção contra envio de formulário de outro site (CSRF): escrita só com JSON
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !String(req.headers['content-type'] || '').startsWith('application/json')) {
      return enviar(res, 415, { erro: 'Envie os dados como JSON (Content-Type: application/json).' });
    }
    const corpo = await lerJson(req);

    // painel do escritório chamando com a chave de integração (sem cookie)
    const integracao = await rotasIntegracao(req, caminho, corpo);
    if (integracao) return enviar(res, integracao[0], integracao[1]);

    const publica = (await rotasAuth(req, res, caminho, corpo)) || (await rotaContatoPublico(req, caminho, corpo));
    if (publica) return enviar(res, publica[0], publica[1]);

    const u = await usuarioDaRequisicao(req);
    if (!u) return enviar(res, 401, { erro: 'Entre na sua conta para continuar.' });
    // token de API só de leitura: só GET; nenhum token troca senha
    if (u.via_token && ((u.escopo === 'leitura' && req.method !== 'GET') || caminho === '/api/eu/senha')) {
      return enviar(res, 403, { erro: u.escopo === 'leitura' ? 'Este token é só de leitura.' : 'Troque a senha com login.' });
    }
    const resposta = await comConta(u.conta_id, async () => {
      for (const rotas of ROTAS_LOGADO) {
        const r = await rotas(req, caminho, corpo, u, url.searchParams);
        if (r) return r;
      }
      return null;
    }, { usuarioId: u.id, veTodos: veTodosProcessos(u) }); // a RLS esconde os processos que a pessoa não pode ver
    if (!resposta) return enviar(res, 404, { erro: 'Rota não encontrada.' });
    return enviar(res, resposta[0], resposta[1]);
  } catch (e) {
    if (e instanceof ErroHttp) return enviar(res, e.status, { erro: e.message, ...e.extra });
    if (e.code === '23503') return enviar(res, 400, { erro: 'Referência inválida (cliente, processo ou usuário não existe neste escritório).' });
    if (e.status === 503 || e.status === 409) return enviar(res, e.status, { erro: e.message });
    if (e.code === '23505') return enviar(res, 409, { erro: 'Registro repetido.' });
    if (e.message?.startsWith('Data de início inválida') || e.message?.startsWith('Quantidade de dias')) return enviar(res, 400, { erro: e.message });
    console.error(`${req.method} ${caminho}:`, e);
    if (!res.headersSent) enviar(res, e.status || 500, { erro: e.status === 503 ? e.message : 'Erro interno. Tente de novo.' });
  }
}

export function criarServidor() {
  return http.createServer((req, res) => { tratar(req, res); });
}

// rodando direto (node server.js): migra, sobe e liga o monitoramento
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  abrirBanco();
  const aplicadas = await migrar(path.join(PASTA, 'migracoes'));
  if (aplicadas.length) console.log('Migrações aplicadas:', aplicadas.join(', '));
  const porta = Number(process.env.PORT) || 3000;
  criarServidor().listen(porta, process.env.HOST || '127.0.0.1', () => console.log(`Rito API em http://${process.env.HOST || '127.0.0.1'}:${porta}`));
  if (!process.env.DATAJUD_API_KEY) console.warn('Aviso: sem DATAJUD_API_KEY no .env, o monitoramento de processos não consulta o DataJud.');
  iniciarMonitor();
  iniciarRotinaDjen();
  iniciarWhatsapp(receber).catch((e) => console.error('WhatsApp:', e.message));
  iniciarSecretaria();
  iniciarWebhooks();
}
