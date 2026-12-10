# Instalar o Rito no escritório

Este guia põe o Rito no ar num servidor seu, com endereço próprio e HTTPS, para a equipe usar de qualquer lugar.
Para só testar no computador, siga o "Rodar no seu computador" do [README](README.md): é mais rápido.

Leva uns 30 minutos para quem já mexeu num servidor Linux. Os exemplos usam Ubuntu 24.04 e o endereço
`painel.seuescritorio.com.br`: troque pelo seu.

## O que você precisa

- **Um servidor Linux** (VPS de qualquer provedor). Sem IA local, 2 GB de memória bastam. Com a IA rodando no próprio
  servidor (Ollama), comece com 8 GB.
- **Um domínio** com um endereço apontando para o IP do servidor (registro `A` de `painel.seuescritorio.com.br`).
- **Node.js 24+** e **PostgreSQL 15+**. O banco pode ser no próprio servidor ou gerenciado (Supabase, Neon, RDS).

## 1. Prepare o servidor

```sh
# Node.js 24
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs git postgresql caddy

# usuário só para o Rito
sudo useradd --system --create-home --home-dir /opt/rito --shell /usr/sbin/nologin rito
```

## 2. Crie o banco

O Rito separa os escritórios no próprio banco (Row Level Security). Para isso a aplicação usa um papel sem privilégios,
o `rito_app`, que o usuário dono do banco assume a cada conexão:

```sh
sudo -u postgres psql <<'SQL'
CREATE USER rito WITH PASSWORD 'troque-por-uma-senha-forte';
CREATE DATABASE rito OWNER rito;
CREATE ROLE rito_app NOLOGIN;
GRANT rito_app TO rito;
SQL
```

As tabelas e as permissões do `rito_app` são criadas sozinhas quando a API sobe.

> **Banco gerenciado (Supabase, Neon…)?** Rode só as duas últimas linhas no editor SQL do provedor, trocando `rito` pelo
> usuário da conexão, e use o endereço de conexão que ele fornece.

## 3. Baixe o Rito e configure a API

```sh
sudo -u rito git clone https://github.com/matheusmongarde/rito.git /opt/rito/app
cd /opt/rito/app/api
sudo -u rito npm ci
sudo -u rito cp .env.example .env
sudo -u rito nano .env
```

No `.env`, preencha pelo menos:

```ini
DATABASE_URL=postgres://rito:troque-por-uma-senha-forte@127.0.0.1:5432/rito
DB_PAPEL=rito_app
HOST=127.0.0.1
PORT=3000
COOKIE_SECURE=1
TRUST_PROXY=1
# chaves geradas com: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
RITO_CHAVE_SEGREDOS=
RITO_CHAVE_BACKUP=
# chave pública do DataJud: https://datajud-wiki.cnj.jus.br/api-publica/acesso
DATAJUD_API_KEY=
```

Guarde o `RITO_CHAVE_BACKUP` também **fora do servidor** (num cofre de senhas): sem ele ninguém abre os backups.
As outras opções (WhatsApp, IA, monitoramento) estão explicadas no próprio `.env.example`.

## 4. Gere o painel

```sh
cd /opt/rito/app/painel
sudo -u rito npm ci
sudo -u rito npm run build      # gera painel/dist
```

## 5. Deixe a API sempre ligada

Crie `/etc/systemd/system/rito.service`:

```ini
[Unit]
Description=Rito API
After=network.target postgresql.service

[Service]
User=rito
WorkingDirectory=/opt/rito/app/api
ExecStart=/usr/bin/node --env-file-if-exists=.env server.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now rito
journalctl -u rito -f           # deve mostrar as migrações e a API ouvindo na porta 3000
```

## 6. Ponha no ar com HTTPS

O Caddy serve o painel, manda `/api` para a API e tira o certificado HTTPS sozinho. Troque o `/etc/caddy/Caddyfile` por:

```caddy
painel.seuescritorio.com.br {
	encode zstd gzip

	handle /api/* {
		reverse_proxy 127.0.0.1:3000
	}

	handle_path /landing/* {
		root * /opt/rito/app/landing
		file_server
	}

	handle {
		root * /opt/rito/app/painel/dist
		try_files {path} /index.html
		file_server
	}
}
```

```sh
sudo systemctl reload caddy
```

## 7. Crie o escritório

Abra `https://painel.seuescritorio.com.br`. Na primeira vez, o painel mostra o passo a passo para criar o escritório e a
sua conta de responsável. Depois disso o cadastro se fecha sozinho; você cadastra a equipe em **Escritório › Equipe**.

## Depois de instalar

- **WhatsApp:** o padrão é o simulador (nada sai do servidor). Para atender de verdade, veja as opções em
  `WHATSAPP_PROVEDOR` no `.env.example`. O assistente de atendimento vem desligado: ligue no botão **Ligar assistente**,
  na tela do WhatsApp.
- **IA (opcional):** cada escritório escolhe em **Configurações › WhatsApp › IA**: Ollama no próprio servidor, Claude,
  ChatGPT, Gemini ou nenhuma. Sem IA, o Rito funciona com textos-modelo.
- **Site do escritório:** edite em **Configurações › Site**. Para publicar no domínio principal, veja o
  [`landing/README.md`](landing/README.md).
- **Backup:** `npm run backup` (na pasta `api`) gera um arquivo `.ritobkp` cifrado com o banco e os documentos.
  Agende todo dia e copie o arquivo para fora do servidor. Detalhes e restauração no [`api/README.md`](api/README.md#backup-e-restauração).

## Atualizar

```sh
cd /opt/rito/app
sudo -u rito git pull
cd api && sudo -u rito npm ci
cd ../painel && sudo -u rito npm ci && sudo -u rito npm run build
sudo systemctl restart rito     # as migrações novas rodam ao subir
```

Faça um backup antes de cada atualização.

## Deu problema?

- **A API não sobe e fala em "passa por cima da RLS":** falta `DB_PAPEL=rito_app` no `.env` ou o `GRANT rito_app TO rito`.
- **Entra e cai fora logo em seguida:** sem HTTPS, o `COOKIE_SECURE=1` impede o login. Confira se o Caddy tirou o
  certificado (`journalctl -u caddy`).
- **Outros erros:** veja o fim do [`painel/README.md`](painel/README.md) ou abra uma issue com o trecho do
  `journalctl -u rito` (sem senhas nem dados de clientes).
