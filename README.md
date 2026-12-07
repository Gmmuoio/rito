<p align="center"><img src="marca/simbolo.svg" width="96" alt="Rito"></p>

# Rito

**O sistema aberto para advogados.** Landing page + painel, construído em grupo
num sprint de **48 horas**.

## A missão

- **Landing page** do advogado e **painel** do escritório (clientes, processos, prazos, documentos, o que der).
- **Não reinvente nada.** Use as APIs e os projetos open source que já existem: DataJud do CNJ, consulta de processos, bibliotecas de PDF, componentes prontos. Plugou e funcionou? Segue.
- **Quem constrói decide:** stack, ferramentas, escopo e layout. Divergiu? Resolve no grupo na hora. Travou? O Matheus desempata.

## Só 4 cuidados (pra não virar dor de cabeça depois)

1. **Licença do que você incorporar.** MIT, Apache e BSD são tranquilas. GPL e AGPL obrigam a abrir o código de tudo que usar junto. Anote o que entrou em [CREDITOS.md](CREDITOS.md).
2. **Termos das APIs.** Use API oficial ou pública. Raspar site que proíbe nos termos de uso (o JusBrasil, por exemplo) pode virar processo contra quem distribui.
3. **Nada de dado real nem de segredo no repositório:** sem nome, CPF ou processo de cliente de verdade, e sem chave, senha ou token. Segredo vai em `.env`.
4. **Landing dentro da OAB:** sem promessa de resultado, sem preço como chamariz e sem captação de clientes (Provimento 205/2021).

## Como mandar código

1. Crie uma branch (`git checkout -b sua-coisa`).
2. Abra um PR. **Qualquer pessoa do grupo** pode revisar e fazer o merge.
3. Quebrou a `main`? Conserta na hora ou reverte.

Detalhes em [CONTRIBUTING.md](CONTRIBUTING.md). Falha de segurança vai em
particular, ver [SECURITY.md](SECURITY.md). Combinados de convivência:
[CODIGO-DE-CONDUTA.md](CODIGO-DE-CONDUTA.md).

## Landing page

Uma landing pronta para usar de base está em [`landing/`](landing/README.md): HTML, CSS e um JS pequeno, sem build. O README dela mostra onde trocar cada coisa.

## Marca

Mascote, símbolo e cores em [`marca/`](marca/README.md).
