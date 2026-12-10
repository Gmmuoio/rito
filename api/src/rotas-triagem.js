// Tela do assistente de atendimento (src/triagem.js): configuração (só o dono muda), funil dos novos contatos e
// conversa de teste, que usa o mesmo motor e a mesma IA, mas não grava nada nem envia mensagem.
// Cargos (src/cargos.js): /api/whatsapp/assistente é do módulo WhatsApp; mover lead no funil é de Clientes e contatos.
import { linha, linhas, query } from './db.js';
import { falha } from './http.js';
import { exigirDono } from './auth.js';
import { lerConfigTriagem, validarConfig, mesclarConfig, passo, horariosParaArea, temperatura, iaDoAssistente, CONFIG_PADRAO } from './triagem.js';
import { lerIa, PROVEDORES } from './ia.js';

const FUNIL = ['novo', 'triagem', 'qualificado', 'reuniao', 'equipe', 'cliente', 'perdido'];
const nomeEscritorio = async () => (await linha('SELECT nome FROM contas WHERE id = conta_atual()'))?.nome || 'escritório';

export async function rotasTriagem(req, caminho, corpo, u) {
  const m = req.method;
  let r;

  if (caminho === '/api/whatsapp/assistente' && m === 'GET') {
    const config = await lerConfigTriagem();
    const ia = await lerIa();
    const contagem = Object.fromEntries(FUNIL.map((f) => [f, 0]));
    for (const x of await linhas(`SELECT funil, count(*)::int AS n FROM leads WHERE criado_em > now() - interval '90 days' GROUP BY funil`)) contagem[x.funil] = x.n;
    // temperatura de quem ainda está no funil (não virou cliente nem se perdeu)
    const temperaturas = { quente: 0, morno: 0, frio: 0 };
    for (const x of await linhas(`SELECT temperatura, count(*)::int AS n FROM leads WHERE temperatura IS NOT NULL AND funil NOT IN ('cliente', 'perdido')
      AND criado_em > now() - interval '90 days' GROUP BY temperatura`)) temperaturas[x.temperatura] = x.n;
    const metricas = await linha(`SELECT
        count(*) FILTER (WHERE criado_em > now() - interval '30 days')::int AS conversas_30d,
        count(*) FILTER (WHERE compromisso_id IS NOT NULL AND criado_em > now() - interval '30 days')::int AS reunioes_30d,
        count(*) FILTER (WHERE urgente AND criado_em > now() - interval '30 days')::int AS urgentes_30d
      FROM triagens`);
    return [200, {
      config, podeEditar: u.papel === 'dono',
      ia: { provedor: ia.provedor, nome: PROVEDORES[ia.provedor]?.nome || ia.provedor, nuvem: !!PROVEDORES[ia.provedor]?.nuvem, aceite_nuvem: !!ia.aceite_nuvem },
      equipe: await linhas(`SELECT id, nome FROM usuarios WHERE ativo AND papel IN ('dono', 'advogado') ORDER BY nome`),
      contagem, metricas, temperaturas,
      leads: await linhas(`SELECT l.id, l.nome, l.telefone, l.origem, l.funil, l.area, l.urgente, l.resumo, l.criado_em, l.ultima_entrada_em,
          l.temperatura, l.temperatura_motivos, l.documentos_recebidos, l.wa_contato_id AS conversa_id,
          r.nome AS responsavel_nome, c.inicio AS reuniao_em, c.id AS compromisso_id
        FROM leads l LEFT JOIN usuarios r ON r.id = l.responsavel_id
        LEFT JOIN LATERAL (SELECT id, inicio FROM compromissos WHERE lead_id = l.id AND situacao <> 'cancelado' ORDER BY inicio DESC LIMIT 1) c ON true
        WHERE l.criado_em > now() - interval '90 days'
        ORDER BY l.urgente DESC, CASE l.temperatura WHEN 'quente' THEN 0 WHEN 'morno' THEN 1 WHEN 'frio' THEN 2 ELSE 3 END, l.ultima_entrada_em DESC LIMIT 300`),
    }];
  }

  if (caminho === '/api/whatsapp/assistente' && m === 'PUT') {
    exigirDono(u);
    const novo = validarConfig(corpo, await lerConfigTriagem());
    const ids = new Set((await linhas(`SELECT id FROM usuarios WHERE ativo AND papel IN ('dono', 'advogado')`)).map((x) => x.id));
    for (const a of novo.areas) if (a.responsavel_id && !ids.has(a.responsavel_id)) falha(400, `O responsável de "${a.nome}" não é advogado ativo da equipe.`);
    await query(`INSERT INTO triagem_config (dados) VALUES ($1) ON CONFLICT (conta_id) DO UPDATE SET dados = EXCLUDED.dados, atualizado_em = now()`, [JSON.stringify(novo)]);
    return [200, { config: novo }];
  }

  // conversas do assistente: as que ele está conduzindo agora e as que ele já passou para a equipe (30 dias)
  if (caminho === '/api/whatsapp/assistente/conversas' && m === 'GET') {
    const conversas = await linhas(`SELECT DISTINCT ON (c.id) c.id, c.nome, c.numero, c.com_assistente, c.nao_lidas, c.ia_pausada, c.responsavel_id, resp.nome AS responsavel_nome,
        c.numero_id, num.nome AS numero_nome, t.etapa, t.area, t.urgente, t.motivo_equipe, t.atualizado_em, t.estado->>'nome' AS nome_informado,
        l.id AS lead_id, l.temperatura, l.funil, ult.texto AS ultima_mensagem, ult.direcao AS ultima_direcao, ult.criado_em AS ultima_em
      FROM triagens t JOIN wa_conversas c ON c.id = t.conversa_id
      LEFT JOIN leads l ON l.id = c.lead_id
      LEFT JOIN usuarios resp ON resp.id = c.responsavel_id
      LEFT JOIN wa_numeros num ON num.id = c.numero_id
      LEFT JOIN LATERAL (SELECT w.texto, w.direcao, w.criado_em FROM wa_mensagens w WHERE w.conversa_id = c.id ORDER BY w.id DESC LIMIT 1) ult ON true
      WHERE t.atualizado_em > now() - interval '30 days'
      ORDER BY c.id, t.id DESC`);
    conversas.sort((a, b) => Number(b.com_assistente) - Number(a.com_assistente) || new Date(b.ultima_em || b.atualizado_em) - new Date(a.ultima_em || a.atualizado_em));
    const config = await lerConfigTriagem();
    for (const c of conversas) c.area_nome = config.areas.find((a) => a.id === c.area)?.nome || null;
    return [200, { conversas: conversas.slice(0, 200) }];
  }

  if (caminho === '/api/whatsapp/assistente/padrao' && m === 'GET') return [200, { config: CONFIG_PADRAO }];

  // conversa de teste: o mesmo motor, com a configuração em edição (ou a salva), sem gravar nem enviar
  if (caminho === '/api/whatsapp/assistente/simular' && m === 'POST') {
    const cfg = corpo.config ? validarConfig(corpo.config, mesclarConfig({})) : await lerConfigTriagem();
    const texto = String(corpo.texto ?? '').slice(0, 2000);
    const midia = ['imagem', 'documento', 'video', 'audio'].includes(corpo.midia) ? corpo.midia : null;
    if (!texto.trim() && !midia) falha(400, 'Escreva a mensagem do teste.');
    const nomeContato = typeof corpo.nome_contato === 'string' ? corpo.nome_contato.slice(0, 60) : null;
    const ia = cfg.usar_ia ? await iaDoAssistente({ nomes: [nomeContato].filter(Boolean) }).catch(() => null) : null;
    const res = await passo(corpo.estado && typeof corpo.estado === 'object' ? corpo.estado : {}, texto, {
      cfg, midia, nomeContato, escritorio: await nomeEscritorio(), ia, horarios: (area) => horariosParaArea(cfg, area),
    });
    const temp = temperatura(res.estado, cfg, { reuniao: !!res.acoes.reuniao || res.estado.etapa === 'concluida', urgente: !!res.acoes.equipe?.urgente, motivoEquipe: res.acoes.equipe?.motivo });
    return [200, { estado: res.estado, mensagens: res.mensagens, acoes: res.acoes, escrita_por: res.escritaPor || 'roteiro', ia_ligada: !!ia, temperatura: temp,
      entendeu: entendido(res, cfg) }];
  }

  // mover no funil à mão (ex.: perdido, de volta para qualificado)
  if ((r = caminho.match(/^\/api\/leads\/(\d+)\/funil$/)) && m === 'POST') {
    const funil = String(corpo.funil || '');
    if (!FUNIL.includes(funil) || funil === 'cliente') falha(400, 'Etapa inválida (para virar cliente, use "Virar cliente").');
    const l = await linha('UPDATE leads SET funil = $2 WHERE id = $1 RETURNING id, funil', [Number(r[1]), funil]);
    if (!l) falha(404, 'Lead não encontrado.');
    return [200, { lead: l }];
  }
  return null;
}

// o que o assistente entendeu da última mensagem, para a tela de teste mostrar ao lado da conversa
function entendido(res, cfg) {
  const l = res.leitura;
  if (!l) return null;
  const area = cfg.areas.find((a) => a.id === res.estado.area);
  const respostas = Object.entries(res.estado.respostas || {}).map(([k, v]) => ({
    pergunta: area?.perguntas.find((p) => `${area.id}.${p.id}` === k)?.texto || k, valor: v.valor, origem: v.origem,
  }));
  return { intencao: l.intencao, urgente: !!l.urgente, area: area?.nome || null, fatos: res.estado.fatos, fatos_ia: (res.estado.fatosIa || []).map((f) => f.fato), respostas };
}
