# Painel do Rito

Frontend enxuto do escritório, construído direto sobre a [`api/`](../api/README.md) (sem Supabase, sem Docker obrigatório).

## Stack (#10)

- **Linguagem:** TypeScript
- **Frontend:** React 19 + Vite + Tailwind CSS v4 + Lucide Icons (tudo MIT)
- **Backend e banco:** [`api/`](../api/README.md) (Node.js 22.13+ e PostgreSQL com RLS)
- **Login:** sessão por cookie `HttpOnly` da própria `api/` (`/api/auth/*` e `/api/eu`)

## Pré-requisitos

- **Node.js 22.13+** (inclui `npm`)
- **Git**

> Não é necessário instalar PostgreSQL nem Docker para rodar localmente: a `api/` inclui um banco em arquivo (`PGlite`).

## Rodar no seu computador em 5 minutos

### 1. Clone o repositório e instale as dependências

```sh
git clone https://github.com/matheusmongarde/rito.git
cd rito
```

Instale os pacotes usando `npm ci` (usa os `package-lock.json` do projeto e evita variação de versões):

```sh
cd api
npm ci
cd ../painel
npm ci
cd ..
```

*(O `cd ..` ao final volta para a raiz do projeto para o próximo passo. No Windows PowerShell, se `npm` der erro de política de execução, veja [Erros comuns e como resolver](#erros-comuns-e-como-resolver).)*

### 2. Configure o `.env` da API

Copie o arquivo de exemplo dentro de `api/`:

- **Linux / macOS / Git Bash:** `cp api/.env.example api/.env`
- **Windows PowerShell:** `Copy-Item api/.env.example api/.env`

Abra `api/.env` e preencha estas 3 linhas para usar o banco local:

```ini
DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres?sslmode=disable
DB_PAPEL=rito_app
PG_MAX_CONEXOES=1
```

> Opcional: se for testar buscas reais no DataJud, preencha também `DATAJUD_API_KEY` (chave pública na wiki do CNJ). Sem ela, o painel e os demais módulos continuam funcionando normalmente.

### 3. Suba banco, API e painel (3 terminais)

- **Terminal 1 — Banco local (`api/`):**
  ```sh
  cd api
  npm run banco-local
  ```
  Aguarde aparecer a mensagem de que o Postgres local está escutando na porta `5433`.

- **Terminal 2 — API (`api/`):**
  ```sh
  cd api
  npm start
  ```
  As migrações rodam automaticamente na inicialização e a API sobe em `http://127.0.0.1:3000`.

- **Terminal 3 — Painel (`painel/`):**
  ```sh
  cd painel
  npm run dev
  ```
  O painel sobe em `http://127.0.0.1:5173` com proxy `/api` → `http://127.0.0.1:3000`.

### 4. Crie um escritório de teste (dados fictícios / seed)

1. Abra `http://127.0.0.1:5173`, clique em **Criar escritório** (sempre com dados fictícios!) e entre no Radar.
2. Opcional (popular com massa de teste): com a API rodando fora de produção, abra `http://127.0.0.1:3000/` (HUD de teste da API) e clique em **Popular com dados fictícios** para gerar cliente, tarefa, prazo, lead e documento pendente de exemplo (não cria processo nem movimentação). *(O script `npm run seed` via CLI acompanha a issue #32 / PR #51.)*

## Erros comuns e como resolver

- **Windows PowerShell bloqueando `npm` ou recusando `&&`:**  
  No Windows PowerShell 5.1, `&&` não é suportado — rode um comando por linha (ou use `;`). Se aparecer erro em `npm.ps1`, use `npm.cmd` no lugar de `npm` (ex.: `npm.cmd ci`, `npm.cmd run banco-local`, `npm.cmd start`, `npm.cmd run dev`), ou rode pelo Git Bash / Prompt de Comando (`cmd`).
- **`ECONNREFUSED 127.0.0.1:5433` ou API não conecta ao banco:**  
  Confirme se o Terminal 1 (`npm run banco-local`) já terminou de subir antes de rodar `npm start`, e se `DATABASE_URL`, `DB_PAPEL=rito_app` e `PG_MAX_CONEXOES=1` estão preenchidos em `api/.env`.
- **`npm 12` recusando pacotes (`Fetching packages of type "remote" have been disabled`):**  
  Use `npm ci` (os `package-lock.json` do projeto resolvem 100% dos pacotes pelo registro oficial do npm).
- **Rodando em Docker / Dev Container (não abre no navegador do host):**  
  Por padrão, API e Vite escutam só em `127.0.0.1`. Dentro de container, suba a API com `HOST=0.0.0.0` e o painel com `npm run dev -- --host 0.0.0.0` (mantendo as portas publicadas apenas em `127.0.0.1` do host).
- **Erro ao chamar `/api` no painel:**  
  Confira se a API está de pé em `http://127.0.0.1:3000`. Se usar outra porta na API, copie `painel/.env.example` para `painel/.env` e ajuste `VITE_API_TARGET`.

## Segurança e produção

- **Permissões no menu são só conveniência de interface:** esconder uma aba no front nunca substitui a regra real. Toda permissão por papel e isolamento por escritório é aplicada no servidor e no banco (RLS) pela `api/`.
- **Publicação (origem e cookies):** prefira servir o painel e a `api/` sob a **mesma origem** (ex.: proxy reverso enviando `/api` para o servidor Node). Se ficarem em domínios separados, configure `CORS_ORIGENS` na `api/` e ajuste `COOKIE_SECURE=1` + política `SameSite` compatível com HTTPS (ver issue #11).

## Como contribuir

1. Escolha uma issue em aberto na [#35](https://github.com/matheusmongarde/rito/issues/35) e comente `"peguei"`.
2. Use o cliente `api()` em `src/lib/api.ts` (já envia cookie de sessão e trata `{ erro }` da API) e siga as páginas existentes em `src/pages/` e `src/App.tsx`.
3. Antes de abrir PR, valide tipos, build e testes da API:
   ```sh
   cd painel && npm run build
   cd ../api && npm test
   ```
4. Respeite os 4 cuidados do README da raiz: nada de dado real nem segredo no código, licenças em [`CREDITOS.md`](../CREDITOS.md).
