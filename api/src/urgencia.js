// Regra de urgência do Radar (sem banco: recebe os itens já lidos e devolve nível, motivo e ordem).
// Níveis: critica > alta > media > baixa. Dentro do nível, o que vence/atrasou primeiro vem antes; empate pelo tipo
// (prazo, tarefa, movimentação, lead, documento). Os limites vêm dos ajustes do escritório (LIMITES_PADRAO).
import { diasEntre } from './datas.js';

export const LIMITES_PADRAO = {
  prazo_dias_media: 3,          // prazo que vence em até N dias = média (amanhã = alta, hoje/vencido = crítica)
  mov_horas_critica: 48,
  intim_horas_critica: 24,      // intimação não lida há mais de N horas = crítica
  tarefa_dias_critica: 3,       // tarefa atrasada há mais de N dias = crítica
  lead_horas_media: 2,          // lead sem resposta há mais de N horas entra no Radar
  lead_horas_alta: 24,
  lead_horas_critica: 48,
  doc_prazo_dias_critica: 2,    // documento pedido para um prazo que vence em até N dias = crítica
  faturamento_dias_alta: 14,    // horas/despesas esperando revisão (ou reembolso) há mais de N dias = alta
};

export const NIVEIS = ['critica', 'alta', 'media', 'baixa'];
const ORDEM_TIPO = { prazo: 0, intimacao: 1, tarefa: 2, movimentacao: 3, whatsapp: 4, compromisso: 5, compartilhado: 6, novo_processo: 7, lead: 8, documento: 9, processo: 10, faturamento: 11 };

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const horasDesde = (ts, agora) => (agora - new Date(ts).getTime()) / 3600000;
const tempo = (horas) => (horas >= 48 ? plural(Math.floor(horas / 24), 'dia', 'dias') : plural(Math.floor(horas), 'h', 'h'));
const dm = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
// instante usado para ordenar dentro do nível (datas viram meia-noite em Brasília)
const instante = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T00:00:00-03:00`) : new Date(v).getTime());

// Classifica um item. Devolve { nivel, motivo, quando } ou null (não entra no Radar).
export function classificarItem(item, { hoje, agora = Date.now(), limites = LIMITES_PADRAO }) {
  const L = { ...LIMITES_PADRAO, ...limites };
  switch (item.tipo) {
    case 'prazo': {
      const d = diasEntre(hoje, item.vencimento);
      if (d < 0) return { nivel: 'critica', motivo: `vencido há ${plural(-d, 'dia', 'dias')}`, quando: item.vencimento };
      if (d === 0) return { nivel: 'critica', motivo: 'vence hoje', quando: item.vencimento };
      if (d === 1) return { nivel: 'alta', motivo: 'vence amanhã', quando: item.vencimento };
      return { nivel: d <= L.prazo_dias_media ? 'media' : 'baixa', motivo: `vence em ${d} dias (${dm(item.vencimento)})`, quando: item.vencimento };
    }
    case 'movimentacao': {
      const h = horasDesde(item.detectada_em, agora);
      if (item.relevante && h > L.mov_horas_critica) return { nivel: 'critica', motivo: `${item.nome_tipo || 'movimentação relevante'} sem leitura há ${tempo(h)}`, quando: item.detectada_em };
      if (item.relevante) return { nivel: 'alta', motivo: `${item.nome_tipo || 'movimentação relevante'} nova`, quando: item.detectada_em };
      return { nivel: 'media', motivo: 'movimentação nova', quando: item.detectada_em };
    }
    case 'intimacao': {
      const h = horasDesde(item.detectada_em, agora);
      const oque = item.nome_tipo || 'Intimação';
      if (h > L.intim_horas_critica) return { nivel: 'critica', motivo: `${oque} sem leitura há ${tempo(h)}`, quando: item.detectada_em };
      return { nivel: 'alta', motivo: `${oque} nova (publicada em ${dm(item.data_publicacao)})`, quando: item.detectada_em };
    }
    case 'tarefa': {
      if (!item.vencimento) return null;
      const d = diasEntre(hoje, item.vencimento);
      if (d < 0) return { nivel: -d > L.tarefa_dias_critica ? 'critica' : 'alta', motivo: `atrasada há ${plural(-d, 'dia', 'dias')}`, quando: item.vencimento };
      if (d === 0) return { nivel: 'media', motivo: 'vence hoje', quando: item.vencimento };
      return null;
    }
    case 'lead': {
      const h = horasDesde(item.ultima_entrada_em, agora);
      if (h <= L.lead_horas_media) return null;
      const nivel = h > L.lead_horas_critica ? 'critica' : h > L.lead_horas_alta ? 'alta' : 'media';
      return { nivel, motivo: `sem resposta há ${tempo(h)}`, quando: item.ultima_entrada_em };
    }
    case 'documento': {
      if (item.prazo_vencimento) {
        const dp = diasEntre(hoje, item.prazo_vencimento);
        if (dp <= L.doc_prazo_dias_critica) {
          return { nivel: 'critica', motivo: dp < 0 ? 'o prazo ligado a ele já venceu' : `o prazo ligado vence ${dp === 0 ? 'hoje' : `em ${plural(dp, 'dia', 'dias')}`}`, quando: item.prazo_vencimento };
        }
      }
      if (item.ate) {
        const d = diasEntre(hoje, item.ate);
        if (d < 0) return { nivel: 'alta', motivo: `pedido vencido há ${plural(-d, 'dia', 'dias')}`, quando: item.ate };
        return { nivel: 'baixa', motivo: `aguardando o cliente (até ${dm(item.ate)})`, quando: item.ate };
      }
      return { nivel: 'baixa', motivo: 'aguardando o cliente', quando: item.pedido_em };
    }
    case 'whatsapp': { // cliente esperando resposta da equipe no WhatsApp: entra na hora
      const h = horasDesde(item.desde, agora);
      const nivel = h > L.lead_horas_alta ? 'critica' : h > L.lead_horas_media ? 'alta' : 'media';
      return { nivel, motivo: h < 1 ? 'esperando resposta agora' : `esperando resposta há ${tempo(h)}`, quando: item.desde };
    }
    case 'compromisso': { // agenda: cliente pediu para remarcar, ou é nas próximas 24 h e ninguém confirmou
      if (item.situacao === 'remarcar') return { nivel: 'alta', motivo: 'o cliente pediu para remarcar', quando: item.remarcar_em };
      const h = (new Date(item.inicio).getTime() - agora) / 3600000;
      if (h < 0 || h > 24) return null;
      return { nivel: h <= 3 ? 'alta' : 'media', motivo: `${h < 1 ? 'em menos de 1 h' : `em ${Math.round(h)} h`}, sem confirmação do cliente`, quando: item.inicio };
    }
    case 'novo_processo': // nome de cliente monitorado apareceu num processo que o escritório não tem
      return item.polo === 'P'
        ? { nivel: 'alta', motivo: 'o cliente aparece no polo passivo: pode ter sido processado', quando: item.primeira_data }
        : { nivel: 'media', motivo: 'processo que o escritório ainda não acompanha', quando: item.primeira_data };
    case 'compartilhado': // um advogado mandou um processo para você
      return { nivel: 'media', motivo: item.mensagem ? `recado: ${item.mensagem.slice(0, 80)}` : 'abra para ver', quando: item.compartilhado_em };
    case 'processo': // monitoramento falhando seguidamente
      return { nivel: 'media', motivo: `${item.falhas_seguidas} tentativas seguidas sem resposta do DataJud`, quando: item.desde };
    case 'faturamento': { // lembretes de horas e despesas (#58): revisão parada, reembolso a pagar, dia sem lançamento
      if (item.alvo === 'lancar') return { nivel: 'baixa', motivo: `nada lançado em ${dm(item.desde)}`, quando: item.desde };
      const d = -diasEntre(hoje, item.desde);
      return { nivel: d > L.faturamento_dias_alta ? 'alta' : 'media', motivo: `o mais antigo é de ${dm(item.desde)} (há ${plural(d, 'dia', 'dias')})`, quando: item.desde };
    }
    default: return null;
  }
}

// Classifica, descarta o que não entra e ordena.
export function ordenarRadar(itens, opcoes) {
  const saida = [];
  for (const item of itens) {
    const c = classificarItem(item, opcoes);
    if (c) saida.push({ ...item, urgencia: c.nivel, motivo: c.motivo, quando: c.quando });
  }
  saida.sort((a, b) => NIVEIS.indexOf(a.urgencia) - NIVEIS.indexOf(b.urgencia)
    || instante(a.quando) - instante(b.quando)
    || ORDEM_TIPO[a.tipo] - ORDEM_TIPO[b.tipo]);
  return saida;
}
