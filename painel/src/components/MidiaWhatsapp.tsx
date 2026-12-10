import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import type { WaMidia } from '../lib/api-atendimento';

// Mídia nas conversas do WhatsApp: como aparece na conversa, gravação de áudio no navegador e leitura do arquivo.

export const urlDaMidia = (id: number) => `/api/whatsapp/midias/${id}`;
const tamanhoTexto = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

// o texto "[áudio]", "[imagem]"... é só o rótulo da mídia: não repete na bolha
export const ehRotuloDeMidia = (t: string) => /^\[(áudio|imagem|vídeo|documento)\]/.test(t);

export function MidiaNaMensagem({ midia, clara }: { midia: WaMidia; clara: boolean }) {
  const url = urlDaMidia(midia.id);
  if (midia.tipo === 'imagem') {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="block mb-1">
        <img src={url} alt={midia.nome} loading="lazy" className="max-h-64 max-w-full rounded-xl object-contain bg-white/10" />
      </a>
    );
  }
  if (midia.tipo === 'audio') return <audio controls preload="metadata" src={url} className="mb-1 h-10 w-64 max-w-full" />;
  if (midia.tipo === 'video') return <video controls preload="metadata" src={url} className="mb-1 max-h-64 max-w-full rounded-xl" />;
  return (
    <a
      href={url}
      className={`mb-1 flex items-center gap-2 rounded-xl px-3 py-2 text-xs ${clara ? 'bg-[#f6f5f2] text-[#1c2026]' : 'bg-white/10 text-white'}`}
    >
      <FileText className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{midia.nome}</span>
      <span className="shrink-0 opacity-70">{tamanhoTexto(midia.tamanho)}</span>
      <Download className="h-3.5 w-3.5 shrink-0" />
    </a>
  );
}

export function paraBase64(arquivo: Blob): Promise<string> {
  return new Promise((ok, erro) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] || '');
    r.onerror = () => erro(new Error('Não foi possível ler o arquivo.'));
    r.readAsDataURL(arquivo);
  });
}

// formato da gravação: OGG/Opus quando o navegador grava assim (Firefox); senão WebM/Opus (Chrome/Edge), que o
// servidor converte para OGG/Opus, o formato da mensagem de voz do WhatsApp
function formatoGravacao() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const t of ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus']) if (MediaRecorder.isTypeSupported(t)) return t;
  return null;
}

export type EstadoGravacao = 'parado' | 'gravando' | 'pronto';
const MAX_SEGUNDOS = 15 * 60;

export function useGravadorAudio(onErro: (msg: string) => void) {
  const [estado, setEstado] = useState<EstadoGravacao>('parado');
  const [segundos, setSegundos] = useState(0);
  const [audio, setAudio] = useState<{ blob: Blob; url: string; nome: string } | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const partes = useRef<Blob[]>([]);
  const relogio = useRef<number | null>(null);
  const descartar = useRef(false);

  const pararRelogio = () => { if (relogio.current) window.clearInterval(relogio.current); relogio.current = null; };

  const limpar = useCallback(() => {
    setAudio((a) => { if (a) URL.revokeObjectURL(a.url); return null; });
    setEstado('parado');
    setSegundos(0);
  }, []);

  const iniciar = useCallback(async () => {
    const tipo = formatoGravacao();
    if (!tipo || !navigator.mediaDevices?.getUserMedia) return onErro('Este navegador não grava áudio. Use Chrome, Edge ou Firefox.');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    } catch {
      return onErro('Sem acesso ao microfone. Libere o microfone para este site no navegador.');
    }
    partes.current = [];
    descartar.current = false;
    const r = new MediaRecorder(stream, { mimeType: tipo, audioBitsPerSecond: 32000 });
    r.ondataavailable = (e) => { if (e.data.size) partes.current.push(e.data); };
    r.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      pararRelogio();
      if (descartar.current) { limpar(); return; }
      const blob = new Blob(partes.current, { type: tipo.split(';')[0] });
      setAudio({ blob, url: URL.createObjectURL(blob), nome: `audio.${tipo.includes('ogg') ? 'ogg' : 'webm'}` });
      setEstado('pronto');
    };
    rec.current = r;
    r.start();
    setSegundos(0);
    setEstado('gravando');
    relogio.current = window.setInterval(() => setSegundos((s) => {
      if (s + 1 >= MAX_SEGUNDOS) rec.current?.stop();
      return s + 1;
    }), 1000);
  }, [limpar, onErro]);

  const parar = useCallback(() => { if (rec.current?.state === 'recording') rec.current.stop(); }, []);
  const cancelar = useCallback(() => {
    if (rec.current?.state === 'recording') { descartar.current = true; rec.current.stop(); } else limpar();
  }, [limpar]);

  useEffect(() => () => { pararRelogio(); if (rec.current?.state === 'recording') { descartar.current = true; rec.current.stop(); } }, []);

  return { estado, segundos, audio, iniciar, parar, cancelar, limpar };
}

export const relogioTexto = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
