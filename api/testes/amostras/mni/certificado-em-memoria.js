// Certificado X.509 FICTÍCIO gerado em memória (só para os testes): chave EC P-256 nova a cada execução, nada de
// chave privada no repositório (scanner de segredo não acusa nada). Sem OpenSSL: monta o DER à mão e assina com
// node:crypto. Serve para o "tribunal" simulado (TLS em 127.0.0.1/localhost) e para testar a leitura do CPF que o
// ICP-Brasil grava no subjectAltName (otherName OID 2.16.76.1.3.1), fora do CN.
import crypto from 'node:crypto';

// ---------- DER mínimo ----------
const comp = (n) => {
  if (n < 0x80) return Buffer.from([n]);
  const b = []; for (let x = n; x > 0; x >>= 8) b.unshift(x & 0xff);
  return Buffer.from([0x80 | b.length, ...b]);
};
const tlv = (tag, ...partes) => { const v = Buffer.concat(partes); return Buffer.concat([Buffer.from([tag]), comp(v.length), v]); };
const seq = (...p) => tlv(0x30, ...p);
const set = (...p) => tlv(0x31, ...p);
const inteiro = (buf) => tlv(0x02, buf[0] & 0x80 ? Buffer.concat([Buffer.from([0]), buf]) : buf);
const oid = (s) => {
  const n = s.split('.').map(Number);
  const out = [40 * n[0] + n[1]];
  for (const v of n.slice(2)) { const b = []; let x = v; do { b.unshift(x & 0x7f); x >>= 7; } while (x); for (let i = 0; i < b.length - 1; i++) b[i] |= 0x80; out.push(...b); }
  return tlv(0x06, Buffer.from(out));
};
const utf8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'));
const octet = (b) => tlv(0x04, b);
const bits = (b) => tlv(0x03, Buffer.from([0]), b);
const explicito = (n, ...p) => tlv(0xa0 + n, ...p);
const hora = (d) => tlv(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
const nome = (cn) => seq(set(seq(oid('2.5.4.3'), utf8(cn))));
const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'));

/**
 * Gera { certPem, chavePem, der } autoassinado.
 * @param {{ cn: string, dns?: string[], ips?: string[], cpfIcp?: string, nascimento?: string, dias?: number }} o
 *   cpfIcp: grava o otherName 2.16.76.1.3.1 do ICP-Brasil (data de nascimento DDMMAAAA + CPF + NIS + RG...).
 */
export function gerarCertificado({ cn, dns = [], ips = [], cpfIcp, nascimento = '01011990', dias = 30 }) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const nomes = [
    ...dns.map((d) => tlv(0x82, Buffer.from(d))),
    ...ips.map((ip) => tlv(0x87, Buffer.from(ip.split('.').map(Number)))),
    ...(cpfIcp ? [tlv(0xa0, oid('2.16.76.1.3.1'), explicito(0, octet(Buffer.from(`${nascimento}${cpfIcp}${'0'.repeat(11)}${'0'.repeat(15)}SSPSP`))))] : []),
  ];
  const extensoes = nomes.length ? explicito(3, seq(seq(oid('2.5.29.17'), octet(seq(...nomes))))) : Buffer.alloc(0);
  const agora = new Date();
  const tbs = seq(
    explicito(0, inteiro(Buffer.from([2]))),
    inteiro(crypto.randomBytes(8)),
    ECDSA_SHA256,
    nome(cn),
    seq(hora(new Date(agora.getTime() - 3600_000)), hora(new Date(agora.getTime() + dias * 86_400_000))),
    nome(cn),
    publicKey.export({ type: 'spki', format: 'der' }),
    extensoes,
  );
  const der = seq(tbs, ECDSA_SHA256, bits(crypto.sign('sha256', tbs, privateKey)));
  const certPem = `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  return { certPem, chavePem: privateKey.export({ type: 'pkcs8', format: 'pem' }), der };
}
