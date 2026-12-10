# Como contribuir com o Rito

Obrigado por querer ajudar! O Rito nasceu de um desafio no X e segue sendo feito em público. Este guia mostra o caminho
de uma ideia até o PR aceito.

## Sem programar

- **Bug:** abra uma issue com o passo a passo para repetir, o que esperava, o que aconteceu e um print (sem dado real de cliente).
- **Ideia:** conte o problema do escritório que ela resolve, antes da solução. Quem trabalha com advocacia enxerga o que falta.
- **Texto e tradução de juridiquês:** telas confusas, mensagens de erro ruins e documentação também são contribuição.

## Programando

### 1. Rode na sua máquina

Precisa do **Node.js 24+** (o `.nvmrc` já aponta). Não precisa de PostgreSQL nem Docker.

```sh
git clone https://github.com/matheusmongarde/rito.git
cd rito/api && npm ci && cp .env.example .env
npm run banco-local        # terminal 1: banco local em arquivo
npm start                  # terminal 2: API em http://127.0.0.1:3000
cd ../painel && npm ci && npm run dev   # terminal 3: painel em http://127.0.0.1:5173
```

O guia completo, com o `.env` e os erros comuns, está em [`painel/README.md`](painel/README.md).

### 2. Escolha o que fazer

Pegue uma issue aberta e comente que vai fazer. Para algo grande ou que ninguém pediu, **abra uma issue antes** e
combine o caminho: evita duas pessoas fazendo a mesma coisa e PR recusado depois de muito trabalho.

### 3. Faça numa branch

Nada direto na `main`. Crie uma branch com nome curto (`corrige-prazo-feriado`, `whatsapp-audio`) e faça commits pequenos,
com mensagem em português dizendo o que mudou e por quê.

### 4. Confira antes do PR

```sh
cd api && npm test          # todos os testes passando
cd ../painel && npm run build
```

Mudou comportamento? Escreva ou ajuste o teste. Mudou tela? Coloque um print antes e depois no PR.

### 5. Abra o PR

Diga o que mudou, por quê e como testar. Um PR por assunto. Alguém revisa, pode pedir ajustes, e quando estiver ok entra.

## Regras da casa

1. **Português no código e na tela.** Nomes de arquivos, funções, variáveis e textos em português, como o resto do projeto.
2. **API sem framework.** O backend é Node puro + PostgreSQL. Cada escritório é isolado por Row Level Security: toda consulta
   nova roda dentro da conta do escritório, nunca por fora.
3. **Painel no kit.** Use os componentes de `painel/src/ui/kit.tsx` e as cores dele (grafite; vermelho só para urgente,
   verde só para ok). Nada de roxo, rosa ou degradê.
4. **Incorporou um projeto ou uma API?** Anote em [CREDITOS.md](CREDITOS.md): nome, link e licença. MIT, Apache e BSD
   são tranquilas; GPL e AGPL obrigam a abrir tudo que for usado junto.
5. **Só API oficial ou pública.** Raspar site que proíbe nos termos de uso pode virar processo contra quem distribui.
6. **Nada de dado real de cliente nem de segredo** no código, nos testes ou nos prints. Segredo vai no `.env`, que nunca
   vai para o Git. Subiu uma chave por engano? Troque a chave na hora no serviço de origem e avise pelo
   [SECURITY.md](SECURITY.md): apagar o commit não basta.
7. **Site dentro da OAB:** sem promessa de resultado, sem preço como chamariz e sem captação (Provimento 205/2021).

## Crédito

Quem tem PR aceito entra na lista "Quem fez o Rito" do [README](README.md) e no Pedágio do painel. Mande o seu @ do X no PR.

## Licença das contribuições

Ao mandar um PR, você concorda que a sua contribuição entra sob a mesma [licença MIT](LICENSE) do projeto.
