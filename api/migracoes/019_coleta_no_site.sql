-- Coleta direto no site, sem baixar nada: usa a credencial do PJe do advogado já guardada (CPF + senha e/ou
-- certificado A1, cifrados). O Rito Coletor continua para o token A3, cuja chave não sai do computador.
ALTER TABLE coletas ADD COLUMN modo text NOT NULL DEFAULT 'coletor' CHECK (modo IN ('coletor', 'servidor'));
