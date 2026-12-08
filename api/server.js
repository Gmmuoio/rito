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
import { rotasHonorarios } from './src/rotas-honorarios.js';
import { rotasDocumentos } from './src/rotas-documentos.js';
import { rotasAuditoria, registrarAuditoria } from './src/auditoria.js';
import { rotasLgpd } from './src/rotas-lgpd.js';
import { rotasCasos } from './src/rotas-casos.js';
import { rotasCobranca } from './src/rotas-cobranca.js';
import { rotasApontamentos } from './src/rotas-apontamentos.js';
import { rotasFaturas } from './src/rotas-faturas.js';

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const ORIGENS = new Set(String(process.env.CORS_ORIGENS || '').split(',').map((s) => s.trim()).filter(Boolean));

// Painel visual de teste (hud/index.html): só fora de produção, e dá para desligar com HUD=0.
const HUD_LIGADO = process.env.NODE_ENV !== 'production' && process.env.HUD !== '0';
function enviarHud(res, arquivo = 'index.html') {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'" });
  fs.createReadStream(path.join(PASTA, 'hud', arquivo)).pipe(res);
}

const ROTAS_LOGADO = [rotasConta, rotasIntegracoes, rotasRadar, rotasIntimacoes, rotasSecretaria, rotasWhatsapp, rotasConsultas, rotasWebhooks, rotasHonorarios, rotasDocumentos, rotasAuditoria, rotasLgpd, rotasCasos, rotasCobranca, rotasApontamentos, rotasFaturas, rotasProcessos, rotasEscritorio, rotasAjustes];

const LIMITE_UPLOAD_JSON = 8 * 1024 * 1024;

function contentDispositionSeguro(nome) {
  const limpo = String(nome || 'arquivo').replace(/[\r\n"]/g, '').trim() || 'arquivo';
  const ascii = limpo.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '_') || 'arquivo';
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(limpo)}`;
}

function resumirParaAuditoria(caminho, metodo, dados) {
  if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(metodo)) return null;
  // Rotas que já gravam auditoria detalhada no próprio módulo
  if (caminho.startsWith('/api/honorarios') || caminho.startsWith('/api/documentos') || caminho.startsWith('/api/casos') || caminho.startsWith('/api/categorias-profissionais') || caminho.startsWith('/api/tabelas-honorarios') || caminho.startsWith('/api/apontamentos') || caminho.startsWith('/api/faturas') || caminho.endsWith('/faturamento') || caminho.startsWith('/api/faturamento/') || caminho.endsWith('/anonimizar')) return null;
  // Sem gravar dados pessoais (nome/CPF/e-mail) na auditoria imutável: apenas IDs e estados (LGPD).
  if (caminho === '/api/clientes' && metodo === 'POST') return { acao: 'cliente.criar', entidade: 'cliente', entidadeId: dados?.cliente?.id, depois: { cliente_id: dados?.cliente?.id, tipo_pessoa: dados?.cliente?.tipo_pessoa } };
  if (/^\/api\/clientes\/\d+$/.test(caminho) && metodo === 'PATCH') return { acao: 'cliente.editar', entidade: 'cliente', entidadeId: dados?.cliente?.id, depois: { cliente_id: dados?.cliente?.id, ativo: dados?.cliente?.ativo } };
  if (/^\/api\/leads\/\d+\/cliente$/.test(caminho) && metodo === 'POST') return { acao: 'lead.virar_cliente', entidade: 'cliente', entidadeId: dados?.cliente?.id, depois: { cliente_id: dados?.cliente?.id } };
  if (caminho === '/api/processos' && metodo === 'POST') return { acao: 'processo.criar', entidade: 'processo', entidadeId: dados?.processo?.id, depois: { processo_id: dados?.processo?.id, tribunal: dados?.processo?.tribunal } };
  if (/^\/api\/processos\/\d+$/.test(caminho) && metodo === 'PATCH') return { acao: 'processo.editar', entidade: 'processo', entidadeId: dados?.processo?.id, depois: { processo_id: dados?.processo?.id } };
  if (/^\/api\/processos\/\d+$/.test(caminho) && metodo === 'DELETE') return { acao: 'processo.arquivar', entidade: 'processo', entidadeId: caminho.split('/').pop(), depois: { arquivado: true } };
  if (/^\/api\/processos\/\d+\/compartilhar(\/\d+)?$/.test(caminho)) return { acao: metodo === 'DELETE' ? 'processo.descompartilhar' : 'processo.compartilhar', entidade: 'processo', entidadeId: caminho.split('/')[3] };
  if (caminho === '/api/prazos' && metodo === 'POST') return { acao: 'prazo.criar', entidade: 'prazo', entidadeId: dados?.prazo?.id, depois: { prazo_id: dados?.prazo?.id, vencimento: dados?.prazo?.vencimento } };
  if (/^\/api\/prazos\/\d+\/(cumprir|adiar|reabrir|perdido)$/.test(caminho) && metodo === 'POST') {
    const [, , , id, ac] = caminho.split('/');
    return { acao: `prazo.${ac}`, entidade: 'prazo', entidadeId: id, depois: { situacao: dados?.situacao || dados?.prazo?.situacao, vencimento: dados?.prazo?.vencimento } };
  }
  if (caminho === '/api/equipe' && metodo === 'POST') return { acao: 'equipe.criar', entidade: 'equipe', entidadeId: dados?.usuario?.id, depois: { usuario_id: dados?.usuario?.id, papel: dados?.usuario?.papel } };
  if (/^\/api\/equipe\/\d+$/.test(caminho) && metodo === 'PATCH') return { acao: 'equipe.alterar_permissao', entidade: 'equipe', entidadeId: dados?.usuario?.id, depois: { usuario_id: dados?.usuario?.id, papel: dados?.usuario?.papel, acesso_processos: dados?.usuario?.acesso_processos, ativo: dados?.usuario?.ativo } };
  if (/^\/api\/equipe\/\d+\/processos$/.test(caminho) && metodo === 'PUT') return { acao: 'equipe.alterar_processos', entidade: 'equipe', entidadeId: caminho.split('/')[3] };
  if (caminho === '/api/ajustes' && metodo === 'PUT') return { acao: 'ajustes.alterar', entidade: 'ajustes' };
  return null;
}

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
    const ehUploadDoc = caminho === '/api/documentos' && req.method === 'POST';
    const corpo = ehUploadDoc ? null : await lerJson(req);

    // painel do escritório chamando com a chave de integração (sem cookie)
    if (!ehUploadDoc) {
      const integracao = await rotasIntegracao(req, caminho, corpo);
      if (integracao) return enviar(res, integracao[0], integracao[1]);

      const usuarioAntesSair = caminho === '/api/auth/sair' && req.method === 'POST' ? await usuarioDaRequisicao(req) : null;
      const publica = (await rotasAuth(req, res, caminho, corpo)) || (await rotaContatoPublico(req, caminho, corpo));
      if (publica) {
        if (publica[0] >= 200 && publica[0] < 300) {
          if ((caminho === '/api/auth/entrar' || caminho === '/api/auth/cadastro') && publica[1]?.conta?.id) {
            await comConta(publica[1].conta.id, () => registrarAuditoria({
              usuario: publica[1].usuario,
              acao: caminho === '/api/auth/cadastro' ? 'auth.cadastro' : 'auth.entrar',
              entidade: 'sessao',
              entidadeId: publica[1].usuario?.id,
              req,
            })).catch(() => {});
          } else if (usuarioAntesSair) {
            await comConta(usuarioAntesSair.conta_id, () => registrarAuditoria({
              usuario: usuarioAntesSair,
              acao: 'auth.sair',
              entidade: 'sessao',
              entidadeId: usuarioAntesSair.id,
              req,
            })).catch(() => {});
          }
        }
        return enviar(res, publica[0], publica[1]);
      }
    }

    const u = await usuarioDaRequisicao(req);
    if (!u) return enviar(res, 401, { erro: 'Entre na sua conta para continuar.' });
    // token de API só de leitura: só GET; nenhum token troca senha
    if (u.via_token && ((u.escopo === 'leitura' && req.method !== 'GET') || caminho === '/api/eu/senha')) {
      return enviar(res, 403, { erro: u.escopo === 'leitura' ? 'Este token é só de leitura.' : 'Troque a senha com login.' });
    }
    const corpoFinal = ehUploadDoc ? await lerJson(req, LIMITE_UPLOAD_JSON) : corpo;
    const resposta = await comConta(u.conta_id, async () => {
      for (const rotas of ROTAS_LOGADO) {
        const r = await rotas(req, caminho, corpoFinal, u, url.searchParams);
        if (r) {
          if (r[0] >= 200 && r[0] < 300) {
            const ev = resumirParaAuditoria(caminho, req.method, r[1]);
            if (ev) await registrarAuditoria({ usuario: u, ...ev, req });
          }
          return r;
        }
      }
      return null;
    }, { usuarioId: u.id, veTodos: veTodosProcessos(u) }); // a RLS esconde os processos que a pessoa não pode ver
    if (!resposta) return enviar(res, 404, { erro: 'Rota não encontrada.' });
    if (resposta[1] && Buffer.isBuffer(resposta[1].__binario)) {
      const { __binario, contentType, filename } = resposta[1];
      res.writeHead(resposta[0], {
        'Content-Type': contentType || 'application/octet-stream',
        'Content-Disposition': contentDispositionSeguro(filename),
        'Content-Length': __binario.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(__binario);
      return;
    }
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
