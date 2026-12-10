# Como contribuir

1. **Abra uma issue antes** de começar algo grande, para ninguém fazer a mesma coisa duas vezes.
2. **Branch + PR.** Nada direto na `main`. Antes de abrir o PR, rode `npm test` na `api/` e `npm run build` no `painel/`.
3. **Incorporou um projeto ou uma API?** Anote em [CREDITOS.md](CREDITOS.md): nome, link e licença. MIT, Apache e BSD
   são tranquilas; GPL e AGPL obrigam a abrir tudo que for usado junto.
4. **Só API oficial ou pública.** Raspar site que proíbe nos termos de uso pode virar processo contra quem distribui.
5. **Nada de dado real de cliente nem de segredo** no código, nos testes ou nos prints. Segredo vai no `.env`, que nunca
   vai para o Git. Subiu uma chave por engano? Troque a chave na hora no serviço de origem e avise pelo
   [SECURITY.md](SECURITY.md): apagar o commit não basta.
6. **Site dentro da OAB:** sem promessa de resultado, sem preço como chamariz e sem captação (Provimento 205/2021).
