// Baixa o índice de legislação do Jurídico Open (github.com/criptogus/juridico-open, MIT; acervo ctresb/leis, MIT).
// Pega a release "indice-v4-*" mais nova, confere o SHA-256 publicado, descompacta e só então troca o arquivo atual.
// Uso: npm run legislacao            (destino: LEGISLACAO_INDICE ou dados/legislacao/indice.sqlite)
//      npm run legislacao -- --tag indice-v4-c9f21b4ab11a-v0.3.1
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { caminhoDoIndice, conferirIndice } from '../src/legislacao-consultas.js';

const REPO = 'criptogus/juridico-open';
const ARQUIVO = 'juridico-open-index.sqlite.gz';
const UA = { 'User-Agent': 'rito-api', Accept: 'application/vnd.github+json' };

async function release(tag) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { headers: UA });
  if (!r.ok) throw new Error(`GitHub respondeu ${r.status} ao listar as releases`);
  const lista = (await r.json()).filter((x) => !x.draft && (tag ? x.tag_name === tag : x.tag_name.startsWith('indice-v4-')));
  lista.sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)));
  const rel = lista.find((x) => x.assets.some((a) => a.name === ARQUIVO) && x.assets.some((a) => a.name === `${ARQUIVO}.sha256`));
  if (!rel) throw new Error(tag ? `Release ${tag} sem o índice` : 'Nenhuma release indice-v4-* com o índice');
  const url = (n) => rel.assets.find((a) => a.name === n).browser_download_url;
  return { tag: rel.tag_name, gz: url(ARQUIVO), sha: url(`${ARQUIVO}.sha256`), tamanho: rel.assets.find((a) => a.name === ARQUIVO).size };
}

async function main() {
  const i = process.argv.indexOf('--tag');
  const tag = i > 0 ? process.argv[i + 1] : null;
  const destino = resolve(caminhoDoIndice());
  const temp = `${destino}.baixando`;
  const rel = await release(tag);
  console.log(`Release ${rel.tag} (${(rel.tamanho / 1048576).toFixed(0)} MB compactado) → ${destino}`);

  const shaTexto = await (await fetch(rel.sha, { headers: { 'User-Agent': 'rito-api' } })).text();
  const esperado = (shaTexto.match(/\b[a-f0-9]{64}\b/i) || [])[0]?.toLowerCase();
  if (!esperado) throw new Error('Arquivo .sha256 da release sem um hash válido');

  await mkdir(dirname(destino), { recursive: true });
  const resp = await fetch(rel.gz, { headers: { 'User-Agent': 'rito-api' } });
  if (!resp.ok || !resp.body) throw new Error(`Download respondeu ${resp.status}`);
  const hash = createHash('sha256');
  let lidos = 0, ultimo = 0;
  const conta = new Transform({
    transform(pedaco, _c, cb) {
      hash.update(pedaco); lidos += pedaco.length;
      const pct = Math.floor((lidos / rel.tamanho) * 100);
      if (pct >= ultimo + 10) { ultimo = pct; console.log(`  ${pct}%`); }
      cb(null, pedaco);
    },
  });
  try {
    await pipeline(Readable.fromWeb(resp.body), conta, createGunzip(), createWriteStream(temp));
    const obtido = hash.digest('hex');
    if (obtido !== esperado) throw new Error(`SHA-256 não confere (esperado ${esperado}, veio ${obtido})`);
    const info = conferirIndice(temp); // abre só leitura e confere o schema antes de trocar
    await rename(temp, destino);
    console.log(`Pronto: ${info.documentos} normas, ${info.artigos} trechos, acervo ${info.commit?.slice(0, 12)}; ${((await stat(destino)).size / 1073741824).toFixed(2)} GB em disco.`);
  } catch (e) {
    await rm(temp, { force: true });
    throw e;
  }
}

main().catch((e) => { console.error(`Falhou: ${e.message}`); process.exit(1); });
