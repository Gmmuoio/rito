# Implantação do Rito (servidor Linux)

Modelos conferidos no servidor de teste (Ubuntu 24.04, Node 22, PostgreSQL 16, Caddy).

1. **Banco:** dois papéis. O dono das tabelas (`rito_dono`, com `BYPASSRLS`, só para migrar) e o da aplicação
   (`rito_app`, sem esses poderes). No `.env`: `DATABASE_URL` com o dono e `DB_PAPEL=rito_app`. A API se recusa a
   subir se o papel efetivo passar por cima da RLS. Postgres só em `localhost`, autenticação `scram-sha-256`.
2. **`.env`** com permissão 600, dono `rito`. Obrigatórios em produção: `NODE_ENV=production`, `RITO_CHAVE_SEGREDOS`
   (32 bytes aleatórios em base64), `RITO_URL_PUBLICA=https://...`, `TRUST_PROXY=1` (atrás do Caddy). Não use
   `MNI_PERMITIR_TESTE`, `WEBHOOK_PERMITIR_*` nem `PERMITIR_PAPEL_SEM_RLS` em produção.
3. **Serviço:** `rito.service` em `/etc/systemd/system/` e `endurecer.conf` em `/etc/systemd/system/rito.service.d/`.
   Confira com `systemd-analyze security rito` (esperado: 1.x OK).
4. **Site:** `site.caddy` (HTTPS automático, cabeçalhos de segurança, corpo até 9 MB para o Rito Coletor).
   `caddy validate` antes de `systemctl reload caddy`.
5. **Servidor:** só 22, 80 e 443 abertos (ufw), SSH só com chave, fail2ban e atualizações automáticas de segurança.
6. **Cópia do banco:** `pg_dump` diário cifrado para fora do servidor (o Rito guarda dados de clientes: LGPD).
7. **CI:** `.github/workflows/api.yml` roda os testes, o `npm audit` e a busca de segredos em cada PR.
