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
- **Contato:** painel escuro com formulário ligado à `api/`, WhatsApp, e-mail, endereço e horário.
- **Privacidade (`privacidade.html`):** política adaptável conforme a LGPD (sem cookies de rastreamento por padrão).

Não tem build, framework nem `npm install`: é HTML, CSS e um JS pequeno, e a pasta inteira pesa ~800 KB.

## Ver no seu computador

```bash
cd landing
python3 -m http.server 8787
```

Depois abra http://localhost:8787. Também funciona abrindo o `index.html` com dois cliques.

## Configurar em 1 arquivo (`config.js`) e ligar na API

Edite `landing/config.js` para trocar os dados principais do escritório (nome, OAB, cidade, WhatsApp, telefone, e-mail, endereço e horário) sem precisar caçar cada trecho no HTML.

Para o formulário "Fale conosco" criar contatos direto no painel do Rito:
1. Em `landing/config.js`, defina `apiUrl` (ex.: `http://127.0.0.1:3000` local ou o endereço da API em produção) e `contaId` (o `conta.id` retornado em `GET /api/eu`).
2. No `.env` da `api/`, adicione o endereço onde a landing roda em `CORS_ORIGENS` (ex.: `CORS_ORIGENS=http://localhost:8787`).
3. **Em produção atrás de proxy reverso** (Cloudflare, Nginx, Vercel, Railway): defina `TRUST_PROXY` no `.env` da `api/` (ex.: `TRUST_PROXY=1`), senão todos os visitantes chegam com o mesmo IP do proxy e dividem o limite de 5 envios/hora.
4. Envie o formulário: o contato cai em `GET /api/leads` e aparece no Radar do escritório, pronto para virar cliente. *(O envio já inclui `consentimento: true` e `politica_versao` para registro de prova LGPD no backend.)*

## Checklist antes de publicar

- Troque todos os dados de exemplo em `config.js` (não deixe `5500000000000`, `OAB/UF 000.000`, `contato@seuescritorio.adv.br` nem `contaId: null`).
- Se o escritório precisar suportar visitantes sem JavaScript, troque também os links `wa.me/5500000000000` de fallback no `index.html`.
- Revise `privacidade.html` com os dados finais do escritório.

## Onde adaptar textos, fotos e cores

No `index.html`, cada trecho trocável tem um comentário `✏️ ADAPTE`.

| O quê | Onde | Como |
|---|---|---|
| Dados do escritório e conexão com a API | `config.js` | Nome, OAB, cidade, WhatsApp, e-mail, endereço, horário, `apiUrl` e `contaId`. |
| Título no Google e descrição | `index.html`, `<title>` e `<meta name="description">` | Uma frase com área e cidade. |
| Foto do topo | `fotos/foto-1.webp` (computador) e `fotos/foto-1-celular.webp` (celular, vertical) | Deixe os objetos da foto à direita: o texto fica à esquerda, sobre um degradê claro. |
| Título, frase e botões do topo | `index.html`, seção **1. TOPO** | A palavra entre `<em>` fica em itálico cobre. |
| Áreas de atuação | `index.html`, seção **2. ÁREAS** | São 4 cartões: `grande` (escuro, com foto), dois menores e um `largo`. |
| Palavras que correm | `index.html`, `.faixa` | Repita as palavras umas 3 vezes para a faixa não acabar. |
| Sua foto, apresentação, citação e ficha | `index.html`, seção **3. QUEM CUIDA** | Retrato vertical (cerca de 1000×1250) em `fotos/foto-5.webp`. |
| Os 3 passos do "Como funciona" | `index.html`, seção **4. COMO FUNCIONA** | Cada `<article class="passo">` tem foto, título, texto e 3 itens. |
| Perguntas frequentes | `index.html`, seção **5. DÚVIDAS** | Copie um `<details>` inteiro para criar mais uma. `open` deixa a primeira aberta. |
| Política de privacidade | `privacidade.html` | Puxa nome, OAB, endereço e e-mail do `config.js`; revise antes de publicar. |
| Cores do site | `estilo.css`, as primeiras linhas (`:root`) | `--papel` é o fundo, `--tinta` o marrom-café e `--cobre` o destaque. |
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

## Publicar

A pasta inteira sobe junto (`index.html`, `privacidade.html`, `config.js`, `estilo.css`, `pagina.js`, `fotos/` e `fontes/`). Serve qualquer hospedagem estática (Vercel, Netlify ou Cloudflare Pages).

## Regras da OAB (Provimento 205/2021)

A página e o formulário já foram escritos dentro delas (cuidado 4 do README do Rito):
- **Sem promessa de resultado** nem porcentagem de vitórias.
- **Sem preço como chamariz** e sem "consulta grátis" como isca.
- **Sem depoimentos de clientes** nem nota de avaliação.
- **LGPD:** formulário pede só o mínimo (sem CPF) e exige aceite da Política de Privacidade.

Créditos e licenças em [CREDITOS.md](CREDITOS.md).
