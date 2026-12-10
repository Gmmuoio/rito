// Cliente da API Pública do DataJud (CNJ).
// Documentação: https://datajud-wiki.cnj.jus.br/api-publica/ (formato conferido em 06/12/2026)
//   POST https://api-publica.datajud.cnj.jus.br/api_publica_<indice>/_search
//   Authorization: APIKey <chave pública publicada na wiki; pode mudar a qualquer momento → .env DATAJUD_API_KEY>
//   { "query": { "match": { "numeroProcesso": "<20 dígitos>" } } }
// Termo de uso: fins legais e NÃO comerciais; o CNJ não garante precisão nem atualidade dos dados.
// Na prática a API às vezes responde 429 ou "es_rejected_execution_exception" (fila cheia): é falha temporária.

// configuração lida na hora (os testes mudam o .env depois de importar)
const cfg = () => ({
  base: process.env.DATAJUD_URL || 'https://api-publica.datajud.cnj.jus.br',
  intervalo: Number(process.env.DATAJUD_INTERVALO_MS ?? 1500), // pausa mínima entre chamadas (não sobrecarregar)
  tempoLimite: Number(process.env.DATAJUD_TEMPO_LIMITE_MS ?? 60000),
  tentativas: Math.max(1, Number(process.env.DATAJUD_TENTATIVAS ?? 3)), // tentativas na mesma consulta (429 é comum)
  espera: Number(process.env.DATAJUD_ESPERA_MS ?? 4000), // pausa entre tentativas: 4 s, 8 s...
});

export class ErroDataJud extends Error {
  constructor(mensagem, { temporario = true, status = null } = {}) {
    super(mensagem);
    this.temporario = temporario; // true = tentar de novo mais tarde; false = configuração errada (ex.: chave)
    this.status = status;
  }
}

// fila simples: uma chamada por vez, com intervalo mínimo entre elas (vale para o servidor todo)
let ultima = 0;
let fila = Promise.resolve();
function naVez(fn) {
  const vez = fila.then(async () => {
    const espera = ultima + cfg().intervalo - Date.now();
    if (espera > 0) await new Promise((ok) => setTimeout(ok, espera));
    try { return await fn(); } finally { ultima = Date.now(); }
  });
  fila = vez.catch(() => {});
  return vez;
}

// Consulta um processo. Devolve a lista de registros (_source), um por grau/instância. [] = não encontrado.
// opcoes.tentativas / opcoes.tempoLimite: para quem está esperando na tela (uma tentativa curta)
export async function consultarProcesso(numeroLimpo, indice, { chave = process.env.DATAJUD_API_KEY, fetchFn = fetch, tentativas: tent, tempoLimite: limite } = {}) {
  if (!indice) throw new ErroDataJud('Este tribunal não está na API pública do DataJud.', { temporario: false });
  if (!chave) throw new ErroDataJud('Falta DATAJUD_API_KEY no .env (chave pública da wiki do DataJud).', { temporario: false });
  if (!/^\d{20}$/.test(numeroLimpo)) throw new ErroDataJud('Número de processo inválido.', { temporario: false });
  if (!/^[a-z0-9-]+$/.test(indice)) throw new ErroDataJud('Índice do DataJud inválido.', { temporario: false });
  const { espera } = cfg();
  const tentativas = tent ?? cfg().tentativas;
  for (let n = 1; ; n++) {
    try {
      return await naVez(() => umaChamada(numeroLimpo, indice, chave, fetchFn, limite));
    } catch (e) {
      // só repete falha temporária; a última tentativa devolve o erro para a rotina reagendar
      if (!(e instanceof ErroDataJud) || !e.temporario || n >= tentativas) throw e;
      await new Promise((ok) => setTimeout(ok, espera * n));
    }
  }
}

async function umaChamada(numeroLimpo, indice, chave, fetchFn, limite) {
  const { base } = cfg();
  const tempoLimite = limite ?? cfg().tempoLimite;
  {
    let resp;
    try {
      resp = await fetchFn(`${base}/api_publica_${indice}/_search`, {
        method: 'POST',
        headers: { Authorization: `APIKey ${chave}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: { match: { numeroProcesso: numeroLimpo } }, size: 10 }),
        signal: AbortSignal.timeout(tempoLimite),
      });
    } catch (e) {
      throw new ErroDataJud(`DataJud fora do ar ou lento (${e.name === 'TimeoutError' ? 'tempo esgotado' : e.message}).`);
    }
    const texto = await resp.text();
    if (resp.status === 401 || resp.status === 403) {
      throw new ErroDataJud('O DataJud recusou a chave. Confira a chave pública vigente na wiki do DataJud e atualize DATAJUD_API_KEY.', { temporario: false, status: resp.status });
    }
    if (resp.status === 429) throw new ErroDataJud('DataJud pediu para esperar (limite de consultas).', { status: 429 });
    let json;
    try { json = JSON.parse(texto); } catch { throw new ErroDataJud(`Resposta inesperada do DataJud (HTTP ${resp.status}).`, { status: resp.status }); }
    if (!resp.ok || json.error) {
      const tipo = json?.error?.caused_by?.type || json?.error?.type || `HTTP ${resp.status}`;
      throw new ErroDataJud(`DataJud com erro temporário (${tipo}).`, { status: resp.status });
    }
    const registros = (json.hits?.hits || []).map((h) => h._source).filter(Boolean);
    // HTTP 200 com parte dos shards falhando (ou tempo esgotado) e nenhum resultado: NÃO quer dizer "não existe".
    // Visto ao vivo em 06/12/2026 ("_shards": { "failed": 6 } e "hits": []). Trata como falha temporária.
    if (!registros.length && (json.timed_out || json._shards?.failed > 0)) {
      throw new ErroDataJud(`DataJud respondeu incompleto (${json._shards?.failed || 0} de ${json._shards?.total || '?'} partes falharam).`, { status: resp.status });
    }
    if (registros.length && (json.timed_out || json._shards?.failed > 0)) {
      console.warn(`DataJud (${numeroLimpo}): resposta parcial (${json._shards?.failed || 0} de ${json._shards?.total || '?'} partes falharam, timed_out=${!!json.timed_out}).`);
    }
    return registros;
  }
}

// "2026-06-08T14:55:23.378000Z" e "2018-10-29T00:00:00.000Z" → ISO aceito pelo Postgres
// alguns tribunais mandam compacto: "20181029000000" (AAAAMMDDhhmmss, horário de Brasília)
function iso(v) {
  if (!v) return null;
  const s = String(v);
  const c = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?$/);
  const d = c ? new Date(`${c[1]}-${c[2]}-${c[3]}T${c[4] || '00'}:${c[5] || '00'}:${c[6] || '00'}-03:00`) : new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// Junta os registros (um por grau) num formato só para o Rito.
export function normalizar(registros) {
  if (!registros.length) return { encontrado: false };
  // dados principais: o registro atualizado por último
  const ordenados = [...registros].sort((a, b) => String(b.dataHoraUltimaAtualizacao || '').localeCompare(String(a.dataHoraUltimaAtualizacao || '')));
  const p = ordenados[0];
  const assuntos = [];
  const vistos = new Set();
  for (const r of registros) {
    for (const a of r.assuntos || []) {
      // às vezes vem como lista de listas
      for (const x of Array.isArray(a) ? a : [a]) {
        if (x && !vistos.has(x.codigo)) { vistos.add(x.codigo); assuntos.push({ codigo: x.codigo, nome: x.nome }); }
      }
    }
  }
  const movimentos = [];
  for (const r of registros) {
    for (const m of r.movimentos || []) {
      const dataHora = iso(m?.dataHora);
      if (!dataHora || !m?.nome) continue;
      movimentos.push({
        grau: r.grau || null,
        data_hora: dataHora,
        codigo: Number.isInteger(m.codigo) ? m.codigo : null,
        nome: String(m.nome).slice(0, 300),
        complementos: (m.complementosTabelados || []).map((c) => ({ codigo: c.codigo, valor: c.valor, nome: c.nome, descricao: c.descricao })),
        orgao: m.orgaoJulgador?.nome || null,
      });
    }
  }
  movimentos.sort((a, b) => a.data_hora.localeCompare(b.data_hora));
  return {
    encontrado: true,
    classe: p.classe?.nome || null,
    classe_codigo: Number.isInteger(p.classe?.codigo) ? p.classe.codigo : null,
    sistema: p.sistema?.nome || null,
    formato: p.formato?.nome || null,
    assuntos,
    orgao_julgador: p.orgaoJulgador?.nome || null,
    grau: p.grau || null,
    graus: ordenados.map((r) => ({ grau: r.grau, orgao: r.orgaoJulgador?.nome || null, classe: r.classe?.nome || null, sistema: r.sistema?.nome || null, atualizado_em: iso(r.dataHoraUltimaAtualizacao) })),
    data_ajuizamento: iso(p.dataAjuizamento)?.slice(0, 10) || null,
    nivel_sigilo: Number.isInteger(p.nivelSigilo) ? p.nivelSigilo : null,
    atualizado_em: iso(p.dataHoraUltimaAtualizacao),
    movimentos,
  };
}
