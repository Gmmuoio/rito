-- Prova do consentimento do formulário público da landing (LGPD, art. 8º, §2º: cabe ao controlador provar).
-- Só os leads vindos do formulário têm esses campos; os antigos e os cadastrados à mão ficam vazios.
-- O número 023 evita colisão com as migrações 011–022 dos PRs de MNI e calendários.
ALTER TABLE leads ADD COLUMN consentiu_em timestamptz;
ALTER TABLE leads ADD COLUMN politica_versao text;
