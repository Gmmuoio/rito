import { useCallback, useEffect, useState } from 'react';
import { Bot, Loader2 } from 'lucide-react';
import { Botao, Pilula } from '../ui/kit';
import { triagemApi, type ConfigTriagem } from '../lib/api-triagem';

// Liga e desliga o assistente que atende os contatos novos do WhatsApp. Vem desligado: só começa a responder
// sozinho quando o escritório aperta "Ligar assistente". Quem não é dono só vê a situação.
export function BotaoAssistente({ onMudou, semSituacao }: { onMudou?: (config: ConfigTriagem) => void; semSituacao?: boolean }) {
  const [config, setConfig] = useState<ConfigTriagem | null>(null);
  const [podeEditar, setPodeEditar] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try { const d = await triagemApi.painel(); setConfig(d.config); setPodeEditar(d.podeEditar); }
    catch { setConfig(null); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  if (!config) return null;
  const ligado = config.ativo;

  if (!podeEditar) {
    return <Pilula tom={ligado ? 'ok' : 'suave'}>{ligado ? `${config.nome} atendendo` : 'Assistente desligado'}</Pilula>;
  }

  async function alternar() {
    if (!config) return;
    setSalvando(true); setErro(null);
    try { const r = await triagemApi.salvar({ ...config, ativo: !ligado }); setConfig(r.config); onMudou?.(r.config); }
    catch { setErro('Não deu para mudar agora.'); }
    finally { setSalvando(false); }
  }

  return (
    <span className="inline-flex items-center gap-2">
      {ligado && !semSituacao && <Pilula tom="ok">{config.nome} atendendo os contatos novos</Pilula>}
      <Botao escuro={!ligado} icone={salvando ? Loader2 : Bot} disabled={salvando} onClick={() => void alternar()}
        title={ligado ? 'Os contatos novos voltam a receber só a mensagem fixa' : 'O assistente passa a atender sozinho quem ainda não é cliente'}>
        {ligado ? 'Desligar assistente' : 'Ligar assistente'}
      </Botao>
      {erro && <span className="text-xs text-rose-700">{erro}</span>}
    </span>
  );
}
