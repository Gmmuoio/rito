// Faturamento (#58): Revisão de horas, Faturas e Configuração, cada aba conforme as permissões extras.
import { useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { type SessaoRito } from '../lib/api';
import { podeFaturar, podeGerirCobranca, podeRevisar } from '../lib/api-faturamento';
import { FaturamentoConfig } from '../components/FaturamentoConfig';
import { FaturamentoRevisao } from '../components/FaturamentoRevisao';
import { FaturamentoFaturas } from '../components/FaturamentoFaturas';
import { RevisaoDespesas } from '../components/RevisaoDespesas';

type Aba = 'revisao' | 'faturas' | 'configuracao';

export const verFaturamento = (s: SessaoRito) => podeRevisar(s) || podeFaturar(s) || podeGerirCobranca(s);

interface Props {
  sessao: SessaoRito;
  onAbrirCaso: (id: number) => void;
}

export function PaginaFaturamento({ sessao, onAbrirCaso }: Props) {
  const abas: Array<[Aba, string]> = [
    ...(podeRevisar(sessao) ? ([['revisao', 'Revisão']] as Array<[Aba, string]>) : []),
    ...(podeFaturar(sessao) ? ([['faturas', 'Faturas']] as Array<[Aba, string]>) : []),
    ...(podeGerirCobranca(sessao) ? ([['configuracao', 'Configuração']] as Array<[Aba, string]>) : []),
  ];
  const [aba, setAba] = useState<Aba>(abas[0]?.[0] ?? 'configuracao');
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [revisar, setRevisar] = useState<'horas' | 'despesas'>('horas');
  const avisar = (m: string) => { setErro(null); setAviso(m); };
  const falhar = (m: string) => { setAviso(null); setErro(m); };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#1c2026]">Faturamento</h1>
        <p className="text-xs text-neutral-500 mt-0.5">Revisão das horas e despesas, faturas dos casos e configuração da cobrança do escritório.</p>
      </div>
      {abas.length > 1 && (
        <div className="flex gap-1.5 border-b border-black/[0.06]">
          {abas.map(([id, rotulo]) => (
            <button key={id} type="button" onClick={() => setAba(id)} className={`px-3.5 py-2 text-xs font-medium -mb-px border-b-2 cursor-pointer ${aba === id ? 'border-[#e07a5f] text-[#1c2026]' : 'border-transparent text-neutral-500 hover:text-[#1c2026]'}`}>
              {rotulo}
            </button>
          ))}
        </div>
      )}
      {aviso && (
        <div className="flex items-center justify-between rounded-2xl bg-[#dff2ea] border border-[#bde3d3] px-4 py-3 text-xs font-medium text-[#174f3d]">
          <span>{aviso}</span>
          <button type="button" onClick={() => setAviso(null)} className="cursor-pointer" aria-label="Fechar aviso"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {erro && (
        <div className="flex items-start gap-2.5 rounded-2xl bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span className="flex-1">{erro}</span>
          <button type="button" onClick={() => setErro(null)} className="cursor-pointer" aria-label="Fechar erro"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {aba === 'revisao' && podeRevisar(sessao) && (
        <div className="space-y-3">
          <div className="flex w-fit rounded-full bg-[#f6f5f2] p-1">
            {([['horas', 'Horas'], ['despesas', 'Despesas']] as const).map(([id, rotulo]) => (
              <button key={id} type="button" onClick={() => setRevisar(id)} className={`rounded-full px-4 py-1.5 text-xs font-medium cursor-pointer ${revisar === id ? 'bg-[#e07a5f] text-white shadow-xs' : 'text-neutral-600 hover:text-[#1c2026]'}`}>{rotulo}</button>
            ))}
          </div>
          {revisar === 'horas' ? (
            <FaturamentoRevisao sessao={sessao} onAbrirCaso={onAbrirCaso} onAviso={avisar} onErro={falhar} />
          ) : (
            <RevisaoDespesas sessao={sessao} onAbrirCaso={onAbrirCaso} onAviso={avisar} onErro={falhar} />
          )}
        </div>
      )}
      {aba === 'faturas' && podeFaturar(sessao) && (
        <FaturamentoFaturas
          onAbrirCaso={onAbrirCaso}
          onIrRevisao={(oque = 'horas') => { if (podeRevisar(sessao)) { setRevisar(oque); setAba('revisao'); } }}
          onAviso={avisar}
          onErro={falhar}
        />
      )}
      {aba === 'configuracao' && podeGerirCobranca(sessao) && (
        <FaturamentoConfig sessao={sessao} onAviso={avisar} onErro={falhar} />
      )}
    </div>
  );
}
