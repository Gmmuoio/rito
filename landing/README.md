# Landing page do escritório

Ponto de partida da landing do Rito: uma página pronta, para o grupo adaptar, melhorar ou usar de base. Pode mexer à vontade.

![Prévia da landing](previa.jpg)

Um modelo de site para escritório de advocacia, em creme, marrom-café e cobre, com títulos serifados grandes.

- **Topo:** uma foto de fundo em tela cheia, com o texto à esquerda. Ao rolar, o topo fica parado e a página sobe por cima dele, como uma folha.
- **Áreas:** cartões em mosaico, com foto, número e assuntos de cada área.
- **Faixa de palavras:** as áreas correm de lado conforme o scroll.
- **Quem cuida do seu caso:** retrato em arco, foto de detalhe, selo girando, citação e ficha (formação, especialização, atendimento).
- **Como funciona:** faixa escura onde os três passos andam para o lado enquanto a pessoa rola; no celular, viram uma lista.
- **Dúvidas:** perguntas que abrem com animação, ao lado de um cartão "Não achou a sua?" que fica preso na tela.
- **Contato:** painel escuro com a estátua, botões e endereço, horário e telefone.

Não tem build, framework nem `npm install`: é HTML, CSS e um JS pequeno, e a pasta inteira pesa ~800 KB.

## Ver no seu computador

```bash
cd landing
python3 -m http.server 8787
```

Depois abra http://localhost:8787. Também funciona abrindo o `index.html` com dois cliques.

## Onde adaptar cada coisa

No `index.html`, cada coisa trocável tem um comentário `✏️ ADAPTE`. Basta buscar por **ADAPTE** no editor.

| O quê | Onde | Como |
|---|---|---|
| Nome do escritório | `index.html` (busque **Seu Escritório**) | Aparece na navegação e no rodapé. |
| Título no Google e descrição | `index.html`, `<title>` e `<meta name="description">` | Uma frase com área e cidade. |
| Foto do topo | `fotos/foto-1.webp` (computador) e `fotos/foto-1-celular.webp` (celular, vertical) | Deixe os objetos da foto à direita: o texto fica à esquerda, sobre um degradê claro. |
| Título, frase e botões do topo | `index.html`, seção **1. TOPO** | A palavra entre `<em>` fica em itálico cobre. |
| Número do WhatsApp | `index.html` (busque **wa.me**, 4 lugares) | `55` + DDD + número, só dígitos. Ex.: `5519988887777`. |
| OAB, ano e forma de atendimento | `index.html`, `.topo-fatos` e o rodapé | Nada de porcentagem de vitória nem preço. |
| Áreas de atuação | `index.html`, seção **2. ÁREAS** | São 4 cartões: `grande` (escuro, com foto), dois menores e um `largo`. Troque número, nome, texto, assuntos (`<li>`) e foto. |
| Palavras que correm | `index.html`, `.faixa` | Repita as palavras umas 3 vezes para a faixa não acabar. |
| Sua foto, apresentação, citação e ficha | `index.html`, seção **3. QUEM CUIDA** | Retrato vertical (cerca de 1000×1250) em `fotos/foto-5.webp`. |
| Os 3 passos do "Como funciona" | `index.html`, seção **4. COMO FUNCIONA** | Cada `<article class="passo">` tem foto, título, texto e 3 itens. Pode ter mais passos: a faixa calcula o comprimento sozinha. |
| Perguntas frequentes | `index.html`, seção **5. DÚVIDAS** | Copie um `<details>` inteiro para criar mais uma. `open` deixa a primeira aberta. |
| Contato, endereço e horário | `index.html`, seção **6. CONTATO** | O link do telefone é `tel:+55DDDNUMERO`. |
| Cores do site | `estilo.css`, as primeiras linhas (`:root`) | `--papel` é o fundo, `--tinta` o marrom-café e `--cobre` o destaque. |
| Quanto cada foto se move | `index.html`, os atributos `data-mover` | `data-y="90"` desliza 90 px, `data-giro="8"` gira 8° e `data-escala="0.06"` cresce 6%. Funciona em qualquer elemento. |
| Ícone da aba | `favicon.svg` | Qualquer SVG quadrado. |

### As fotos

Ficam em `fotos/`, numeradas na ordem em que aparecem na página:

| Arquivo | Onde aparece |
|---|---|
| `foto-1.webp` | Fundo do topo, no computador (horizontal, objetos do lado direito) |
| `foto-1-celular.webp` | Fundo do topo, no celular (vertical) |
| `foto-2.webp` | Cartão "Família" e passo 02 do "Como funciona" |
| `foto-3.webp` | Cartão "Contratos" e passo 03 |
| `foto-4.webp` | Cartão "Consumidor" e a foto pequena do "Quem cuida" |
| `foto-5.webp` | Retrato do advogado, no "Quem cuida" |
| `foto-6.webp` | Passo 01 do "Como funciona" |
| `foto-7.webp` | Estátua dourada **sem fundo**, nas Dúvidas e no Contato |

Para trocar uma foto:

1. Use uma foto sua ou de banco gratuito, como Pexels ou Unsplash. Também pode ser imagem gerada por IA.
2. Converta para WebP para ficar leve: https://squoosh.app ou `cwebp -q 80 foto.jpg -o foto.webp`.
3. Salve com o mesmo nome em `fotos/` e anote a origem no `CREDITOS.md`.

A `foto-7.webp` precisa ser sem fundo. Para trocar por outra, tire o fundo antes de salvar:

- **Mac:** Pré-Visualização → Ferramentas → Remover Fundo.
- **Outros:** remove.bg.

## Publicar

A pasta inteira sobe junto: o `index.html` e as pastas `fotos/` e `fontes/`. Serve qualquer hospedagem estática, como GitHub Pages, Netlify, Vercel ou Cloudflare Pages.

## Regras da OAB (Provimento 205/2021)

A página já foi escrita dentro delas (é o cuidado 4 do README do Rito). Ao adaptar, mantenha assim:

- **Sem promessa de resultado** ("ganhe sua causa", "100% de êxito"), nem porcentagem de vitórias nos cartõezinhos.
- **Sem preço como chamariz** e sem "consulta grátis" como isca.
- **Sem depoimentos de clientes e sem nota de avaliação.**
- O tom é informativo: o que o escritório faz e como atende.

## Como funciona por dentro

- `pagina.js` cuida de tudo que se mexe, num só laço por quadro:
  - `--h` no topo, de 0 a 1 enquanto a página sobe por cima dele: a foto aproxima, o texto sobe e some;
  - `--p` e `--desloca` na faixa "Como funciona", que tem a altura calculada para os cartões passarem de ponta a ponta;
  - o parallax dos elementos com `data-mover`;
  - a navegação, que ganha fundo ao rolar e fica escura sobre as partes escuras;
  - a faixa de palavras.
- O movimento é só `transform` e `opacity`, então fica leve até em celular simples.
- Quem pede menos animação no sistema vê tudo parado, e os passos viram uma lista. Sem JavaScript, também.

Créditos e licenças em [CREDITOS.md](CREDITOS.md).
