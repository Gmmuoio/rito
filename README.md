<p align="center"><img src="marca/simbolo.svg" width="96" alt="Rito"></p>

<h1 align="center">Rito</h1>

<p align="center"><b>O sistema aberto para escritórios de advocacia.</b><br>
Prazos, processos, clientes, WhatsApp, agenda e financeiro num lugar só, com o site do escritório junto.</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licen%C3%A7a-MIT-1c2026" alt="Licença MIT"></a>
  <img src="https://img.shields.io/badge/Node.js-24%2B-1c2026" alt="Node.js 24+">
  <img src="https://img.shields.io/badge/testes-307%20passando-2e7d5b" alt="307 testes passando">
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-bem--vindos-1c2026" alt="PRs bem-vindos"></a>
</p>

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

Precisa só do **Node.js 24+**. Não precisa instalar PostgreSQL nem Docker: a `api/` traz um banco local em arquivo.

```sh
git clone https://github.com/matheusmongarde/rito.git
cd rito/api && npm ci && cp .env.example .env
npm run banco-local        # terminal 1
npm start                  # terminal 2 (API em http://127.0.0.1:3000)
cd ../painel && npm ci && npm run dev   # terminal 3 (painel em http://127.0.0.1:5173)
```

Na primeira vez, o painel abre o passo a passo para criar o escritório. O guia completo, com o `.env` e os erros comuns,
está em [`painel/README.md`](painel/README.md).

## Instalar no escritório

Para a equipe usar de verdade, com endereço próprio e HTTPS, o Rito roda num servidor Linux simples:

1. **Servidor:** uma VPS com Node.js 24+ e PostgreSQL 15+ (ou um banco gerenciado como Supabase ou Neon).
2. **Banco:** um usuário dono do banco e o papel `rito_app`, que separa os escritórios (Row Level Security).
3. **API:** `git clone`, `npm ci` e o `.env` preenchido. As tabelas são criadas sozinhas ao subir.
4. **Painel:** `npm run build` e o Caddy servindo tudo com HTTPS automático.
5. **Primeiro acesso:** o painel abre o passo a passo para criar o escritório.

O passo a passo completo, com os comandos, o serviço que mantém a API ligada, o backup e como atualizar, está no
**[INSTALAR.md](INSTALAR.md)**.

## Como está organizado

- **[`api/`](api/README.md):** backend em Node.js 24 + PostgreSQL com RLS, sem framework. Migrações rodam sozinhas ao subir.
- **[`painel/`](painel/README.md):** React 19 + TypeScript + Vite + Tailwind CSS v4.
- **[`landing/`](landing/README.md):** site estático do escritório, com formulário ligado à `api/` e política de privacidade.
- **[`marca/`](marca/README.md):** símbolo, mascote e cores.

## Quem fez o Rito

O desafio foi lançado por [@mongarde_](https://x.com/mongarde_) no X, e o sistema saiu das mãos dessa galera:

[@ulyssesvercosa](https://x.com/ulyssesvercosa) ·
[@_Anderson_kl](https://x.com/_Anderson_kl) ·
[@FelipeMolenda](https://x.com/FelipeMolenda) ·
[@euyuriadriel](https://x.com/euyuriadriel) ·
[@lucashfelix47](https://x.com/lucashfelix47) ·
[@Rakiidan](https://x.com/Rakiidan) ·
[@cavalcareadv](https://x.com/cavalcareadv) ·
[@luizhfr9](https://x.com/luizhfr9) ·
[@alcymarjunior](https://x.com/alcymarjunior)

Código no GitHub:

<p>
  <a href="https://github.com/matheusmongarde"><img src="https://github.com/matheusmongarde.png?size=96" width="48" alt="matheusmongarde"></a>
  <a href="https://github.com/mastof"><img src="https://github.com/mastof.png?size=96" width="48" alt="mastof"></a>
  <a href="https://github.com/lucashfelix47-cyber"><img src="https://github.com/lucashfelix47-cyber.png?size=96" width="48" alt="lucashfelix47-cyber"></a>
  <a href="https://github.com/xCONEx"><img src="https://github.com/xCONEx.png?size=96" width="48" alt="xCONEx"></a>
  <a href="https://github.com/lzrbraeth-afk"><img src="https://github.com/lzrbraeth-afk.png?size=96" width="48" alt="lzrbraeth-afk"></a>
  <a href="https://github.com/antoniomonteirojr"><img src="https://github.com/antoniomonteirojr.png?size=96" width="48" alt="antoniomonteirojr"></a>
</p>

Dentro do painel, a página **Pedágio** lista essa galera com o botão de seguir: o Rito é de graça, o pedágio é seguir quem fez.
Quer mais projetos como esse? Siga [@mongarde_](https://x.com/mongarde_) no X.

Projetos, APIs, fontes e fotos usados estão em [CREDITOS.md](CREDITOS.md).

## Contribuir

O Rito é feito em público e qualquer pessoa pode ajudar, programando ou não.

- **Achou um bug?** Abra uma issue com o passo a passo para repetir, o que esperava e o que aconteceu (print ajuda).
- **Tem uma ideia?** Abra uma issue contando o problema do escritório que ela resolve. Ideia de advogado vale ouro.
- **Quer programar?** Escolha uma issue, comente que vai pegar e mande o PR. O caminho completo está no
  [CONTRIBUTING.md](CONTRIBUTING.md): como rodar, as regras da casa e o que conferir antes do PR.

Quem tem PR aceito entra na lista de quem fez o Rito, aqui e no Pedágio do painel.

Achou uma falha de segurança? **Não abra issue pública**: siga o [SECURITY.md](SECURITY.md).
Combinados de convivência em [CODIGO-DE-CONDUTA.md](CODIGO-DE-CONDUTA.md).

## Licença

O Rito é software livre, sob a [licença MIT](LICENSE).

- **Pode:** usar no seu escritório, instalar para clientes, modificar, vender serviço em cima e redistribuir, de graça e sem pedir.
- **Precisa:** manter o aviso de copyright e o texto da licença nas cópias e versões modificadas.
- **Sem garantia:** o software vem como está. Quem instala responde pelo próprio uso, inclusive pelos dados dos clientes (LGPD).

As bibliotecas, APIs, fontes e fotos usadas têm licenças próprias, listadas em [CREDITOS.md](CREDITOS.md).
