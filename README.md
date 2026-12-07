<p align="center"><img src="marca/simbolo.svg" width="96" alt="Rito"></p>

# Rito

**O sistema aberto para advogados.** Landing page + painel, construído em grupo
num sprint de **48 horas** *(iniciado em 06/12/2026 às 10h58, horário de Brasília)*.

## A missão

- **Landing page** do advogado e **painel** do escritório (clientes, processos, prazos, documentos, honorários).
- **Não reinvente nada.** Use as APIs e os projetos open source que já existem: DataJud do CNJ, DJEN, MNI do PJe, bibliotecas de PDF, componentes prontos. Plugou e funcionou? Segue.
- **Quem constrói decide:** stack, ferramentas, escopo e layout. Divergiu? Resolve no grupo na hora. Travou? O Matheus desempata.

## Arquitetura definida e estrutura

- **`api/`** *(já na `main`)* — backend oficial em Node.js 22 + PostgreSQL com Row Level Security (RLS), login próprio por sessão, papéis (`dono`, `advogado`, `estagiario`, `secretaria`), Radar, clientes, processos (DataJud), intimações (DJEN) e prazos. **Sem Supabase.** Guia em [`api/README.md`](api/README.md).
- **`landing/`** *(já na `main`)* — landing page estática dentro do Provimento 205/2021 da OAB (HTML, CSS e JS, sem build). Guia em [`landing/README.md`](landing/README.md).
- **`painel/`** *(esqueleto aberto no [PR #39](https://github.com/matheusmongarde/rito/pull/39))* — frontend próprio e enxuto em React + TypeScript + Vite + Tailwind consumindo direto a `api/` (sem importar CRMs prontos gigantes).
- **`marca/`** — mascote, símbolo e cores em [`marca/README.md`](marca/README.md).

## Status e linha do tempo do sprint

*Última atualização: **06/12/2026 às 21h54 (horário de Brasília, UTC-3)**.*

| Data e hora (BRT) | Marco | Situação |
| --- | --- | --- |
| 06/12/2026 10h58 | Início do sprint de 48h e identidade visual (`marca/`) na `main` | Concluído |
| 06/12/2026 14h14 | Abertura da landing base ([PR #9](https://github.com/matheusmongarde/rito/pull/9)) e mapa do escopo da v1 ([Issue #35](https://github.com/matheusmongarde/rito/issues/35), 14h24) | Concluído |
| 06/12/2026 21h08 | Merge da `api/` oficial na `main` ([PR #37](https://github.com/matheusmongarde/rito/pull/37)): auth, RLS, Radar, DataJud, DJEN, clientes e prazos | Na `main` |
| 06/12/2026 21h13 | Cliente MNI 2.2.2 do PJe ([PR #38](https://github.com/matheusmongarde/rito/pull/38)): valor da causa, partes com CPF/CNPJ e documentos sob demanda | Aprovado (em ajustes finais) |
| 06/12/2026 21h31 | Desempate de arquitetura ([#10](https://github.com/matheusmongarde/rito/issues/10)): `api/` como backend único (sem Supabase) e `painel/` enxuto do zero; fork do DeskcommCRM ([PR #36](https://github.com/matheusmongarde/rito/pull/36)) fechado | Decidido |
| 06/12/2026 21h40 | Merge da landing base em `landing/` ([PR #9](https://github.com/matheusmongarde/rito/pull/9)) e fechamento das issues consolidadas ([#13](https://github.com/matheusmongarde/rito/issues/13), [#14](https://github.com/matheusmongarde/rito/issues/14), [#15](https://github.com/matheusmongarde/rito/issues/15), [#16](https://github.com/matheusmongarde/rito/issues/16), [#26](https://github.com/matheusmongarde/rito/issues/26)) | Na `main` |
| 06/12/2026 21h50 | Abertura dos PRs de destravamento: esqueleto leve do `painel/` ([PR #39](https://github.com/matheusmongarde/rito/pull/39)) e formulário + `privacidade.html` + `config.js` da landing ([PR #40](https://github.com/matheusmongarde/rito/pull/40)) | Abertos para revisão/merge |

Veja o checklist vivo da v1 na [Issue #35](https://github.com/matheusmongarde/rito/issues/35) e o roteiro de demonstração na [Issue #34](https://github.com/matheusmongarde/rito/issues/34).

## Só 4 cuidados (pra não virar dor de cabeça depois)

1. **Licença do que você incorporar.** MIT, Apache e BSD são tranquilas. GPL e AGPL obrigam a abrir o código de tudo que usar junto. Anote o que entrou em [CREDITOS.md](CREDITOS.md).
2. **Termos das APIs.** Use API oficial ou pública. Raspar site que proíbe nos termos de uso (o JusBrasil, por exemplo) pode virar processo contra quem distribui.
3. **Nada de dado real nem de segredo no repositório:** sem nome, CPF ou processo de cliente de verdade, e sem chave, senha ou token. Segredo vai em `.env`.
4. **Landing dentro da OAB:** sem promessa de resultado, sem preço como chamariz e sem captação de clientes (Provimento 205/2021).

## Como mandar código

1. Escolha uma issue aberta em [#35](https://github.com/matheusmongarde/rito/issues/35) e comente `"peguei"`.
2. Crie uma branch (`git checkout -b sua-coisa`).
3. Abra um PR. **Qualquer pessoa do grupo** pode revisar e fazer o merge.
4. Quebrou a `main`? Conserta na hora ou reverte.

Detalhes em [CONTRIBUTING.md](CONTRIBUTING.md). Falha de segurança vai em
particular, ver [SECURITY.md](SECURITY.md). Combinados de convivência:
[CODIGO-DE-CONDUTA.md](CODIGO-DE-CONDUTA.md).
