<p align="center"><img src="marca/simbolo.svg" width="96" alt="Rito"></p>

<h1 align="center">Rito</h1>

<p align="center"><b>O sistema aberto para escritórios de advocacia.</b><br>
Prazos, processos, clientes, WhatsApp, agenda e financeiro num lugar só, com o site do escritório junto.</p>

<p align="center"><img src="painel/previas/01-radar.jpg" width="900" alt="Radar do Rito"></p>

O Rito nasceu de um desafio lançado no X: um sprint de 48 horas, em grupo e em público.
É de graça e o código está todo aqui.

## O que ele faz

- **Radar:** o dia do escritório numa tela: prazos, audiências, intimações a ler, andamentos novos e o que está atrasado.
- **Processos:** acompanhamento pelo DataJud (CNJ), intimações do DJEN, prazos contados com o calendário forense de cada tribunal, cronograma do processo e acesso ao PJe pelo MNI.
- **Peças e petições:** editor de peças, modelos, legislação e jurisprudência, conferência de citações.
- **Clientes:** ficha completa, CPF/CNPJ validados (inclusive o CNPJ alfanumérico), leads e campanhas.
- **WhatsApp:** caixa de atendimento por setores, vários números, fila, notas internas e respostas com IA (opcional).
- **Agenda:** semana em grade de horas, audiências, perícias e lembretes ao cliente.
- **Financeiro:** contratos e recebimentos, horas, despesas, faturas e relatórios.
- **Equipe:** cargos com permissão por módulo, chat da equipe e notificações.
- **Site do escritório:** landing pronta dentro das regras da OAB (Provimento 205/2021), editada pelo painel (textos, contatos e fotos).
- **Segurança:** cada escritório isolado no banco (Row Level Security), auditoria, LGPD, backup cifrado e bateria de testes de ataque.

## Telas

| | |
| --- | --- |
| <img src="painel/previas/07-entrada.jpg" alt="Entrada"> | <img src="painel/previas/02-processos.jpg" alt="Processos"> |
| <img src="painel/previas/04-whatsapp.jpg" alt="WhatsApp"> | <img src="painel/previas/05-agenda.jpg" alt="Agenda"> |
| <img src="painel/previas/03-clientes.jpg" alt="Clientes"> | <img src="painel/previas/06-financeiro.jpg" alt="Financeiro"> |

## Rodar no seu computador

Precisa só do **Node.js 22.13+**. Não precisa instalar PostgreSQL nem Docker: a `api/` traz um banco local em arquivo.

```sh
git clone https://github.com/matheusmongarde/rito.git
cd rito/api && npm ci && cp .env.example .env
npm run banco-local        # terminal 1
npm start                  # terminal 2 (API em http://127.0.0.1:3000)
cd ../painel && npm ci && npm run dev   # terminal 3 (painel em http://127.0.0.1:5173)
```

Na primeira vez, o painel abre o passo a passo para criar o escritório. O guia completo, com o `.env` e os erros comuns,
está em [`painel/README.md`](painel/README.md).

## Como está organizado

- **[`api/`](api/README.md):** backend em Node.js 22 + PostgreSQL com RLS, sem framework. Migrações rodam sozinhas ao subir.
- **[`painel/`](painel/README.md):** React 19 + TypeScript + Vite + Tailwind CSS v4.
- **[`landing/`](landing/README.md):** site estático do escritório, com formulário ligado à `api/` e política de privacidade.
- **[`marca/`](marca/README.md):** símbolo, mascote e cores.

## Quem fez o Rito

[@ulyssesvercosa](https://x.com/ulyssesvercosa) ·
[@_Anderson_kl](https://x.com/_Anderson_kl) ·
[@FelipeMolenda](https://x.com/FelipeMolenda) ·
[@euyuriadriel](https://x.com/euyuriadriel) ·
[@lucashfelix47](https://x.com/lucashfelix47) ·
[@Rakiidan](https://x.com/Rakiidan) ·
[@cavalcareadv](https://x.com/cavalcareadv) ·
[@luizhfr9](https://x.com/luizhfr9) ·
[@alcymarjunior](https://x.com/alcymarjunior)

Criado por [@mongarde_](https://x.com/mongarde_). Quer mais projetos como esse? Me siga no X.

Projetos, APIs, fontes e fotos usados estão em [CREDITOS.md](CREDITOS.md).

## Contribuir e segurança

Quer ajudar? Leia o [CONTRIBUTING.md](CONTRIBUTING.md). Achou uma falha de segurança? Não abra issue pública:
siga o [SECURITY.md](SECURITY.md). Combinados de convivência em [CODIGO-DE-CONDUTA.md](CODIGO-DE-CONDUTA.md).

## Licença

[MIT](LICENSE): pode usar, copiar, modificar e distribuir, inclusive comercialmente, mantendo o aviso de copyright.
