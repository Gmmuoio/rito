# Rito API

API do painel do escritório: **Radar** (tela inicial), **monitoramento de processos** pelo DataJud (CNJ) e
**intimações do DJEN** (por OAB da equipe e por processo), **WhatsApp** com assistente de IA gratuita, mais o
básico que eles usam (clientes, prazos, tarefas, leads, documentos pendentes, equipe).

Node.js 22+, sem framework, uma dependência (`pg`) e duas opcionais para o WhatsApp de verdade (`baileys`, `qrcode`). PostgreSQL 15+ com **Row Level Security**: cada escritório só
enxerga as próprias linhas, e a checagem é feita pelo banco, não só pelo código.

## Rodar no seu computador (sem instalar Postgres)

```sh
cd api
npm install
cp .env.example .env          # preencha DATAJUD_API_KEY (chave pública da wiki do DataJud)
# no .env, para o banco local:
#   DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres?sslmode=disable
#   DB_PAPEL=rito_app
#   PG_MAX_CONEXOES=1
npm run banco-local           # terminal 1: Postgres (PGlite) gravando em api/.banco-local
npm start                     # terminal 2: API em http://127.0.0.1:3000 (aplica as migrações sozinha)
npm test                      # testes (sobem um banco em memória e um DataJud simulado)
```

**Painel de teste:** com a API no ar, abra `http://127.0.0.1:<PORT>/`. É uma página só (`hud/index.html`, sem
dependências) para criar um escritório de teste, ver o Radar, cadastrar processos e OABs, abrir intimações, calcular
prazos, conectar o WhatsApp pelo QR, conversar pelo **celular simulado** e fazer chamadas livres. O botão "Popular com dados fictícios" enche o Radar. Não é o front do produto: o
servidor só entrega a página fora de produção (`NODE_ENV=production` ou `HUD=0` desligam).

Em produção, use um PostgreSQL de verdade (Supabase, Neon, servidor próprio). A aplicação **não** pode conectar
como dona das tabelas nem como superusuário (a RLS não vale para eles): use `DB_PAPEL` com um papel sem privilégios.

## Convenções

- JSON em `/api/...`. Escrita (`POST/PUT/PATCH/DELETE`) só com `Content-Type: application/json` (proteção contra
  formulário de outro site).
- Login por cookie `rito_sessao` (HttpOnly, SameSite=Lax). Front em outra origem: `CORS_ORIGENS` e
  `fetch(..., { credentials: 'include' })`.
- Erro: `{ "erro": "mensagem para a tela" }` com o status certo (400, 401, 403, 404, 409, 415, 429).
- Datas: `AAAA-MM-DD`. Data e hora: ISO 8601 em UTC (`2026-12-06T17:05:00.000Z`).
- Papéis: `dono` (responsável: tudo), `advogado`, `estagiario` e `secretaria`. A secretaria **não** vê o conteúdo de
  processos, movimentações nem prazos (o servidor tira esses campos). O estagiário lê o conteúdo jurídico, mas não
  pratica ato de advogado (criar/cumprir prazo, cadastrar ou arquivar processo, OAB, resumo ao cliente, compartilhar).
- **Quais processos cada um vê** (aplicado pelo banco, RLS, `migracoes/008`): o dono vê todos; cada advogado ou
  estagiário vê **todos** ou só os **selecionados** pelo dono (estagiário começa em "selecionados"), mais os processos de
  que é responsável e os que outro advogado **compartilhou** com ele. Processo escondido some de toda rota, com as
  movimentações, intimações, prazos, documentos e compromissos ligados a ele.

## Rotas

### Conta
| | |
|---|---|
| `POST /api/auth/cadastro` | `{ escritorio, nome, email, senha, oab? }` cria o escritório e o dono, já logado |
| `POST /api/auth/entrar` | `{ email, senha }` |
| `POST /api/auth/sair` | |
| `GET /api/eu` | usuário, escritório e permissões |
| `POST /api/eu/senha` | `{ atual, nova }` |
| `GET /api/equipe` · `POST /api/equipe` | dono cadastra `{ nome, email, papel: advogado\|estagiario\|secretaria, acesso_processos?: todos\|selecionados, oab? }`; volta `senha_provisoria` |
| `PATCH /api/equipe/:id` | dono muda `papel`, `acesso_processos` ou `ativo` (desativar derruba as sessões) |
| `GET /api/equipe/:id/processos` · `PUT /api/equipe/:id/processos` | dono vê e escolhe `{ processo_ids: [...] }` que a pessoa enxerga no modo "selecionados" |
| `POST /api/processos/:id/compartilhar` | `{ usuario_id, mensagem? }` advogado manda o processo para outro advogado (os dois passam a ver; aparece no Radar de quem recebe) |
| `DELETE /api/processos/:id/compartilhar/:uid` · `GET /api/processos/:id/acessos` | desfazer (quem compartilhou, quem recebeu ou o dono) · quem vê o processo e por quê |
| `POST /api/compartilhamentos/:processoId/visto` | tira o aviso do Radar (abrir o processo também tira) |
| `GET /api/ajustes` · `PUT /api/ajustes` | limites do Radar e `feriados` locais (`["2026-01-25"]`) usados na contagem de prazos |

### Radar
| | |
|---|---|
| `GET /api/radar?de=eu\|todos&dias=7&tipos=prazo,intimacao,movimentacao,tarefa,whatsapp,lead,documento,processo` | itens já em ordem de urgência |
| `GET /api/radar/resumo` | só os números (para o sino) |

Cada item: `{ id: "prazo:41", tipo, urgencia: critica|alta|media|baixa, motivo: "vence hoje", quando, titulo,
cliente, processo, responsavel, acoes }`. O front **não** reordena. A regra está em `src/urgencia.js`; os limites
(2 h, 24 h, 48 h...) mudam em `/api/ajustes`.

### Processos e monitoramento
| | |
|---|---|
| `POST /api/processos` | `{ numero_cnj, cliente_ids?, polo?, responsavel_id?, anotacoes? }`. Confere o dígito verificador, descobre o tribunal e responde **na hora**; a 1ª consulta ao DataJud roda em segundo plano |
| `GET /api/processos/:id` | acompanhe `monitoramento.sincronizando` (true enquanto consulta) |
| `GET /api/processos?cliente=&responsavel=eu&tribunal=&monitorado=&busca=` | lista (com quantas movimentações novas) |
| `PATCH /api/processos/:id` | `anotacoes`, `responsavel_id`, `monitorar` |
| `DELETE /api/processos/:id` | arquiva (para de monitorar, guarda o histórico) |
| `POST /api/processos/:id/clientes` · `DELETE /api/processos/:id/clientes/:cid` | vincular clientes |
| `POST /api/processos/:id/sincronizar` | botão "Atualizar": `202`, consulta em segundo plano (1 vez a cada 5 min) |
| `POST /api/processos/importar` | `{ numeros: [...] }` ou `{ texto }` (cola uma lista); a rotina faz as consultas |
| `GET /api/processos/:id/movimentacoes` | linha do tempo, com `nova`, `relevante`, `tipo` e `prazo_sugerido` |
| `POST /api/processos/:id/movimentacoes/vistas` | marca todas como vistas |
| `POST /api/movimentacoes/:id/vista` | marca uma como vista |
| `POST /api/movimentacoes/:id/prazo` | cria prazo a partir dela (`{ dias?, dias_uteis?, inicio?, descricao? }`; sem nada, usa a sugestão) |
| `GET /api/monitoramento` | quantos monitorados, falhas, não encontrados, última rodada |

### Intimações (DJEN)
| | |
|---|---|
| `GET/POST /api/oabs` | `{ oab: "123456/SP" }` (ou `numero` + `uf`). 1ª consulta: últimos 30 dias, em segundo plano; só as dos últimos 5 dias entram como novas |
| `DELETE /api/oabs/:id` · `POST /api/oabs/:id/consultar` | parar de monitorar · consultar agora (`202`) |
| `GET /api/intimacoes?novas=1&processo=&oab=&sem_processo=1&desde=` | lista com resumo do texto |
| `GET /api/intimacoes/:id` | texto completo, link oficial e `prazo_sugerido` (com `inicio` = data de publicação) |
| `POST /api/intimacoes/:id/lida` · `POST /api/intimacoes/lidas` `{ ids? }` | marcar como lida |
| `POST /api/intimacoes/:id/prazo` | cria o prazo contando da **publicação** (1º dia útil após a disponibilização) |
| `POST /api/intimacoes/:id/cadastrar-processo` | intimação de processo que o escritório ainda não tinha: cadastra e passa a monitorar |

### WhatsApp
| | |
|---|---|
| `GET /api/whatsapp` | conexão (`situacao`, número, `qr_png` enquanto espera a leitura) e se o assistente está ligado |
| `POST /api/whatsapp/qr/iniciar` | **login**: devolve o QR (imagem em `qr_png`). Só o dono |
| `POST /api/whatsapp/qr/consultar` | o front chama a cada 2 s até `status: "conectado"` (ou `expirado`: gere outro) |
| `POST /api/whatsapp/sair` | desconecta no WhatsApp e apaga a sessão salva |
| `PATCH /api/whatsapp` | `{ ia_ligada }`: liga/desliga o assistente para todos os clientes |
| `GET /api/whatsapp/conversas?aguardando=1` · `GET /api/whatsapp/conversas/:id` | conversas e mensagens |
| `POST /api/whatsapp/conversas/:id/responder` | `{ texto }` a equipe responde (sai do Radar; lead vira "em atendimento") |
| `POST /api/whatsapp/conversas/:id/assistente` | `{ ligado: false }` equipe assume · `{ ligado: true }` assistente volta |
| `POST /api/processos/:id/resumo-cliente` | rascunho do resumo para o cliente (o advogado revisa) |
| `POST /api/processos/:id/avisar-cliente` | `{ cliente_id, texto }` manda pelo WhatsApp (exige o aceite do cliente) |
| `GET /api/whatsapp/config` · `PATCH /api/whatsapp/config` | secretaria: quem consulta processo (`consulta_processos`: `todos`, `nenhum`, `alguns`), lembretes (`confirmar_atendimento`, `instrucoes_audiencia`: `{ ativo, horas }`), `janela`, `expediente`, `pausa_horas`, `modelos` das mensagens. Só o dono muda |
| `PATCH /api/processos/:id/clientes/:cid` | `{ whatsapp_consulta }`: o advogado libera (ou não) a consulta deste processo para este cliente |
| `POST /api/processos/:id/clientes` | `{ cliente_id, polo?, whatsapp_consulta? }` liga um cliente ao processo |
| `POST /api/clientes/:id/processos` | `{ processo_ids: [...], whatsapp_consulta? }` liga vários processos ao cliente de uma vez |
| `GET /api/whatsapp/fila` | lembretes na fila (pendente, enviada, cancelada e por quê) |
| `POST /api/whatsapp/simulador/mensagem` | `{ numero, nome?, texto }` finge uma mensagem chegando (só no simulador, fora de produção) |

O aceite do cliente fica no cadastro: `PATCH /api/clientes/:id` com `{ "whatsapp_autorizado": true }` (LGPD: só depois de ele
concordar em receber pelo WhatsApp).

### Agenda (atendimentos e audiências)
| | |
|---|---|
| `GET /api/compromissos?de=&ate=&cliente=` | agenda (com `quando`: "amanhã (terça, 08/12) às 14h30") |
| `POST /api/compromissos` | `{ tipo: atendimento|audiencia|pericia|outro, cliente_id, inicio, processo_id?, modalidade?, local?, instrucoes?, observacoes? }` |
| `GET /api/compromissos/:id` · `PATCH /api/compromissos/:id` | traz a **prévia do lembrete**; mudar `inicio` cancela o lembrete antigo |
| `POST /api/compromissos/:id/confirmar|cancelar|realizado|reabrir` | |
| `POST /api/compromissos/:id/lembrete` | manda o lembrete agora (compromisso marcado de última hora) |

### Prazos, tarefas, leads, documentos, clientes
| | |
|---|---|
| `POST /api/prazos/calcular` | `{ inicio, dias, dias_uteis? }` → vencimento estimado + dias que não contaram e por quê |
| `GET/POST /api/prazos` | listar com `?situacao=`, `?processo=`, `?cliente=`; criar com `vencimento` ou `inicio` + `dias` |
| `POST /api/prazos/:id/cumprir\|perdido\|reabrir` · `POST /api/prazos/:id/adiar` `{ vencimento, motivo }` · `GET .../historico` | |
| `GET/POST /api/tarefas` · `PATCH /api/tarefas/:id` · `POST /api/tarefas/:id/concluir\|cancelar\|reabrir` | |
| `GET/POST /api/leads` · `POST /api/leads/:id/assumir\|respondido\|arquivar\|cliente` | `cliente` transforma o lead em cliente |
| `POST /api/publico/contato/:contaId` | formulário da landing (sem login): vira lead do escritório |
| `GET/POST /api/documentos-pendentes` · `POST .../:id/recebido\|cancelar\|reabrir\|cobrar` | `cobrar` devolve a mensagem pronta com todos os pendentes do cliente |
| `GET/POST /api/clientes` · `GET/PATCH /api/clientes/:id` | listar com `?busca=`, `?situacao=ativos\|inativos\|todos` (ou `?inativos=1`); CPF/CNPJ validado; ficha traz processos, documentos e tarefas |
| `GET/POST /api/casos` · `GET/PATCH /api/casos/:id` · `POST /api/casos/:id/processos` · `DELETE /api/casos/:id/processos/:pid` | cliente → caso → processos; um processo pertence a um caso só (`mover: true` troca); ver: equipe jurídica, alterar: advogado; a lista de processos respeita o acesso restrito (#58) |
| `GET/POST /api/categorias-profissionais` · `PATCH .../:id` · `GET /api/equipe/faturamento` · `PATCH /api/equipe/:id/faturamento` | categorias customizáveis (cargo e nível) e, por pessoa, categoria e permissões extras (`aprovar_horas`, `aprovar_horas_todos`, `faturar`, `gerir_cobranca`; só o dono concede) (#58) |
| `GET/POST /api/tabelas-honorarios` · `GET/PATCH .../:id` · `PUT .../:id/itens` | tabelas de honorários com vigência e valor da hora por categoria; uma é a padrão do escritório (#58) |
| `GET/PUT /api/faturamento/config` | unidade mínima de lançamento do escritório (1, 5, 10 ou 15 min): lançamentos e ajustes arredondam para cima; ver: todos, alterar: `gerir_cobranca` (#58) |
| `GET/PUT /api/casos/:id/cobranca` · `PUT /api/casos/:id/valores-profissional` · `GET /api/casos/:id/valor-hora?usuario=&data=` | regime do caso (`por_hora` com teto, `fixo` com franquia, `por_processo`, + êxito) e valor da hora: profissional no caso → tabela do caso → tabela padrão (#58) |
| `GET/POST /api/apontamentos` · `GET/PATCH/DELETE /api/apontamentos/:id` · `GET /api/apontamentos/resumo?agrupar=cliente\|caso\|usuario` · `GET /api/apontamentos/casos` · `GET /api/apontamentos/casos/:id/processos` | lançamento de horas no caso (processo opcional) por toda a equipe; valor da hora congelado no lançamento; cada um vê as suas (`aprovar_horas`: + casos em que é responsável; `aprovar_horas_todos`/`faturar`: todas); R$ só com `faturar`/`gerir_cobranca`; altera/exclui só em aberto (#58) |
| `POST /api/apontamentos/:id/aprovar\|glosar\|reabrir` · `POST /api/apontamentos/aprovar-lote` | revisão de horas: `aprovar_horas` (casos em que é responsável) ou `aprovar_horas_todos`; ninguém revisa as próprias, salvo o dono; ajuste de minutos e glosa exigem motivo (#58) |
| `GET /api/casos/:id/pre-fatura?de=&ate=` · `GET/POST /api/faturas` · `GET /api/faturas/:id` · `POST /api/faturas/:id/cancelar` | (`faturar`, com acesso a todos os processos) pré-fatura e fatura por caso e período: horas faturáveis com teto, fixo com franquia, por processo (mensal ou único); a fatura vira conta a receber em Honorários; cancelar devolve as horas (bloqueado se houver pagamento) (#58) |
| `GET/POST /api/honorarios` · `GET/PATCH /api/honorarios/:id` · `POST .../pagamentos` · `DELETE .../pagamentos/:pid` | (dono ou permissão `faturar` com acesso a todos os processos) contratos fixos, parcelados ou de êxito, contas geradas por fatura (modalidade `fatura`, canceladas só pela fatura), pagamentos, estorno e resumo da carteira (#25, #58) |
| `GET/POST /api/documentos` · `GET /api/documentos/:id/download` | cofre privado (validação por magic bytes, até 5 MB, RLS) com adendos imutáveis via `documento_pai_id` (#24) |
| `GET /api/auditoria` | (só o dono) trilha somente-inclusão bloqueada contra UPDATE/DELETE no banco (#27) |
| `GET /api/clientes/:id/exportar` · `POST /api/clientes/:id/anonimizar` | exportação JSON completa e anonimização com confirmação + auditoria (LGPD, #30) |

## Como o monitoramento funciona

- O número CNJ diz o tribunal (`J` + `TR`): `8.26` → `tjsp`, `5.02` → `trt2`, `4.03` → `trf3`. STF e CNJ não estão
  na API pública: o processo é cadastrado, mas não monitorado (`src/cnj.js`).
- A rotina roda dentro do servidor a cada 10 min e consulta cada processo 1 a 2 vezes por dia (+12 h se teve
  novidade, +24 h se não). Uma chamada por vez, com pausa entre elas (`src/monitor.js`).
- Cada movimentação tem uma impressão digital (hash): nunca entra duas vezes. Na 1ª sincronização, o histórico antigo
  entra como visto; só as 5 mais recentes aparecem como novas.
- **O DataJud é instável** (visto ao vivo em 06/12/2026): responde 429, "fila cheia", demora mais de 1 minuto, ou
  devolve **HTTP 200 com zero resultados quando parte dos servidores falhou**. O cliente (`src/datajud.js`) trata tudo
  isso como falha temporária (nunca como "processo não existe"), tenta 3 vezes e reagenda: 1 h, 2 h, 4 h... até 24 h.
  Depois de 5 falhas seguidas da rotina, o Radar avisa o responsável. Clique manual não conta como falha.
- Prazo sugerido (`src/movimentos.js`): intimação 15 dias úteis (CPC), Justiça do Trabalho 8, sentença em juizado
  especial 10 (recurso inominado). É **sugestão editável**.
- Contagem de prazo (`src/datas.js`): dias úteis, feriados nacionais (inclusive Carnaval, Sexta-feira Santa, Corpus
  Christi e 20/11), suspensão de 20/12 a 20/01 (CPC, art. 220) e feriados locais cadastrados pelo escritório.
  **O resultado é estimativa**: a API sempre avisa para conferir no tribunal.

## Como o DJEN funciona

- API pública que o site oficial https://comunica.pje.jus.br usa (`comunicaapi.pje.jus.br/api/v1/comunicacao`), sem
  chave, limite de 20 consultas por janela: o cliente espaça as chamadas (`src/djen.js`). Datas em `AAAA-MM-DD`.
- Duas consultas (`src/intimacoes.js`): **por OAB** da equipe (pega processo que ainda não está no Rito) a cada 6 h, e
  **por processo** monitorado a cada 12 h. Visto ao vivo em 06/12/2026: processos ajuizados em dezembro já tinham
  intimações no DJEN e ainda **não estavam no DataJud**. O DJEN cobre essa fase.
- Cada comunicação entra uma vez só (id do DJEN). "Lista de distribuição" entra como lida (é informativa).
- **Repetidas** (visto ao vivo): o DJEN manda a mesma decisão uma vez para cada parte/advogado, e às vezes republica o
  mesmo texto semanas depois. Mesmo processo + mesmo texto = **uma intimação só**, a publicação mais recente (é a que
  conta para o prazo), com `copias` e `republicada`. Republicação volta como nova no Radar ("· republicada"), porque
  pode reabrir prazo. As cópias ficam gravadas: `GET /api/intimacoes?copias=1`.
- Data de publicação = 1º dia útil seguinte à disponibilização (Lei 11.419/2006, art. 4º, § 3º); o prazo começa no dia
  útil seguinte. Prazo sugerido pelo tipo do documento (Decisão, Sentença, Despacho, Notificação), sempre editável.
- O texto traz nomes de partes (publicação oficial): fica só no escritório (RLS), a secretaria não lê.

## Como o WhatsApp funciona

- **Login por QR code**, com a sessão salva em disco (`WA_PASTA`, fora do Git): reiniciar o servidor não pede QR de novo.
  Se alguém sair pelo celular, a sessão é apagada e o painel pede um QR novo.
- `WHATSAPP_PROVEDOR=simulador` (padrão): nada sai do computador; o painel de teste faz o papel do celular.
  `WHATSAPP_PROVEDOR=qr`: WhatsApp de verdade pelo **Baileys** (`npm install baileys qrcode`). **Não é a API oficial da
  Meta**: os termos do WhatsApp não permitem cliente não oficial e o número pode ser bloqueado. Bom para teste com número
  descartável; para produção a equipe precisa decidir (a oficial, Cloud API, cobra por mensagem fora da janela de 24 h).
- **Secretaria** (`src/secretaria.js`): o WhatsApp faz o que uma secretária faria pelo escritório.
  - **Consulta de processo**: a configuração diz se **todos** os clientes podem consultar, **nenhum**, ou **só alguns**
    (padrão): aí o advogado liga o processo ao cliente e marca "pode consultar pelo WhatsApp", processo por processo.
  - **Confirmação de atendimento** 24 h antes ("1 confirma, 2 remarca") e **instruções antes da audiência/perícia** 48 h
    antes (presencial: chegar 30 min antes, documento com foto, roupa discreta, testemunhas; on-line: link, entrar
    15 min antes, testar câmera e internet), mais a instrução extra do compromisso. Os textos são editáveis.
  - Regras dos lembretes: só para quem **autorizou** (`whatsapp_autorizado`), um de cada tipo por compromisso, só dentro
    do horário permitido (08:00–20:00), com pausa variável entre mensagens e limite por dia (evita bloqueio do número),
    conferindo antes de enviar se o compromisso continua marcado e se o cliente ainda autoriza. "1"/"2" só valem como
    resposta a um lembrete ainda sem resposta; depois, voltam a ser o menu. "2" e pedido de remarcação entram no Radar.
    **SAIR** tira a autorização e cancela a fila.
  - **Fora do expediente**, quem escreve fica sabendo o horário de atendimento. A equipe respondeu na conversa: o
    assistente fica quieto ali por 12 h.
  - Radar: compromisso nas próximas 24 h sem confirmação, e pedido para remarcar.
- **Quem o assistente atende** (`src/atendimento.js`, Provimento OAB 205/2021 e LGPD):
  - número que não é de cliente → vira **lead** no Radar e recebe só uma mensagem fixa (1 vez por dia), **sem IA**;
  - cliente → menu: **1** andamento do processo (só os liberados), **2** falar com a equipe, **3** próximos compromissos.
    Pergunta jurídica, valores ou chances → vai para a equipe ("WhatsApp: fulano espera resposta" no Radar);
  - processo em segredo de justiça → sem detalhes pelo WhatsApp;
  - a secretaria atende as conversas, mas não lê os resumos de processo.
- **IA do assistente** (`src/ia.js`): cada escritório escolhe em WhatsApp → Ajustes:
  - **Ollama** (padrão, grátis, no próprio servidor: `ollama pull qwen3:4b`, modelo Apache-2.0). Nada sai da máquina.
  - **Claude API**, **ChatGPT API** ou **Gemini API** com a chave de API do escritório (Gemini tem plano gratuito, mas
    nele o Google pode usar o conteúdo; Claude e ChatGPT são pagos por uso). Só funcionam depois de o dono **autorizar**
    o envio para a nuvem, e o provedor **não recebe o nome do cliente**. A chave fica cifrada no banco (AES-256-GCM, com a
    `RITO_CHAVE_SEGREDOS` do `.env`) e nunca volta inteira para a tela. "Testar a IA salva" usa um processo fictício.
  - **ChatGPT com a sua conta** (experimental, `src/chatgpt-conta.js`): o dono clica em "Entrar com a conta do ChatGPT",
    abre auth.openai.com/codex/device e digita o código; o servidor guarda os tokens cifrados e renova sozinho. Usa a
    assinatura do ChatGPT pelo login do aplicativo Codex: **não é oficial para outros apps**, pode parar de funcionar e a
    OpenAI pode bloquear a conta; o resumo passa pela conta pessoal de quem entrou. `IA_CONTA_CHATGPT=0` desliga no
    servidor. (Para o Claude não existe essa opção: a Anthropic proíbe usar a assinatura em apps de terceiros.)
  - **Sem IA**: vai o texto-modelo.
  O resumo é montado **com os dados do banco** (DataJud + DJEN, `src/resumo.js`); a IA só simplifica a linguagem. Se a
  resposta trouxer qualquer número que não estava nos dados (data, prazo, valor), tirar o número do processo ou prometer
  resultado, é descartada e vai o texto-modelo. Com a IA fora do ar, vai sempre o texto-modelo, que já é correto.
- **Tela de teste do WhatsApp:** `http://127.0.0.1:<PORT>/whatsapp` (`hud/whatsapp.html`): conversas no estilo do
  WhatsApp, conexão por QR, escolha da IA, secretaria e fila. Como o painel, só existe fora de produção.

| | |
|---|---|
| `GET /api/whatsapp/ia` · `PATCH /api/whatsapp/ia` | `{ provedor: ollama\|claude\|openai\|gemini\|nenhum, modelo?, chave?, aceite_nuvem? }`. Só o dono |
| `GET /api/whatsapp/ia/conta` · `POST /api/whatsapp/ia/conta/entrar` · `POST /api/whatsapp/ia/conta/sair` · `GET /api/whatsapp/ia/conta/modelos` | ChatGPT com a conta: situação do login (código e link enquanto espera), entrar, sair e modelos da conta |
| `POST /api/whatsapp/ia/testar` | testa a IA salva com um processo fictício: `{ ok, ms, texto, confiavel }` ou `{ ok: false, erro }` |

## Consultas, dados do processo, webhooks e tokens

O que uma API jurídica comercial (como a do Escavador) oferece, feito só com fontes gratuitas e oficiais (DataJud e DJEN).

### Dados do processo
| | |
|---|---|
| `GET /api/processos/:id/capa` | classe e assuntos com código da TPU do CNJ, órgão, instâncias, sistema, formato, segredo de justiça, situação (ativo/arquivado, estimada pelas movimentações), totais de movimentações e de publicações, fontes usadas e o que as fontes públicas **não** têm |
| `GET /api/processos/:id/envolvidos` | partes (polo) e advogados (OAB), juntados das publicações do DJEN (o DataJud público não traz partes) |
| `GET /api/processos/:id/resumo` | resumo técnico para o advogado, com `qualidade` (usou movimentações? publicações? processo atualizado?) |
| `GET /api/tribunais` | tribunais cobertos (índices do DataJud) e os que ficam de fora (STF, CNJ) |

### Consulta avulsa no DJEN (advogado)
| | |
|---|---|
| `GET /api/consultas/djen?oab=123456/SP` · `?parte=Nome Completo` · `?processo=CNJ` (`&de=&ate=`, até 366 dias; padrão: 90) | publicações agrupadas por processo, com `processo_id` quando o escritório já tem o processo; por nome, avisa sobre homônimos |
| `GET /api/consultas` | registro das consultas (quem, o quê, quando, quantos resultados). O responsável vê todas com `?de=todos` |

### Nome de cliente monitorado (novos processos)
Avisa quando um **cliente** aparece numa publicação de um processo que o escritório ainda não tem (ex.: foi processado e
ainda não contou). Só nome de cliente cadastrado, e só o essencial da aparição fica guardado (sem o texto).

| | |
|---|---|
| `GET/POST /api/termos` | `{ cliente_id, termo? }` (padrão: o nome do cliente; nome completo). Consulta o DJEN a cada 12 h |
| `DELETE /api/termos/:id` · `POST /api/termos/:id/consultar` | parar · consultar agora (`202`) |
| `GET /api/termos/aparicoes?novas=1` | onde o nome apareceu: processo, tribunal, polo, datas |
| `POST /api/termos/aparicoes/:id/cadastrar` · `.../ignorar` | cadastra e monitora o processo (ligado ao cliente, no polo certo) · tira do Radar |

No Radar: "Fulano apareceu num processo novo"; **alta** quando o cliente está no polo passivo.

### Webhooks (responsável)
| | |
|---|---|
| `GET/POST /api/webhooks` | `{ url: "https://...", eventos: [...] }`: devolve o `segredo` uma vez |
| `PATCH/DELETE /api/webhooks/:id` · `POST /api/webhooks/:id/testar` · `GET /api/webhooks/:id/entregas` · `POST /api/webhooks/entregas/:id/reenviar` | |

Eventos: `processo.movimentacao_nova`, `processo.nao_encontrado`, `intimacao.nova`, `cliente.novo_processo`. O corpo leva
só identificadores (nunca o texto da publicação). Cabeçalhos: `X-Rito-Evento`, `X-Rito-Entrega` e
`X-Rito-Assinatura: t=<unix>,v1=<HMAC-SHA256(segredo, "<t>.<corpo>")>`; recuse `t` com mais de 5 minutos. Só https, nunca
endereço interno (conferido na hora de conectar), sem redirecionamento; falhou, tenta de novo em 1 min, 5 min, 30 min,
2 h e 12 h.

### Tokens de API pessoais
| | |
|---|---|
| `GET/POST /api/tokens` · `DELETE /api/tokens/:id` | `{ nome, escopo: leitura\|escrita, dias? }` (padrão 90 dias): devolve o token uma vez |

Uso: `Authorization: Bearer ritopat_...`, servidor a servidor. O token age como quem o criou (mesmo papel, mesmos
processos visíveis). `leitura` só faz GET; nenhum token cria token nem troca senha.

### Comparação com o Escavador
| Escavador | Rito |
|---|---|
| Processo por número (capa, partes, movimentações, instâncias) | ✅ capa + movimentações (DataJud) e partes/advogados (DJEN). Sem valor da causa |
| Processos por OAB / por nome | ✅ consulta avulsa no DJEN (publicações). Por CPF/CNPJ: ❌ (não há fonte pública) |
| Monitoramento de processos e de novos processos | ✅ processos (DataJud + DJEN), OABs da equipe e nome de cliente |
| Diários oficiais | ✅ DJEN (diário nacional). Diários estaduais/municipais antigos: ❌ |
| Callbacks | ✅ webhooks assinados |
| Solicitar atualização no tribunal | ✅ `POST /api/processos/:id/sincronizar` (DataJud, não o site do tribunal) |
| Resumo por IA | ✅ cliente (WhatsApp) e técnico (advogado), com trava contra invenção |
| Autos e documentos | ❌ precisa de certificado digital (planejado na Parte 2) |
| Créditos por requisição | não há: é gratuito |

## Integração com o painel do escritório

Com `WHATSAPP_PROVEDOR=painel`, o número do WhatsApp fica conectado no painel (WAHA) e o Rito é o "cérebro jurídico":
decide as respostas do assistente, os lembretes e o que a equipe escreve pelo Rito. O responsável gera uma **chave de
integração** (WhatsApp → Ajustes, ou `POST /api/integracoes`); ela aparece uma vez, fica guardada como hash e pode ser
revogada. O painel chama, com `Authorization: Bearer <chave>` (servidor a servidor, nunca do navegador):

| | |
|---|---|
| `POST /api/integracao/whatsapp/conexao` | `{ situacao: conectado|desconectado, numero?, nome? }` a cada mudança e a cada ~5 min (sem sinal há 15 min = desconectado) |
| `POST /api/integracao/whatsapp/recebida` | `{ telefone | jid, nome?, texto, id? }` → `{ acao, saida: [{ id, telefone, jid, texto }] }`: envie a `saida` já |
| `GET /api/integracao/whatsapp/saida` | lembretes e mensagens da equipe para enviar (busque a cada 10–30 s) |
| `POST /api/integracao/whatsapp/saida/:id` | `{ ok: true, wa_id? }` ou `{ ok: false, erro }`: confirma. Sem confirmação em 2 min, a mensagem volta para a fila |
| `GET/POST /api/integracoes` · `DELETE /api/integracoes/:id` | (com login, só o responsável) listar, gerar e revogar chaves |

## Backup e restauração

O Rito guarda dados em dois lugares: no **PostgreSQL** e na pasta de **documentos privados** (`DOCS_PASTA`, padrão
`api/.documentos-privados`). O backup automático de bancos gerenciados (Supabase, Neon, RDS) costuma cobrir só o
banco e por uma janela limitada (em geral 7 a 30 dias, conforme o plano) — **ele não copia os arquivos em disco**.

Por isso a API traz dois comandos que juntam o dump completo do banco (`pg_dump --format=custom`) e a pasta
`DOCS_PASTA` num único arquivo `.ritobkp` cifrado com **AES-256-GCM** (chave derivada via `scrypt`), conferindo o
`sha256` de cada documento na hora de gravar e na hora de restaurar (`src/backup.js`, Issue #31).

### Pré-requisitos

- **PostgreSQL 15+ de verdade** com as ferramentas `pg_dump`, `pg_restore`, `psql` e `tar` no `PATH` (não roda sobre
  `npm run banco-local` / PGlite).
- **`RITO_CHAVE_BACKUP`** no `.env` com pelo menos 16 caracteres (ex.:
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`). **Guarde essa chave fora do servidor**,
  num cofre de senhas separado do arquivo `.ritobkp`: sem ela ninguém abre o backup.
- **`BACKUP_DATABASE_URL`** (opcional): se o `DATABASE_URL` da aplicação usa um usuário restrito sem `BYPASSRLS`, aponte
  `BACKUP_DATABASE_URL` para um usuário superusuário ou com `BYPASSRLS` — do contrário a RLS esconderia linhas e o
  script recusa fazer backup incompleto. **Quando definido, ele vale no lugar do `DATABASE_URL`** (inclusive o que está no
  `.env`), tanto no backup quanto na restauração.
- Variáveis `PG*` soltas no ambiente (`PGUSER`, `PGPASSWORD`, `PGSSLMODE`...) são ignoradas: vale só o endereço.

### Fazer o backup

```sh
cd api
npm run backup                              # grava em api/backups/rito-AAAA-MM-DD-HH-MM-SS.ritobkp (hora em UTC)
npm run backup -- /mnt/cofre/rito-hoje.ritobkp   # ou num caminho escolhido
```

- O backup nunca sobrescreve um arquivo existente e só recebe o nome final depois de cifrado por inteiro.
- **Fica fora do `.ritobkp`:** o `.env` e as sessões do WhatsApp (`.whatsapp-sessoes/` ou `WA_PASTA`; depois de
  restaurar, conecte de novo pelo QR code). Guarde a `RITO_CHAVE_SEGREDOS` no cofre de senhas: sem ela, as chaves de API
  guardadas no banco restaurado não abrem.
- A pasta de documentos só pode ter arquivos e pastas comuns: se houver um atalho (link simbólico) dentro dela, o backup
  é recusado.
- Se algum documento registrado no banco estiver faltando ou com conteúdo diferente, o `.ritobkp` **é gravado mesmo
  assim**, mas o comando mostra `ATENÇÃO` com a lista e termina com código de saída `1`: configure o alerta do agendador
  para disparar com qualquer saída diferente de `0`. A restauração faz a mesma conferência e se comporta igual.
- Em produção, agende `npm run backup` todo dia (cron ou timer do systemd), envie o `.ritobkp` para armazenamento fora
  do servidor (outro provedor/bucket) e mantenha pelo menos 30 cópias diárias.

### Restaurar do zero (testado apagando banco e documentos)

A restauração **sempre** exige um banco vazio e uma pasta `DOCS_PASTA` vazia: ela nunca apaga nem mistura dados que já
estão no ar.

1. **Prepare o destino.** Conecte no banco de manutenção (`postgres`) do servidor novo passando a senha por
   variável, nunca dentro do endereço na linha de comando (endereço com senha aparece para outros usuários no `ps`):
   ```sh
   export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres
   read -rs PGPASSWORD && export PGPASSWORD      # digite a senha (não fica no histórico)
   psql -d postgres -c "CREATE ROLE rito_app NOLOGIN;"     # só se a aplicação usa DB_PAPEL=rito_app
   psql -d postgres -c "CREATE DATABASE rito_restaurado;"
   unset PGHOST PGPORT PGUSER PGPASSWORD
   ```
   Escolha também uma pasta vazia (ou que ainda não existe) para os documentos. A restauração deixa essa pasta com
   permissão `700` (só o dono do processo lê).
2. **Aponte as variáveis e rode a restauração:**
   ```sh
   cd api
   BACKUP_DATABASE_URL="postgres://postgres@127.0.0.1:5432/rito_restaurado?sslmode=disable" \
   DOCS_PASTA="/caminho/documentos-restaurados" \
   RITO_CHAVE_BACKUP="sua-chave-do-cofre" \
   npm run restaurar -- backups/rito-2026-12-07-18-00-00.ritobkp
   ```
3. **Confira o resultado:** o script decifra e valida a integridade (tag GCM) antes de tocar no banco, executa
   `pg_restore --single-transaction --exit-on-error`, copia os documentos e confere o `sha256` de cada arquivo
   registrado em `documentos_arquivos`.
4. **Vire a aplicação** para o banco e a pasta restaurados (`DATABASE_URL` e `DOCS_PASTA`) e suba `npm start`.

### Quem consegue restaurar e quanto tempo leva

- **Quem:** qualquer responsável técnico com acesso ao banco de destino, ao arquivo `.ritobkp` e à `RITO_CHAVE_BACKUP`
  no cofre de senhas do escritório.
- **Tempo:** o teste automatizado (`testes/backup.test.js`) cria um PostgreSQL real temporário, popula dois escritórios
  e documentos, gera o `.ritobkp`, **apaga o banco e a pasta de documentos**, restaura tudo do zero e verifica RLS,
  triggers de imutabilidade (`auditoria` e `documentos_arquivos`), sequências e SHA-256 — o ciclo completo leva cerca de
  **2 segundos** em base pequena (em produção escala com o tamanho do banco e dos documentos).

## DataJud: termos de uso

Uso legal e **não comercial**; o CNJ não garante precisão nem atualidade dos dados; a chave pública pode mudar a
qualquer momento (fica no `.env`). Processos em segredo de justiça não aparecem.

## Ainda não tem (próximos passos)

- Documentos **enviados** ao cliente e não abertos (entra quando o módulo de documentos for portado).
- WhatsApp: mídia (áudio, foto, documento) só aparece como "mensagem sem texto"; aviso automático ao cliente quando
  chega novidade (hoje o advogado gera o resumo e envia).
- Envio de e-mail (recuperação de senha, confirmação de cadastro, resumo diário) e 2FA.
- Captcha no formulário público de contato (hoje: limite por IP e campo-armadilha).
