# Créditos

Tudo que o Rito incorpora de outros projetos e APIs. Adicione uma linha ao plugar algo novo.

| projeto / API | link | licença / termos | para que usamos |
| --- | --- | --- | --- |
| Bricolage Grotesque (fonte) | https://github.com/ateliertriay/bricolage | SIL OFL 1.1 | nome na logo |
| Open Bot Avatar | https://github.com/DominikScholz/open-bot-avatar | MIT | mascote |
| Instrument Serif e Inter Tight (fontes) | https://github.com/Instrument/instrument-serif · https://github.com/rsms/inter | SIL OFL 1.1 | textos da landing |
| Fotos da landing (Pexels e geradas por IA) | ver [landing/CREDITOS.md](landing/CREDITOS.md) | Licença Pexels / uso livre | imagens da landing |
| API Pública do DataJud (CNJ) | https://datajud-wiki.cnj.jus.br/api-publica/ | Termo de uso v1.2 do CNJ: uso legal e não comercial; sem garantia de precisão | monitoramento de processos (`api/`) |
| API de Comunicações Processuais do DJEN (CNJ) | https://comunica.pje.jus.br | pública (Resolução CNJ 455/2022); limite de 20 consultas por janela | intimações por OAB e por processo (`api/`) |
| node-postgres (`pg`) | https://github.com/brianc/node-postgres | MIT | acesso ao PostgreSQL (`api/`) |
| Baileys | https://github.com/WhiskeySockets/Baileys | MIT (cliente **não oficial** do WhatsApp: os termos do WhatsApp não permitem; só para teste) | login por QR e mensagens do WhatsApp (`api/`, opcional) |
| node-qrcode | https://github.com/soldair/node-qrcode | MIT | imagem do QR code de login (`api/`, opcional) |
| Ollama | https://github.com/ollama/ollama | MIT | IA local e gratuita do assistente (roda à parte, no servidor) |
| Qwen3 4B (modelo) | https://huggingface.co/Qwen/Qwen3-4B | Apache-2.0 | modelo padrão do assistente (via Ollama) |
| Koharu | https://github.com/mayocream/koharu | Apache-2.0 | referência do login "entrar com o ChatGPT" por código de dispositivo (protocolo portado para `api/src/chatgpt-conta.js`) |
| PGlite e pglite-socket | https://github.com/electric-sql/pglite | Apache-2.0 | banco local de desenvolvimento e testes (`api/`, só em desenvolvimento) |
| React, Vite, Tailwind CSS e Lucide | https://react.dev · https://vite.dev · https://tailwindcss.com · https://lucide.dev | MIT | esqueleto leve do painel (`painel/`) |
