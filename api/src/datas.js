// Datas no fuso do escritório e contagem de prazos.
// Tudo em texto 'AAAA-MM-DD' (como o banco devolve); as contas usam UTC para não sofrer com horário de verão.
//
// Prazo em dias úteis (CPC, arts. 219 e 224): exclui o dia do começo e inclui o do vencimento; só contam dias úteis.
// Não é dia útil: sábado, domingo, feriado nacional, os dias sem expediente forense de costume (segunda e terça de
// Carnaval, Sexta-feira Santa, Corpus Christi) e a suspensão de 20/12 a 20/01 (CPC, art. 220).
// Prazo em dias corridos: se vencer em dia não útil, passa para o próximo dia útil (CPC, art. 224, § 1º).
// O RESULTADO É UMA ESTIMATIVA: feriados locais e suspensões de expediente de cada tribunal não estão aqui
// (o escritório pode cadastrar os seus em ajustes.feriados).

import { FUSO } from './db.js';

const DIA = 86400000;
const paraData = (s) => { const [a, m, d] = s.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d)); };
const paraTexto = (dt) => dt.toISOString().slice(0, 10);
export const somarDias = (s, n) => paraTexto(new Date(paraData(s).getTime() + n * DIA));
export const diasEntre = (de, ate) => Math.round((paraData(ate) - paraData(de)) / DIA);
export const dataValida = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && paraTexto(paraData(s)) === s;

// hoje no fuso do escritório
// (o 2º argumento é o fuso do escritório; sem ele vale o do servidor)
export const hoje = (agora = new Date(), fuso = FUSO) => new Intl.DateTimeFormat('en-CA', { timeZone: fuso }).format(agora);

// Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher)
function pascoa(ano) {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

const cacheFeriados = new Map();
export function feriadosNacionais(ano) {
  if (cacheFeriados.has(ano)) return cacheFeriados.get(ano);
  const p = pascoa(ano);
  const f = new Map([
    [`${ano}-01-01`, 'Confraternização Universal'],
    [somarDias(p, -48), 'Carnaval'],
    [somarDias(p, -47), 'Carnaval'],
    [somarDias(p, -2), 'Sexta-feira Santa'],
    [`${ano}-04-21`, 'Tiradentes'],
    [`${ano}-05-01`, 'Dia do Trabalho'],
    [somarDias(p, 60), 'Corpus Christi'],
    [`${ano}-09-07`, 'Independência'],
    [`${ano}-10-12`, 'Nossa Senhora Aparecida'],
    [`${ano}-11-02`, 'Finados'],
    [`${ano}-11-15`, 'Proclamação da República'],
    [`${ano}-12-25`, 'Natal'],
  ]);
  if (ano >= 2024) f.set(`${ano}-11-20`, 'Dia Nacional de Zumbi e da Consciência Negra'); // Lei 14.759/2023
  cacheFeriados.set(ano, f);
  return f;
}

// 20/12 a 20/01: prazos processuais suspensos (CPC, art. 220)
const emRecesso = (s) => { const md = s.slice(5); return md >= '12-20' || md <= '01-20'; };

// motivo para o dia não ser útil (ou null se for útil)
// calendario (opcional): { mapa: Map(data → { tipo, descricao }), anos: Set } do tribunal (src/calendarios.js). Nos anos que
// ele cobre, vale no lugar da lista genérica de feriados nacionais: feriado e recesso não contam; ponto facultativo conta
// como dia útil (o aviso fica por conta de quem chama).
export function motivoNaoUtil(s, extras = new Set(), calendario = null) {
  const dow = paraData(s).getUTCDay();
  if (dow === 0) return 'domingo';
  if (dow === 6) return 'sábado';
  if (calendario && calendario.anos.has(Number(s.slice(0, 4)))) {
    const c = calendario.mapa.get(s);
    if (c && c.tipo !== 'ponto_facultativo') return `${c.descricao} (calendário do tribunal)`;
  } else {
    const nac = feriadosNacionais(Number(s.slice(0, 4))).get(s);
    if (nac) return nac;
  }
  if (extras.has(s)) return 'feriado cadastrado pelo escritório';
  if (emRecesso(s)) return 'suspensão de prazos (CPC, art. 220)';
  return null;
}
export const diaUtil = (s, extras, calendario = null) => motivoNaoUtil(s, extras, calendario) === null;

// Dia COM EXPEDIENTE forense (vale para a data de publicação, não para a contagem do prazo): a suspensão de prazos do
// art. 220 vai até 20/01, mas o expediente volta em 07/01 (recesso de 20/12 a 06/01, Res. CNJ 244/2016). Uma
// disponibilização em 11/01 se considera publicada em 12/01, e o prazo começa a contar em 21/01 (não em 22/01).
const emRecessoForense = (s) => { const md = s.slice(5); return md >= '12-20' || md <= '01-06'; };
// Com o calendário do tribunal (src/calendarios.js), nos anos que ele cobre vale o dele no lugar dos feriados nacionais.
export function temExpediente(s, extras = new Set(), calendario = null) {
  const dow = paraData(s).getUTCDay();
  if (dow === 0 || dow === 6) return false;
  if (calendario && calendario.anos.has(Number(s.slice(0, 4)))) {
    const c = calendario.mapa.get(s);
    if (c && c.tipo !== 'ponto_facultativo') return false;
  } else if (feriadosNacionais(Number(s.slice(0, 4))).has(s)) return false;
  if (extras.has(s)) return false;
  return !emRecessoForense(s);
}

// Vencimento de um prazo que começa a correr a partir de `inicio` (data da intimação/publicação).
// Em dias corridos, { suspenderRecesso: true } aplica o art. 220 do CPC (curso suspenso de 20/12 a 20/01) para prazos
// processuais. O padrão é NÃO suspender: prazo material, decadencial ou penal em dias corridos corre no recesso, e
// suspender sem pedir empurraria o vencimento até um mês para depois do real.
export function calcularVencimento(inicio, dias, { diasUteis = true, feriados = [], calendario = null, suspenderRecesso = false } = {}) {
  if (!dataValida(inicio)) throw new Error('Data de início inválida.');
  if (!Number.isInteger(dias) || dias < 1 || dias > 3650) throw new Error('Quantidade de dias inválida.');
  const extras = new Set(feriados);
  let d = inicio;
  if (diasUteis) {
    for (let contados = 0; contados < dias;) { d = somarDias(d, 1); if (diaUtil(d, extras, calendario)) contados++; }
  } else {
    if (suspenderRecesso) {
      d = inicio;
      for (let contados = 0; contados < dias;) { d = somarDias(d, 1); if (!emRecesso(d)) contados++; }
    } else {
      d = somarDias(inicio, dias);
    }
    // vencimento em dia sem expediente vai para o próximo dia COM expediente. O fechamento do fórum (recesso) vai só até
    // 06/01; de 07/01 a 20/01 há expediente (só a contagem dos prazos processuais fica suspensa). Antes rolava até 21/01.
    while (!temExpediente(d, extras, calendario)) d = somarDias(d, 1);
  }
  return d;
}
