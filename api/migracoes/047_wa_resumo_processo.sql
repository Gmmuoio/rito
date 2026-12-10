-- Resumo de processo que o advogado manda pela tela do processo (avisar-cliente) sai com autor 'equipe' (fica registrado
-- quem mandou), mas é conteúdo jurídico: a marca deixa a caixa de entrada esconder o texto de quem não lê processo
-- (secretaria, quem vê só processos selecionados), como já faz com o resumo da IA/modelo.
ALTER TABLE wa_mensagens ADD COLUMN IF NOT EXISTS resumo_processo boolean NOT NULL DEFAULT false;

-- os já enviados: a auditoria guarda o id da mensagem de cada avisar-cliente
UPDATE wa_mensagens m SET resumo_processo = true
  FROM auditoria a
  WHERE a.acao = 'whatsapp.avisar_cliente' AND a.conta_id = m.conta_id AND a.depois->>'mensagem_id' = m.id::text;
