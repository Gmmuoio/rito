import { useState, type FormEvent } from 'react';
import { ArrowRight, ShieldCheck, Scale, Clock } from 'lucide-react';
import { authApi, ErroApi, type SessaoRito } from '../lib/api';

interface Props {
  onAutenticado: (sessao: SessaoRito) => void;
}

export function TelaAuth({ onAutenticado }: Props) {
  const [modo, setModo] = useState<'entrar' | 'cadastro'>('entrar');
  const [escritorio, setEscritorio] = useState('');
  const [nome, setNome] = useState('');
  const [oab, setOab] = useState('');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setCarregando(true);
    try {
      const sessao =
        modo === 'entrar'
          ? await authApi.entrar(email, senha)
          : await authApi.cadastro({
              escritorio,
              nome,
              email,
              senha,
              oab: oab.trim() || undefined,
            });
      onAutenticado(sessao);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Falha ao autenticar.');
    } finally {
      setCarregando(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 md:p-8 bg-[#f6f5f2]">
      <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-12 rounded-[28px] bg-white border border-black/[0.06] shadow-sm overflow-hidden">
        {/* Painel editorial à esquerda */}
        <div className="md:col-span-5 bg-[#1c2026] text-white p-8 flex flex-col justify-between relative overflow-hidden">
          <div
            className="pointer-events-none absolute -bottom-24 -right-24 w-72 h-72 rounded-full opacity-25 blur-3xl"
            style={{ background: 'radial-gradient(circle, #e07a5f 0%, transparent 70%)' }}
          />
          <div>
            <div className="flex items-center gap-3">
              <img src="/favicon.svg" alt="Rito" className="w-10 h-10 rounded-xl shadow-sm" />
              <span className="font-marca text-2xl font-semibold tracking-tight">rito</span>
            </div>
            <h1 className="mt-8 text-2xl font-semibold leading-snug tracking-tight">
              O escritório em ordem, sem perder um prazo.
            </h1>
            <p className="mt-3 text-sm text-neutral-300 leading-relaxed">
              Radar diário de urgências, monitoramento oficial pelo DataJud e DJEN, clientes e prazos com isolamento por escritório.
            </p>
          </div>

          <div className="mt-8 space-y-3 text-xs text-neutral-300">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-full bg-white/10 flex items-center justify-center text-[#e07a5f]">
                <Scale className="w-3.5 h-3.5" />
              </span>
              <span>APIs oficiais do CNJ (DataJud e DJEN)</span>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-full bg-white/10 flex items-center justify-center text-[#e07a5f]">
                <ShieldCheck className="w-3.5 h-3.5" />
              </span>
              <span>Isolamento por escritório no banco (RLS)</span>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-full bg-white/10 flex items-center justify-center text-[#e07a5f]">
                <Clock className="w-3.5 h-3.5" />
              </span>
              <span>Controle de prazos com alerta no Radar</span>
            </div>
          </div>
        </div>

        {/* Formulário à direita */}
        <div className="md:col-span-7 p-8 md:p-10 flex flex-col justify-center">
          <div className="inline-grid grid-cols-2 gap-1 p-1 rounded-full bg-[#f3f1ec] mb-7 text-sm font-medium">
            <button
              type="button"
              onClick={() => {
                setModo('entrar');
                setErro(null);
              }}
              className={`py-2 px-4 rounded-full transition cursor-pointer ${
                modo === 'entrar' ? 'bg-[#1c2026] text-white shadow-xs' : 'text-neutral-600 hover:text-[#1c2026]'
              }`}
            >
              Entrar
            </button>
            <button
              type="button"
              onClick={() => {
                setModo('cadastro');
                setErro(null);
              }}
              className={`py-2 px-4 rounded-full transition cursor-pointer ${
                modo === 'cadastro' ? 'bg-[#1c2026] text-white shadow-xs' : 'text-neutral-600 hover:text-[#1c2026]'
              }`}
            >
              Criar escritório
            </button>
          </div>

          <form onSubmit={enviar} className="space-y-4">
            {modo === 'cadastro' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1.5" htmlFor="escritorio">
                    Nome do escritório
                  </label>
                  <input
                    id="escritorio"
                    required
                    value={escritorio}
                    onChange={(e) => setEscritorio(e.target.value)}
                    placeholder="Ex.: Nogueira & Vasconcelos Advocacia"
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-4 py-2.5 text-sm focus:outline-none focus:bg-white focus:border-[#e07a5f] transition"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 mb-1.5" htmlFor="nome">
                      Seu nome
                    </label>
                    <input
                      id="nome"
                      required
                      value={nome}
                      onChange={(e) => setNome(e.target.value)}
                      placeholder="Nome completo"
                      className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-4 py-2.5 text-sm focus:outline-none focus:bg-white focus:border-[#e07a5f] transition"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 mb-1.5" htmlFor="oab">
                      OAB (opcional)
                    </label>
                    <input
                      id="oab"
                      value={oab}
                      onChange={(e) => setOab(e.target.value)}
                      placeholder="123456/SP"
                      className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-4 py-2.5 text-sm focus:outline-none focus:bg-white focus:border-[#e07a5f] transition"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-neutral-600 mb-1.5" htmlFor="email">
                E-mail
              </label>
              <input
                id="email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="voce@escritorio.test"
                className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-4 py-2.5 text-sm focus:outline-none focus:bg-white focus:border-[#e07a5f] transition"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-600 mb-1.5" htmlFor="senha">
                Senha
              </label>
              <input
                id="senha"
                type="password"
                required
                minLength={8}
                autoComplete={modo === 'entrar' ? 'current-password' : 'new-password'}
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                placeholder="Mínimo 8 caracteres (letras e números)"
                className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-4 py-2.5 text-sm focus:outline-none focus:bg-white focus:border-[#e07a5f] transition"
              />
            </div>

            {erro && (
              <div
                role="alert"
                className="rounded-2xl bg-red-50 border border-red-200/80 px-4 py-3 text-sm text-red-700"
              >
                {erro}
              </div>
            )}

            <button
              type="submit"
              disabled={carregando}
              className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white font-medium py-3 text-sm transition disabled:opacity-60 cursor-pointer shadow-xs"
            >
              {carregando
                ? 'Conectando...'
                : modo === 'entrar'
                  ? 'Entrar no painel'
                  : 'Criar conta do escritório'}
              {!carregando && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          <p className="mt-6 text-xs text-neutral-400 text-center">
            Ambiente local conectado em <code className="bg-neutral-100 px-1.5 py-0.5 rounded text-neutral-600">/api</code> · Use apenas dados fictícios.
          </p>
        </div>
      </div>
    </div>
  );
}
