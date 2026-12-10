import { iniciais, tomAvatar } from '../lib/format';

/** foto da pessoa, ou as iniciais quando não tem foto */
export function Avatar({ nome, foto, tamanho = 32, className = '' }: { nome: string; foto?: string | null; tamanho?: number; className?: string }) {
  const estilo = { width: tamanho, height: tamanho, fontSize: Math.max(10, Math.round(tamanho * 0.34)) };
  if (foto) return <img src={foto} alt="" style={estilo} className={`rounded-full object-cover shrink-0 ${className}`} />;
  return (
    <span style={estilo} className={`rounded-full font-semibold flex items-center justify-center shrink-0 ${tomAvatar(nome)} ${className}`}>
      {iniciais(nome)}
    </span>
  );
}

/** reduz a imagem escolhida para um quadrado de até 256 px (corta o centro) e devolve como data URL JPEG */
export async function prepararFoto(arquivo: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif|heic|heif|avif)$/.test(arquivo.type)) throw new Error('Escolha uma imagem (PNG, JPG ou WebP).');
  if (arquivo.size > 15 * 1024 * 1024) throw new Error('Imagem grande demais (até 15 MB).');
  const url = URL.createObjectURL(arquivo);
  try {
    const img = await new Promise<HTMLImageElement>((ok, erro) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => erro(new Error('Não deu para abrir essa imagem.'));
      i.src = url;
    });
    const lado = Math.min(img.naturalWidth, img.naturalHeight);
    const alvo = Math.min(256, lado);
    const c = document.createElement('canvas');
    c.width = alvo;
    c.height = alvo;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Não deu para preparar a imagem.');
    ctx.drawImage(img, (img.naturalWidth - lado) / 2, (img.naturalHeight - lado) / 2, lado, lado, 0, 0, alvo, alvo);
    return c.toDataURL('image/jpeg', 0.86);
  } finally {
    URL.revokeObjectURL(url);
  }
}
