// Grava no processo o que veio de uma consulta do MNI (capa, partes com CPF/CNPJ e lista de documentos).
// Usado pela consulta direta (src/rotas-mni.js), pela coleta no site e pelo Rito Coletor (src/coletor.js).
//
// Segredo de justiça (LGPD): o DataJud já exclui processo sigiloso; o MNI não. Se o processo está marcado com
// nivelSigilo > 0 (nesta resposta ou já no banco, quando a resposta não informa), o Rito guarda só a capa (valor da
// causa, competência, classe e o próprio nível de sigilo) e apaga partes e lista de documentos de antes.
import { linha, query, transacao } from './db.js';
import { ErroMni } from './mni.js';

// ---------- leituras de documento pelo MNI dentro de uma requisição ----------
// A requisição logada roda inteira num comConta (server.js), que prende UMA conexão do pool (10) até responder; baixar
// documentos do tribunal leva de segundos a minutos. Por isso: no máximo MNI_LEITURAS_JUNTAS requisições baixando ao
// mesmo tempo (a seguinte recebe 503 na hora, em vez de esperar com outra conexão presa) e prazo em cada descida.
const MAX_LEITURAS_MNI = Math.max(1, Number(process.env.MNI_LEITURAS_JUNTAS) || 3);
let leiturasMni = 0;
export async function comVagaMni(fn, aoLotar) {
  if (leiturasMni >= MAX_LEITURAS_MNI) return aoLotar();
  leiturasMni++;
  try { return await fn(); } finally { leiturasMni--; }
}

// Promessa de REDE com prazo: passou, segue com ErroMni (temporário) e a descida termina sozinha em segundo plano
// (mni.js já tem o próprio teto de 2 min). Só para a parte sem banco: o registro vem depois, no contexto da requisição.
export function comPrazo(promessa, ms) {
  promessa.catch(() => {}); // a que perdeu a corrida não vira "unhandled rejection"
  let t;
  const tempo = new Promise((_, erro) => {
    t = setTimeout(() => erro(new ErroMni('O tribunal demorou demais para mandar o documento: tente de novo mais tarde.', { temporario: true })), Math.max(0, ms));
  });
  return Promise.race([promessa, tempo]).finally(() => clearTimeout(t));
}

export async function gravarConsultaMni(processoId, res) {
  return transacao(async () => {
    // o nível de sigilo que vale é o gravado (a resposta pode vir sem ele; aí fica o que já se sabia). Campo que a
    // resposta não trouxe mantém o valor de antes (resposta parcial não apaga a capa)
    const p = await linha(`UPDATE processos SET valor_causa = COALESCE($2, valor_causa), competencia = COALESCE($3, competencia),
      codigo_localidade = COALESCE($4, codigo_localidade), classe_codigo = COALESCE(classe_codigo, $5),
      nivel_sigilo = COALESCE($6, nivel_sigilo), mni_consultado_em = now(), mni_erro = NULL WHERE id = $1 RETURNING nivel_sigilo`,
    [processoId, res.valor_causa ?? null, res.competencia ?? null, res.codigo_localidade ?? null, res.classe_codigo, res.nivel_sigilo]);
    const sigiloso = Number(p?.nivel_sigilo) > 0;
    await query('DELETE FROM processo_partes WHERE processo_id = $1', [processoId]);
    if (sigiloso) {
      await query('DELETE FROM processo_documentos WHERE processo_id = $1', [processoId]);
      // o acervo guarda o TEXTO das decisões (buscável e enviado à IA): processo que ficou sigiloso sai dele também
      // (os trechos saem junto, ON DELETE CASCADE)
      await query('DELETE FROM acervo_decisoes WHERE processo_id = $1', [processoId]);
      return { sigiloso, partes: 0, documentos: 0 };
    }
    // tudo numa consulta só (jsonb_to_recordset), em vez de uma por parte e uma por documento
    if (res.partes.length) {
      await query(`INSERT INTO processo_partes (processo_id, polo, nome, tipo_pessoa, documento, advogados)
        SELECT $1, coalesce(x.polo, '?'), x.nome, x.tipo_pessoa, x.documento, coalesce(x.advogados, '[]')
        FROM jsonb_to_recordset($2::jsonb) AS x(polo text, nome text, tipo_pessoa text, documento text, advogados jsonb)`,
      [processoId, JSON.stringify(res.partes)]);
    }
    const docs = res.documentos.map((d) => ({ id_documento: d.id_documento, tipo: d.tipo, descricao: d.descricao, data_hora: d.data_hora,
      mimetype: d.mimetype, nivel_sigilo: d.nivel_sigilo, vinculado_a: d.vinculado_a }));
    if (docs.length) {
      await query(`INSERT INTO processo_documentos (processo_id, id_documento, tipo, descricao, data_hora, mimetype, nivel_sigilo, vinculado_a)
        SELECT DISTINCT ON (x.id_documento) $1, x.id_documento, x.tipo, x.descricao, x.data_hora, x.mimetype, x.nivel_sigilo, x.vinculado_a
        FROM jsonb_to_recordset($2::jsonb) AS x(id_documento text, tipo text, descricao text, data_hora timestamptz, mimetype text, nivel_sigilo integer, vinculado_a text)
        ON CONFLICT (conta_id, processo_id, id_documento) DO UPDATE SET tipo = EXCLUDED.tipo, descricao = EXCLUDED.descricao,
          data_hora = EXCLUDED.data_hora, mimetype = EXCLUDED.mimetype, nivel_sigilo = EXCLUDED.nivel_sigilo, vinculado_a = EXCLUDED.vinculado_a`,
      [processoId, JSON.stringify(docs)]);
    }
    // documento que deixou de vir na resposta (removido ou ficou sigiloso) sai da lista; também com a lista vazia (senão
    // o último documento que ficou sigiloso continuaria listado para sempre)
    const ids = docs.map((d) => d.id_documento);
    await query('DELETE FROM processo_documentos WHERE processo_id = $1 AND NOT (id_documento = ANY($2::text[]))', [processoId, ids]);
    // acervo (texto inteiro das decisões, buscável e enviado à IA): sai a decisão de documento que agora veio em sigilo
    // e, se a lista veio com documentos, a de documento que sumiu dela. Lista vazia não apaga o acervo: pode ser só o
    // tribunal que não manda os metadados sem incluirDocumentos (ver o topo de src/mni.js)
    const sigilosos = docs.filter((d) => Number(d.nivel_sigilo) > 0).map((d) => d.id_documento);
    if (sigilosos.length || ids.length) {
      await query(`DELETE FROM acervo_decisoes WHERE processo_id = $1 AND id_documento IS NOT NULL
        AND (id_documento = ANY($2::text[]) OR ($3::boolean AND NOT (id_documento = ANY($4::text[]))))`, [processoId, sigilosos, ids.length > 0, ids]);
    }
    return { sigiloso, partes: res.partes.length, documentos: docs.length };
  });
}

// fuso do dataHora do MNI de cada tribunal (tabela tribunais_sistemas; padrão: Brasília). Guardado em memória por 1 h.
const fusos = new Map();
export async function fusoDoTribunal(tribunal) {
  if (!tribunal) return '-03:00';
  const sigla = String(tribunal).toLowerCase();
  const c = fusos.get(sigla);
  if (c && c.ate > Date.now()) return c.fuso;
  const t = await linha('SELECT fuso_mni FROM tribunais_sistemas WHERE sigla = $1', [sigla]);
  const fuso = t?.fuso_mni || '-03:00';
  fusos.set(sigla, { fuso, ate: Date.now() + 3600000 });
  return fuso;
}

// O tribunal usa PJe (onde há MNI com a credencial do advogado)? Pela tabela tribunais_sistemas. Tribunal fora da
// tabela: deixa passar (pode ser índice novo). Devolve null se pode, ou a mensagem de por que não.
export async function semMniDoPje(tribunal) {
  const t = await linha('SELECT nome, sistemas, mni_pje FROM tribunais_sistemas WHERE sigla = $1', [String(tribunal).toLowerCase()]);
  if (!t || t.mni_pje) return null;
  const nomes = { esaj: 'e-SAJ', eproc: 'eproc', projudi: 'Projudi', outro: 'sistema próprio' };
  return `O ${t.nome} usa ${t.sistemas.map((x) => nomes[x] || x).join(' e ')}, não o PJe: lá não há acesso pelo MNI com o login do advogado. As intimações desse tribunal chegam pelo DJEN.`;
}
