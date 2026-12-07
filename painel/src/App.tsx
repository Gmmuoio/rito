import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import {
  Bell,
  Briefcase,
  CalendarClock,
  FileText,
  LogOut,
  Menu,
  Radar,
  Receipt,
  Search,
  ShieldCheck,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { authApi, radarApi, type SessaoRito } from './lib/api';
import { iniciais, tomAvatar } from './lib/format';
import { TelaAuth } from './components/TelaAuth';
import { RadarInicio, type SecaoDestino } from './components/RadarInicio';
import { PaginaClientes } from './pages/Clientes';
import { PaginaProcessos } from './pages/Processos';
import { PaginaPrazos } from './pages/Prazos';
import { PaginaDocumentos } from './pages/Documentos';
import { PaginaHonorarios } from './pages/Honorarios';
import { PaginaEquipe } from './pages/Equipe';
import { PaginaAuditoria } from './pages/Auditoria';

interface ItemMenu {
  id: SecaoDestino;
  rotulo: string;
  grupo: 'principal' | 'escritorio';
  icone: ComponentType<{ className?: string }>;
  visivel: (s: SessaoRito) => boolean;
}

const MENU: ItemMenu[] = [
  { id: 'radar', rotulo: 'Radar', grupo: 'principal', icone: Radar, visivel: () => true },
  { id: 'prazos', rotulo: 'Prazos', grupo: 'principal', icone: CalendarClock, visivel: (s) => s.permissoes.juridico },
  { id: 'processos', rotulo: 'Processos', grupo: 'principal', icone: Briefcase, visivel: (s) => s.permissoes.juridico },
  { id: 'clientes', rotulo: 'Clientes', grupo: 'principal', icone: Users, visivel: () => true },
  { id: 'documentos', rotulo: 'Documentos', grupo: 'escritorio', icone: FileText, visivel: () => true },
  { id: 'honorarios', rotulo: 'Honorários', grupo: 'escritorio', icone: Receipt, visivel: (s) => s.permissoes.admin },
  { id: 'equipe', rotulo: 'Equipe', grupo: 'escritorio', icone: UserCog, visivel: (s) => s.permissoes.admin },
  { id: 'auditoria', rotulo: 'Auditoria', grupo: 'escritorio', icone: ShieldCheck, visivel: (s) => s.permissoes.admin },
];

export function App() {
  const [sessao, setSessao] = useState<SessaoRito | null>(null);
  const [verificando, setVerificando] = useState(true);
  const [secao, setSecao] = useState<SecaoDestino>('radar');
  const [busca, setBusca] = useState('');
  const [menuAberto, setMenuAberto] = useState(false);
  const [resumo, setResumo] = useState<{
    total: number;
    criticas: number;
    prazos: number;
    leads: number;
  }>({ total: 0, criticas: 0, prazos: 0, leads: 0 });
  const inputBuscaRef = useRef<HTMLInputElement>(null);

  const atualizarResumo = useCallback(() => {
    radarApi
      .resumo()
      .then((r) => {
        setResumo({
          total: r.total || 0,
          criticas: (r.contagem?.critica || 0) + (r.contagem?.alta || 0),
          prazos: r.por_tipo?.prazo || 0,
          leads: r.por_tipo?.lead || 0,
        });
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    authApi
      .eu()
      .then((s) => {
        setSessao(s);
        atualizarResumo();
      })
      .catch(() => setSessao(null))
      .finally(() => setVerificando(false));
  }, [atualizarResumo]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputBuscaRef.current?.focus();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function sair() {
    await authApi.sair().catch(() => {});
    setSessao(null);
    setSecao('radar');
    setBusca('');
  }

  if (verificando) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f6f5f2] text-sm text-neutral-500">
        Carregando painel do Rito...
      </div>
    );
  }

  if (!sessao) {
    return (
      <TelaAuth
        onAutenticado={(s) => {
          setSessao(s);
          atualizarResumo();
        }}
      />
    );
  }

  const itensVisiveis = MENU.filter((item) => item.visivel(sessao));
  const principais = itensVisiveis.filter((i) => i.grupo === 'principal');
  const escritorio = itensVisiveis.filter((i) => i.grupo === 'escritorio');

  function badgePara(id: SecaoDestino): number {
    if (id === 'radar') return resumo.criticas;
    if (id === 'prazos') return resumo.prazos;
    if (id === 'clientes') return resumo.leads;
    return 0;
  }

  return (
    <div className="min-h-screen flex bg-[#f6f5f2] text-[#1c2026]">
      {/* Barra lateral clara flutuante (Ref 1 + Ref 3) */}
      <aside className="hidden md:flex md:flex-col w-60 bg-white border-r border-black/[0.06] shrink-0 sticky top-0 h-screen">
        <div className="px-5 pt-6 pb-5 flex items-center gap-3">
          <img src="/favicon.svg" alt="Rito" className="w-9 h-9 rounded-xl shadow-xs" />
          <div className="min-w-0">
            <div className="font-marca text-xl font-semibold tracking-tight leading-none text-[#1c2026]">
              rito
            </div>
            <div className="text-[11px] text-neutral-400 truncate mt-1">{sessao.conta.nome}</div>
          </div>
        </div>

        <nav className="flex-1 px-3.5 space-y-5 overflow-y-auto" aria-label="Navegação principal">
          <div className="space-y-1">
            <div className="px-3 pb-1 text-[11px] font-medium text-neutral-400">Principal</div>
            {principais.map((item) => {
              const Icone = item.icone;
              const ativo = secao === item.id;
              const badge = badgePara(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSecao(item.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-full text-[13px] font-medium transition cursor-pointer ${
                    ativo
                      ? 'bg-[#1c2026] text-white shadow-xs'
                      : 'text-neutral-600 hover:bg-[#f6f5f2] hover:text-[#1c2026]'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icone className="w-4 h-4 shrink-0" />
                    {item.rotulo}
                  </span>
                  {badge > 0 && (
                    <span
                      className={`min-w-[20px] text-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                        ativo ? 'bg-[#e07a5f] text-white' : 'bg-[#fde5dd] text-[#b54e35]'
                      }`}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="space-y-1">
            <div className="px-3 pb-1 text-[11px] font-medium text-neutral-400">Escritório</div>
            {escritorio.map((item) => {
              const Icone = item.icone;
              const ativo = secao === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSecao(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-full text-[13px] font-medium transition cursor-pointer ${
                    ativo
                      ? 'bg-[#1c2026] text-white shadow-xs'
                      : 'text-neutral-600 hover:bg-[#f6f5f2] hover:text-[#1c2026]'
                  }`}
                >
                  <Icone className="w-4 h-4 shrink-0" />
                  {item.rotulo}
                </button>
              );
            })}
          </div>
        </nav>

        <div className="p-4 border-t border-black/[0.06]">
          <button
            type="button"
            onClick={() => void sair()}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-full text-xs font-medium text-neutral-500 hover:bg-[#f6f5f2] hover:text-[#1c2026] transition cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sair da conta
          </button>
        </div>
      </aside>

      {/* Área principal */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Topbar limpa estilo Ref 1 + Ref 2 */}
        <header className="sticky top-0 z-20 bg-[#f6f5f2]/90 backdrop-blur-md border-b border-black/[0.05] px-4 md:px-8 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-1 max-w-md">
            <button
              type="button"
              onClick={() => setMenuAberto((v) => !v)}
              aria-label="Abrir menu"
              className="md:hidden p-2 rounded-xl bg-white border border-black/[0.07] cursor-pointer"
            >
              {menuAberto ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>

            <div className="relative flex-1">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={inputBuscaRef}
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar cliente, processo CNJ ou prazo..."
                className="w-full rounded-full bg-white border border-black/[0.07] pl-10 pr-12 py-2 text-xs text-[#1c2026] placeholder:text-neutral-400 focus:outline-none focus:border-[#e07a5f] transition"
              />
              {busca ? (
                <button
                  type="button"
                  onClick={() => setBusca('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : (
                <span className="hidden sm:inline-block absolute right-3 top-1/2 -translate-y-1/2 rounded-md bg-[#f3f1ec] px-1.5 py-0.5 text-[10px] font-medium text-neutral-500">
                  ⌘K
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setSecao('radar')}
              title="Urgências no Radar"
              className="relative w-9 h-9 rounded-full bg-white border border-black/[0.07] flex items-center justify-center text-neutral-600 hover:border-[#e07a5f] transition cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {resumo.criticas > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#e07a5f]" />
              )}
            </button>

            <div className="flex items-center gap-2.5 rounded-full bg-white border border-black/[0.07] pl-1.5 pr-3.5 py-1">
              <span
                className={`w-7 h-7 rounded-full text-[11px] font-semibold flex items-center justify-center ${tomAvatar(sessao.usuario.nome)}`}
              >
                {iniciais(sessao.usuario.nome)}
              </span>
              <div className="hidden sm:block text-left leading-tight">
                <div className="text-xs font-semibold text-[#1c2026]">{sessao.usuario.nome}</div>
                <div className="text-[10px] text-neutral-400">{sessao.usuario.papel_rotulo}</div>
              </div>
            </div>
          </div>
        </header>

        {/* Menu mobile */}
        {menuAberto && (
          <div className="md:hidden bg-white border-b border-black/[0.06] px-4 py-3 space-y-1">
            {itensVisiveis.map((item) => {
              const Icone = item.icone;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSecao(item.id);
                    setMenuAberto(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-full text-sm font-medium cursor-pointer ${
                    secao === item.id ? 'bg-[#1c2026] text-white' : 'text-neutral-600'
                  }`}
                >
                  <Icone className="w-4 h-4" />
                  {item.rotulo}
                </button>
              );
            })}
          </div>
        )}

        {/* Conteúdo da página */}
        <main className="flex-1 p-4 md:p-8 max-w-[1320px] w-full mx-auto">
          {secao === 'radar' && (
            <RadarInicio
              sessao={sessao}
              buscaGlobal={busca}
              onIrPara={setSecao}
              onAtualizarResumo={atualizarResumo}
            />
          )}
          {secao === 'prazos' && (
            <PaginaPrazos
              sessao={sessao}
              buscaGlobal={busca}
              onAtualizarResumo={atualizarResumo}
            />
          )}
          {secao === 'processos' && (
            <PaginaProcessos
              sessao={sessao}
              buscaGlobal={busca}
              onAtualizarResumo={atualizarResumo}
            />
          )}
          {secao === 'clientes' && (
            <PaginaClientes sessao={sessao} buscaGlobal={busca} onAtualizarResumo={atualizarResumo} />
          )}
          {secao === 'documentos' && <PaginaDocumentos />}
          {secao === 'honorarios' && <PaginaHonorarios />}
          {secao === 'equipe' && <PaginaEquipe />}
          {secao === 'auditoria' && <PaginaAuditoria />}
        </main>
      </div>
    </div>
  );
}

export default App;
