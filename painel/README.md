# Painel do Rito

Frontend enxuto do escritório, construído direto sobre a [`api/`](../api/README.md) (sem Supabase, sem Docker obrigatório).

## Stack (#10)

- **Linguagem:** TypeScript
- **Frontend:** React 19 + Vite + Tailwind CSS v4 + Lucide Icons (tudo MIT)
- **Backend e banco:** [`api/`](../api/README.md) (Node.js 22 + PostgreSQL com RLS)
- **Login:** sessão por cookie `HttpOnly` da própria `api/` (`/api/auth/*` e `/api/eu`)

## Rodar no seu computador em 5 minutos

Pré-requisito: **Node.js 22+**.

1. **Suba o banco local e a API** (veja `api/README.md`):
   ```sh
   cd api
   npm install
   cp .env.example .env
   npm run banco-local   # terminal 1
   npm start             # terminal 2 (sobe em http://127.0.0.1:3000)
   ```
2. **Suba o painel** (terminal 3):
   ```sh
   cd painel
   npm install
   npm run dev           # sobe em http://127.0.0.1:5173 com proxy /api → 127.0.0.1:3000
   ```
3. Abra `http://127.0.0.1:5173`, clique em **Criar escritório** (com dados fictícios!) e entre no Radar.

## Segurança e produção

- **Permissões no menu são só conveniência de interface:** esconder uma aba no front nunca substitui a regra real. Toda permissão por papel e isolamento por escritório é aplicada no servidor e no banco (RLS) pela `api/`.
- **Publicação (origem e cookies):** prefira servir o painel e a `api/` sob a **mesma origem** (ex.: proxy reverso enviando `/api` para o servidor Node). Se ficarem em domínios separados, configure `CORS_ORIGENS` na `api/` e ajuste `COOKIE_SECURE=1` + política `SameSite` compatível com HTTPS (ver issue #11).

## Como contribuir com um módulo da v1

1. Escolha uma issue em aberto na [#35](https://github.com/matheusmongarde/rito/issues/35) (#19 a #25, #30) e comente `"peguei"`.
2. Use o cliente `api()` em `src/lib/api.ts` (já envia cookie de sessão e trata `{ erro }` da API).
3. Crie a tela em `src/pages/` e troque o placeholder correspondente em `src/App.tsx`.
4. Antes de abrir PR, rode:
   ```sh
   npm run build
   ```
5. Respeite os 4 cuidados do README da raiz: nada de dado real nem segredo no código, licenças em `CREDITOS.md`.
