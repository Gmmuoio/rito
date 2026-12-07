import { useEffect, useState, type ComponentType } from 'react';
import {
  Briefcase,
  CalendarClock,
  FileText,
  LogOut,
  Menu,
  Radar,
  Receipt,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { authApi, type SessaoRito } from './lib/api';
import { TelaAuth } from './components/TelaAuth';
import { RadarInicio } from './components/RadarInicio';
import { ModuloEmConstrucao } from './components/ModuloEmConstrucao';

type SecaoId = 'radar' | 'clientes' | 'processos' | 'prazos' | 'documentos' | 'honorarios' | 'equipe';

interface ItemMenu {
  id: SecaoId;
  rotulo: string;
  icone: ComponentType<{ className?: string }>;
  visivel: (s: SessaoRito) => boolean;
}

const MENU: ItemMenu[] = [
  { id: 'radar', rotulo: 'Radar', icone: Radar, visivel: () => true },
  { id: 'clientes', rotulo: 'Clientes', icone: Users, visivel: () => true },
  { id: 'processos', rotulo: 'Processos', icone: Briefcase, visivel: (s) => s.permissoes.juridico },
  { id: 'prazos', rotulo: 'Prazos', icone: CalendarClock, visivel: (s) => s.permissoes.juridico },
  { id: 'documentos', rotulo: 'Documentos', icone: FileText, visivel: () => true },
  { id: 'honorarios', rotulo: 'Honorários', icone: Receipt, visivel: (s) => s.permissoes.admin },
  { id: 'equipe', rotulo: 'Equipe', icone: UserCog, visivel: (s) => s.permissoes.admin },
];

export function App() {
  const [sessao, setSessao] = useState<SessaoRito | null>(null);
  const [verificando, setVerificando] = useState(true);
  const [secao, setSecao] = useState<SecaoId>('radar');
  const [menuAberto, setMenuAberto] = useState(false);

  useEffect(() => {
    authApi
      .eu()
      .then((s) => setSessao(s))
      .catch(() => setSessao(null))
      .finally(() => setVerificando(false));
  }, []);

  async function sair() {
    await authApi.sair().catch(() => {});
    setSessao(null);
    setSecao('radar');
  }

  if (verificando) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f7f5f2] text-sm text-neutral-500">
        Carregando painel...
      </div>
    );
  }

  if (!sessao) {
    return <TelaAuth onAutenticado={setSessao} />;
  }

  const itensVisiveis = MENU.filter((item) => item.visivel(sessao));

  return (
    <div className="min-h-screen flex bg-[#f7f5f2]">
      {/* Barra lateral desktop */}
      <aside className="hidden md:flex md:flex-col w-64 bg-[#1c2026] text-neutral-100 shrink-0">
        <div className="p-5 flex items-center gap-3 border-b border-white/10">
          <img src="/favicon.svg" alt="Rito" className="w-9 h-9 rounded-lg" />
          <div className="min-w-0">
            <div className="font-semibold tracking-tight leading-none">rito</div>
            <div className="text-xs text-neutral-400 truncate mt-1">{sessao.conta.nome}</div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1" aria-label="Navegação principal">
          {itensVisiveis.map((item) => {
            const Icone = item.icone;
            const ativo = secao === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSecao(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition cursor-pointer ${
                  ativo
                    ? 'bg-[#e07a5f] text-white'
                    : 'text-neutral-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icone className="w-4 h-4 shrink-0" />
                {item.rotulo}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-3">
          <div className="text-xs">
            <div className="font-medium text-white truncate">{sessao.usuario.nome}</div>
            <div className="text-neutral-400 truncate">{sessao.usuario.papel_rotulo}</div>
          </div>
          <button
            type="button"
            onClick={() => void sair()}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 px-3 py-2 text-xs font-medium text-neutral-200 hover:bg-white/10 transition cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sair
          </button>
        </div>
      </aside>

      {/* Conteúdo */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="md:hidden flex items-center justify-between px-4 py-3 bg-[#1c2026] text-white">
          <div className="flex items-center gap-2.5">
            <img src="/favicon.svg" alt="Rito" className="w-7 h-7 rounded-lg" />
            <span className="font-semibold">rito</span>
            <span className="text-xs text-neutral-400 truncate max-w-[160px]">{sessao.conta.nome}</span>
          </div>
          <button
            type="button"
            onClick={() => setMenuAberto((v) => !v)}
            aria-label="Abrir menu"
            className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
          >
            {menuAberto ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </header>

        {menuAberto && (
          <div className="md:hidden bg-[#1c2026] text-white px-3 pb-4 space-y-1 border-t border-white/10">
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
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium cursor-pointer ${
                    secao === item.id ? 'bg-[#e07a5f] text-white' : 'text-neutral-300'
                  }`}
                >
                  <Icone className="w-4 h-4" />
                  {item.rotulo}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => void sair()}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-neutral-300 border-t border-white/10 mt-2 pt-3 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              Sair
            </button>
          </div>
        )}

        <main className="flex-1 p-5 md:p-8 max-w-5xl w-full mx-auto">
          {secao === 'radar' && <RadarInicio />}

          {secao === 'clientes' && (
            <ModuloEmConstrucao
              titulo="Clientes e Leads"
              issue="#20"
              descricao="Cadastro, busca por nome/CPF/CNPJ/telefone, conversão de contatos vindos da landing (leads) e ficha completa do cliente."
              rotasApi={[
                'GET /api/clientes?busca=',
                'POST /api/clientes · GET/PATCH /api/clientes/:id',
                'GET /api/leads · POST /api/leads/:id/cliente',
              ]}
              arquivoSugerido="src/pages/Clientes.tsx"
            />
          )}

          {secao === 'processos' && (
            <ModuloEmConstrucao
              titulo="Processos e DataJud"
              issue="#21 / #22"
              descricao="Cadastro pelo número CNJ com validação de dígito verificador, descoberta do tribunal e sincronização automática de andamentos pelo DataJud."
              rotasApi={[
                'GET /api/processos · POST /api/processos',
                'GET /api/processos/:id · POST /api/processos/:id/sincronizar',
                'GET /api/processos/:id/movimentacoes',
              ]}
              arquivoSugerido="src/pages/Processos.tsx"
            />
          )}

          {secao === 'prazos' && (
            <ModuloEmConstrucao
              titulo="Prazos com alerta"
              issue="#23"
              descricao="Lista de prazos de hoje, da semana e atrasados, criação ligada ao processo e marcação como cumprido."
              rotasApi={[
                'GET /api/prazos · POST /api/prazos',
                'POST /api/prazos/:id/cumprir · POST /api/prazos/:id/adiar',
              ]}
              arquivoSugerido="src/pages/Prazos.tsx"
            />
          )}

          {secao === 'documentos' && (
            <ModuloEmConstrucao
              titulo="Documentos do cliente e do processo"
              issue="#24"
              descricao="Upload privado ligado ao cliente/processo, download autenticado e adendos imutáveis (documento assinado nunca é sobrescrito)."
              rotasApi={[
                'GET/POST /api/documentos-pendentes (já disponível)',
                'Rotas de upload/adendo privado a definir na issue #24',
              ]}
              arquivoSugerido="src/pages/Documentos.tsx"
            />
          )}

          {secao === 'honorarios' && (
            <ModuloEmConstrucao
              titulo="Honorários"
              issue="#25"
              descricao="Controle do combinado (fixo, parcelas ou êxito), lançamento de pagamentos recebidos e visão de em aberto/atrasado (restrito ao dono na v1)."
              rotasApi={['Rotas de honorários e pagamentos a criar em api/ na issue #25']}
              arquivoSugerido="src/pages/Honorarios.tsx"
            />
          )}

          {secao === 'equipe' && (
            <ModuloEmConstrucao
              titulo="Equipe e permissões"
              issue="#19"
              descricao="Cadastro e convite de advogados, estagiários e secretaria, definição de papéis e quais processos cada pessoa pode ver."
              rotasApi={[
                'GET /api/equipe · POST /api/equipe',
                'PATCH /api/equipe/:id · GET/PUT /api/equipe/:id/processos',
              ]}
              arquivoSugerido="src/pages/Equipe.tsx"
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
