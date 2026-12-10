// Mídia do WhatsApp (src/wa-midia.js): tipo pelos bytes, limites e WebM/Opus do navegador → OGG/Opus (voz).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectar, prepararMidia, nomeSeguro, webmParaOgg, amostrasOpus, crcOgg } from '../src/wa-midia.js';

// ---------- um WebM como o do MediaRecorder do Chrome (Segment e Cluster com tamanho desconhecido) ----------
const id = (...b) => Buffer.from(b);
const tam = (n) => { // vint de 1 a 4 bytes
  if (n < 0x7f) return Buffer.from([0x80 | n]);
  if (n < 0x3fff) return Buffer.from([0x40 | (n >> 8), n & 0xff]);
  return Buffer.from([0x20 | (n >> 16), (n >> 8) & 0xff, n & 0xff]);
};
const el = (idb, dado) => Buffer.concat([idb, tam(dado.length), dado]);
const DESCONHECIDO = Buffer.from([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
function webmFalso(pacotes) {
  const head = Buffer.alloc(19); head.write('OpusHead', 0, 'latin1'); head[8] = 1; head[9] = 1; head.writeUInt16LE(312, 10); head.writeUInt32LE(48000, 12);
  const ebml = el(id(0x1a, 0x45, 0xdf, 0xa3), el(id(0x42, 0x82), Buffer.from('webm')));
  const trilha = el(id(0xae), Buffer.concat([el(id(0xd7), Buffer.from([1])), el(id(0x86), Buffer.from('A_OPUS')), el(id(0x63, 0xa2), head)]));
  const tracks = el(id(0x16, 0x54, 0xae, 0x6b), trilha);
  const blocos = pacotes.map((p, i) => el(id(0xa3), Buffer.concat([Buffer.from([0x81, 0, i * 20, 0x80]), p])));
  const cluster = Buffer.concat([id(0x1f, 0x43, 0xb6, 0x75), DESCONHECIDO, el(id(0xe7), Buffer.from([0])), ...blocos]);
  return Buffer.concat([ebml, id(0x18, 0x53, 0x80, 0x67), DESCONHECIDO, tracks, cluster]);
}
// lê as páginas OGG de volta, conferindo o CRC de cada uma
function paginasOgg(buf) {
  const out = [];
  let pos = 0;
  while (pos < buf.length) {
    assert.equal(buf.toString('latin1', pos, pos + 4), 'OggS');
    const nSeg = buf[pos + 26];
    const lacos = [...buf.subarray(pos + 27, pos + 27 + nSeg)];
    const tamDado = lacos.reduce((a, b) => a + b, 0);
    const pagina = Buffer.from(buf.subarray(pos, pos + 27 + nSeg + tamDado));
    const crc = pagina.readUInt32LE(22);
    pagina.writeUInt32LE(0, 22);
    assert.equal(crcOgg(pagina), crc, 'CRC da página');
    out.push({ tipo: buf[pos + 5], granulo: Number(buf.readBigInt64LE(pos + 6)), seq: buf.readUInt32LE(pos + 18), dado: buf.subarray(pos + 27 + nSeg, pos + 27 + nSeg + tamDado) });
    pos += 27 + nSeg + tamDado;
  }
  return out;
}

test('áudio do navegador (WebM/Opus) vira OGG/Opus com os mesmos pacotes, CRC e tempo certos', () => {
  // TOC 0xfc = config 31 (CELT 20 ms), 1 quadro → 960 amostras; 0x78 = config 15 (híbrido 20 ms)
  const pacotes = [Buffer.from([0xfc, 1, 2, 3]), Buffer.from([0xfc, ...Buffer.alloc(300, 7)]), Buffer.from([0x78, 9])];
  const ogg = webmParaOgg(webmFalso(pacotes));
  const pg = paginasOgg(ogg);
  assert.equal(pg.length, 5);
  assert.equal(pg[0].tipo, 2, 'primeira página: início');
  assert.equal(pg[0].dado.toString('latin1', 0, 8), 'OpusHead');
  assert.equal(pg[1].dado.toString('latin1', 0, 8), 'OpusTags');
  assert.deepEqual(pg.slice(2).map((p) => p.dado.toString('hex')), pacotes.map((p) => p.toString('hex')), 'pacote de 301 bytes atravessa o limite de 255');
  assert.deepEqual(pg.slice(2).map((p) => p.granulo), [960, 1920, 2880]);
  assert.equal(pg.at(-1).tipo, 4, 'última página: fim');
  assert.deepEqual(pg.map((p) => p.seq), [0, 1, 2, 3, 4]);
  assert.equal(amostrasOpus(Buffer.from([0x18])), 2880, 'SILK 60 ms');
  assert.equal(amostrasOpus(Buffer.from([0xff, 0x03])), 2880, 'código 3: 3 quadros de 20 ms');
  assert.equal(detectar(ogg).mime, 'audio/ogg; codecs=opus');
  const m = prepararMidia(webmFalso(pacotes), 'gravacao.webm');
  assert.deepEqual([m.tipo, m.mime, m.nome], ['audio', 'audio/ogg; codecs=opus', 'gravacao.ogg']);
});

test('mídia: tipo pelos bytes, nada de HTML/SVG/executável, limite por tipo e nome seguro', () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
  assert.equal(detectar(png, 'foto.exe').mime, 'image/png', 'o nome não decide');
  assert.equal(detectar(Buffer.from('%PDF-1.7 ...'), 'x').tipo, 'documento');
  assert.equal(detectar(Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom'), Buffer.alloc(8)]), 'v.mp4').mime, 'video/mp4');
  assert.equal(detectar(Buffer.concat([Buffer.alloc(4), Buffer.from('ftypM4A '), Buffer.alloc(8)]), 'a.m4a').mime, 'audio/mp4');
  assert.equal(detectar(Buffer.from('<svg onload=alert(1)>'), 'x.svg'), null);
  assert.equal(detectar(Buffer.from('<html><script>'), 'x.txt').tipo, 'documento', 'texto vira text/plain (nunca HTML)');
  assert.equal(detectar(Buffer.from([0x4d, 0x5a, 0x90, 0]), 'x.exe'), null);
  assert.equal(detectar(Buffer.from([0x50, 0x4b, 3, 4, 0]), 'x.zip'), null, 'zip só como DOCX/XLSX/PPTX');
  assert.throws(() => prepararMidia(Buffer.concat([png, Buffer.alloc(6 * 1024 * 1024)]), 'grande.png'), /até 5 MB/);
  assert.throws(() => prepararMidia(Buffer.from('MZ'), 'x.exe'), /não aceito/);
  assert.equal(nomeSeguro('../../etc/pa"ss<wd>', 'pdf'), 'passwd.pdf');
  assert.equal(nomeSeguro('contrato.final.PDF', 'pdf'), 'contrato.final.PDF');
  assert.equal(nomeSeguro('', 'jpg'), 'arquivo.jpg');
});

test('WebM com milhões de blocos minúsculos é recusado antes de virar milhões de páginas (DoS)', () => {
  const head = Buffer.alloc(19); head.write('OpusHead', 0, 'latin1'); head[8] = 1; head[9] = 1; head.writeUInt32LE(48000, 12);
  const el = (idb, d) => Buffer.concat([Buffer.from(idb), Buffer.from([0x80 | d.length]), d]);
  const bloco = Buffer.from([0xa3, 0x86, 0x81, 0, 0, 0x80, 0xfc, 1]); // SimpleBlock de 6 bytes, pacote de 2 bytes
  const t0 = Date.now();
  const webm = Buffer.concat([el([0x1a, 0x45, 0xdf, 0xa3], Buffer.from('webm')), Buffer.from([0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]),
    el([0x16, 0x54, 0xae, 0x6b], el([0xae], Buffer.concat([el([0xd7], Buffer.from([1])), el([0x86], Buffer.from('A_OPUS')), el([0x63, 0xa2], head)]))),
    Buffer.from([0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), Buffer.alloc(bloco.length * 250000, 0).fill(bloco)]);
  assert.throws(() => prepararMidia(webm, 'bomba.webm'), /longo demais/);
  assert.ok(Date.now() - t0 < 3000, 'recusa rápido');
  assert.throws(() => prepararMidia(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(17 * 1024 * 1024)]), 'grande.webm'), /até 16 MB/, 'limite antes da conversão');
});
