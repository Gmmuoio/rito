-- Conferência do arquivo do Rito Coletor: o programa calcula o SHA-256 do próprio arquivo e manda no "olá"; o
-- servidor compara com o que publicou para este endereço (GET /api/coletor/programa). Diferente = arquivo trocado ou
-- editado depois de baixar: a tela avisa. (Numerada 028 para não colidir com 024 do editor nem 025–027 da #48.)
ALTER TABLE coletores ADD COLUMN arquivo_sha256 text;
ALTER TABLE coletores ADD COLUMN arquivo_confere boolean;   -- null = coletor antigo, que ainda não manda o hash
