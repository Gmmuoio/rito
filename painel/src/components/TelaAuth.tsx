import { useState, type FormEvent } from 'react';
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
    <div className="min-h-screen flex items-center justify-center p-4 bg-[#f7f5f2]">
      <div className="w-full max-w-md rounded-2xl bg-white border border-black/10 shadow-sm p-8">
        <div className="flex items-center gap-3 mb-6">
          <img src="/favicon.svg" alt="Rito" className="w-10 h-10 rounded-xl" />
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-[#1c2026]">rito</h1>
            <p className="text-xs text-neutral-500">Painel do escritório · v1 em construção</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-neutral-100 mb-6 text-sm font-medium">
          <button
            type="button"
            onClick={() => {
              setModo('entrar');
              setErro(null);
            }}
            className={`py-2 rounded-lg transition cursor-pointer ${
              modo === 'entrar' ? 'bg-white text-[#1c2026] shadow-xs' : 'text-neutral-600'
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
            className={`py-2 rounded-lg transition cursor-pointer ${
              modo === 'cadastro' ? 'bg-white text-[#1c2026] shadow-xs' : 'text-neutral-600'
            }`}
          >
            Criar escritório
          </button>
        </div>

        <form onSubmit={enviar} className="space-y-4">
          {modo === 'cadastro' && (
            <>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1" htmlFor="escritorio">
                  Nome do escritório
                </label>
                <input
                  id="escritorio"
                  required
                  value={escritorio}
                  onChange={(e) => setEscritorio(e.target.value)}
                  placeholder="Ex.: Advocacia Exemplo"
                  className="w-full rounded-xl border border-neutral-300 px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#e07a5f]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1" htmlFor="nome">
                    Seu nome
                  </label>
                  <input
                    id="nome"
                    required
                    value={nome}
                    onChange={(e) => setNome(e.target.value)}
                    placeholder="Nome completo"
                    className="w-full rounded-xl border border-neutral-300 px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#e07a5f]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1" htmlFor="oab">
                    OAB (opcional)
                  </label>
                  <input
                    id="oab"
                    value={oab}
                    onChange={(e) => setOab(e.target.value)}
                    placeholder="000000/UF"
                    className="w-full rounded-xl border border-neutral-300 px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#e07a5f]"
                  />
                </div>
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1" htmlFor="email">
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
              className="w-full rounded-xl border border-neutral-300 px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#e07a5f]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1" htmlFor="senha">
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
              className="w-full rounded-xl border border-neutral-300 px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#e07a5f]"
            />
          </div>

          {erro && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-700"
            >
              {erro}
            </div>
          )}

          <button
            type="submit"
            disabled={carregando}
            className="w-full rounded-xl bg-[#1c2026] hover:bg-[#e07a5f] text-white font-medium py-2.5 text-sm transition disabled:opacity-60 cursor-pointer"
          >
            {carregando
              ? 'Conectando...'
              : modo === 'entrar'
                ? 'Entrar no painel'
                : 'Criar conta do escritório'}
          </button>
        </form>

        <p className="mt-6 text-xs text-neutral-500 text-center">
          Conectado à API local em <code className="bg-neutral-100 px-1.5 py-0.5 rounded">/api</code> · Use
          apenas dados fictícios em desenvolvimento.
        </p>
      </div>
    </div>
  );
}
