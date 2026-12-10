-- Jurimetria da carteira: o valor da causa é o único dado que faltava na capa para medir a carteira em dinheiro.
-- O DataJud/MNI traz esse valor; a coleta pelo MNI (que grava valor_causa) está noutra frente e pode entrar depois.
-- IF NOT EXISTS: se a migração do MNI já tiver criado a coluna (mesmo tipo), esta vira um nada; se entrar antes, o MNI
-- a reaproveita. Assim a jurimetria não depende daquela frente para subir.
ALTER TABLE processos ADD COLUMN IF NOT EXISTS valor_causa numeric(16, 2);
