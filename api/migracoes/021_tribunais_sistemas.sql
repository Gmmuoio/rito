-- Tribunal e sistema como dado: o mapa "tribunal → sistema eletrônico" muda (migrações para o eproc em andamento),
-- então fica numa tabela editável, com a data da última conferência e a fonte, em vez de espalhado no código.
-- É a mesma para todos os escritórios (sem RLS): a aplicação só lê; quem mantém edita por migração ou SQL com o papel
-- dono das tabelas, sempre atualizando conferido_em e fonte.
CREATE TABLE tribunais_sistemas (
  sigla         text PRIMARY KEY,                   -- índice do DataJud: tjsp, trf4, trt2...
  nome          text NOT NULL,
  uf            text,                               -- vazio para tribunal com sede em mais de uma UF ou nacional
  segmento      text NOT NULL CHECK (segmento IN ('estadual', 'federal', 'trabalho', 'eleitoral', 'militar', 'superior')),
  sistemas      text[] NOT NULL DEFAULT '{}',       -- pje, eproc, esaj, projudi, outro (o principal primeiro)
  mni_pje       boolean NOT NULL DEFAULT false,     -- o Rito consegue consultar pelo MNI do PJe com a credencial do advogado
  fuso_mni      text NOT NULL DEFAULT '-03:00' CHECK (fuso_mni ~ '^[+-](0\d|1[0-4]):[0-5]\d$'),  -- fuso do dataHora no MNI
  observacao    text,
  fonte         text,                               -- URL de onde a informação foi conferida
  conferido_em  date                                -- vazio: ainda não conferido
);

-- Carga inicial: pesquisa de 07/12/2026 em fontes oficiais (tribunais, CNJ, CSJT) e, quando indicado, imprensa.
-- conferido_em vazio = não reverificado em fonte oficial nesta pesquisa (confirme antes de confiar).
-- mni_pje: o tribunal usa PJe (onde o MNI aceita a credencial do advogado; alguns, como o TJMA, pedem credenciamento).
-- Fora do PJe (e-SAJ, eproc, Projudi) não há MNI com credencial individual de advogado: só credenciamento
-- institucional, quase sempre de órgão público. Para esses, o Rito usa DJEN e DataJud.
INSERT INTO tribunais_sistemas (sigla, nome, uf, segmento, sistemas, mni_pje, observacao, fonte, conferido_em) VALUES
('tjac', 'Tribunal de Justiça do Acre', 'AC', 'estadual', '{eproc,esaj}', false, 'Migração do acervo do e-SAJ para o eproc até o fim de 2026.', 'https://webdev.tjac.jus.br/wp-content/uploads/2026/02/ATA-COPDI-21-01-2026.pdf', '2026-12-07'),
('tjal', 'Tribunal de Justiça de Alagoas', 'AL', 'estadual', '{esaj,eproc}', false, 'eproc implantado aos poucos; e-SAJ ao menos até o fim de 2026.', 'https://diati.tjal.jus.br/wp-content/uploads/2025/DFD-SOFTPLAN.pdf', '2026-12-07'),
('tjam', 'Tribunal de Justiça do Amazonas', 'AM', 'estadual', '{projudi,esaj}', false, 'Migração do SAJ para o Projudi concluída; e-SAJ residual; eproc em estudo.', 'https://www.tjam.jus.br/index.php/menu/sala-de-imprensa/16504-tjam-conclui-migracao-do-sistema-saj-para-o-projudi-com-nove-meses-de-antecedencia', '2026-12-07'),
('tjap', 'Tribunal de Justiça do Amapá', 'AP', 'estadual', '{outro,pje}', true, 'Sistema próprio (Tucujuris); PJe em parte (ex.: Turma Recursal).', 'https://www.cnj.jus.br/pje-amapa-oficializa-adesao-ao-processo-judicial-eletronico/', '2026-12-07'),
('tjba', 'Tribunal de Justiça da Bahia', 'BA', 'estadual', '{pje,eproc}', true, 'eproc em piloto desde 11/11/2025. Uso atual do Projudi não confirmado.', 'https://www.tjba.jus.br/portaleproc/cronograma/', '2026-12-07'),
('tjce', 'Tribunal de Justiça do Ceará', 'CE', 'estadual', '{pje,esaj}', true, 'Migração do SAJ para o PJe em ciclos; criminal em 2026.', 'https://www.tjce.jus.br/?p=804602', '2026-12-07'),
('tjdft', 'Tribunal de Justiça do Distrito Federal e dos Territórios', 'DF', 'estadual', '{pje}', true, 'Não reverificado.', NULL, NULL),
('tjes', 'Tribunal de Justiça do Espírito Santo', 'ES', 'estadual', '{pje}', true, 'Acordo com o TRF4 para o eproc (2025), sem cronograma.', 'https://www.tjes.jus.br/?p=195445', '2026-12-07'),
('tjgo', 'Tribunal de Justiça de Goiás', 'GO', 'estadual', '{projudi,outro}', false, 'Projudi e PJD (2º grau) em unificação.', 'https://docs.tjgo.jus.br/institucional/departamentos/sge/comissoes/CGTIC/ATA_CGTIC_19042024.pdf', '2026-12-07'),
('tjma', 'Tribunal de Justiça do Maranhão', 'MA', 'estadual', '{pje}', true, 'Consulta automatizada pelo MNI pede credenciamento por ofício.', 'https://www.tjma.jus.br/midia/tecnologia/pagina/hotsite/509869/acesso-automatizado', '2026-12-07'),
('tjmg', 'Tribunal de Justiça de Minas Gerais', 'MG', 'estadual', '{eproc,pje}', true, 'eproc cível concluído em 25/5/2026; acervo do PJe migra até 04/2027; criminal a partir de 04/2027.', 'https://www.tjmg.jus.br/portal-tjmg/noticias/judiciario-mineiro-conclui-implantacao-do-eproc-civel.htm', '2026-12-07'),
('tjms', 'Tribunal de Justiça de Mato Grosso do Sul', 'MS', 'estadual', '{eproc,esaj}', false, 'eproc desde 11/2025; cível em todas as comarcas (imprensa).', 'https://midiamax.com.br/politica/transparencia/2026/tjms-conclui-implantacao-novo-sistema-processual-11-meses/', '2026-12-07'),
('tjmt', 'Tribunal de Justiça de Mato Grosso', 'MT', 'estadual', '{pje}', true, 'WSDL do MNI conferido em 07/12/2026.', 'https://www.tjmt.jus.br/noticias/2022/3/judiciario-mato-grosso-mais-um-passo-rumo-a-plataforma-unica-processos', '2026-12-07'),
('tjpa', 'Tribunal de Justiça do Pará', 'PA', 'estadual', '{pje}', true, 'Não reverificado.', NULL, NULL),
('tjpb', 'Tribunal de Justiça da Paraíba', 'PB', 'estadual', '{pje}', true, 'Não reverificado.', NULL, NULL),
('tjpe', 'Tribunal de Justiça de Pernambuco', 'PE', 'estadual', '{pje}', true, 'Não reverificado.', 'https://www.cnj.jus.br/tjpe-conclui-migracao-do-pje-do-1o-grau-para-nuvem/', NULL),
('tjpi', 'Tribunal de Justiça do Piauí', 'PI', 'estadual', '{pje}', true, 'Não reverificado.', NULL, NULL),
('tjpr', 'Tribunal de Justiça do Paraná', 'PR', 'estadual', '{projudi,eproc}', false, 'Adesão ao eproc em 17/10/2025; Projudi vedado para ações novas nas unidades já no eproc. MNI do Projudi (SCMPP) só com adesão formal e só processos públicos.', 'https://www.cnj.jus.br/com-apoio-do-cnj-tribunal-de-justica-do-parana-adere-a-novo-sistema-processual-eletronico/', '2026-12-07'),
('tjrj', 'Tribunal de Justiça do Rio de Janeiro', 'RJ', 'estadual', '{eproc,outro,pje}', true, 'eproc desde 30/9/2024; DCP legado; Juizados e Criminal replanejados (Aviso 38/2026).', 'https://www.tjrj.jus.br/noticias/noticia/-/visualizar-conteudo/5111210/405729231', '2026-12-07'),
('tjrn', 'Tribunal de Justiça do Rio Grande do Norte', 'RN', 'estadual', '{pje}', true, 'Não reverificado.', NULL, NULL),
('tjro', 'Tribunal de Justiça de Rondônia', 'RO', 'estadual', '{pje}', true, 'Projudi descontinuado.', 'https://www.cnj.jus.br/projudi-desativado-corregedoria-autoriza-descontinuidade-do-sistema/', '2026-12-07'),
('tjrr', 'Tribunal de Justiça de Roraima', 'RR', 'estadual', '{projudi}', false, 'Projudi em uso em 2025; migração para o PJe não confirmada.', 'https://tjrr.jus.br/images/sti/docspdf/Manual_para_DJEN_e_DJE.pdf', '2026-12-07'),
('tjrs', 'Tribunal de Justiça do Rio Grande do Sul', 'RS', 'estadual', '{eproc}', false, NULL, 'https://www.tjrs.jus.br/novo/eproc/duvidas-frequentes/', '2026-12-07'),
('tjsc', 'Tribunal de Justiça de Santa Catarina', 'SC', 'estadual', '{eproc}', false, 'e-SAJ descontinuado em 07/08/2023. MNI do eproc só para procuradorias cadastradas.', 'https://www.tjsc.jus.br/web/processo-eletronico-eproc/perguntas-frequentes', '2026-12-07'),
('tjse', 'Tribunal de Justiça de Sergipe', 'SE', 'estadual', '{outro}', false, 'Sistema próprio; aderiu ao eproc, sem cronograma localizado.', 'https://www.tjmg.jus.br/portal-tjmg/noticias/quatro-tribunais-de-justica-do-pais-passarao-a-usar-o-sistema-eproc.htm', '2026-12-07'),
('tjsp', 'Tribunal de Justiça de São Paulo', 'SP', 'estadual', '{esaj,eproc}', false, 'Migração do e-SAJ para o eproc desde 31/3/2025, em 8 ciclos (datas dos ciclos 3 a 8 não confirmadas); execução criminal vai para o SEEU.', 'https://www.tjsp.jus.br/eproc?aba=Cronograma', '2026-12-07'),
('tjto', 'Tribunal de Justiça do Tocantins', 'TO', 'estadual', '{eproc}', false, NULL, 'https://www.revistas.unisinos.br/index.php/rden/article/download/27202/60749882/60802659', '2026-12-07'),
('trf1', 'Tribunal Regional Federal da 1ª Região', NULL, 'federal', '{pje}', true, 'Não reverificado em fonte oficial.', 'https://www.trf1.jus.br/trf1/pje/perguntas-frequentes', NULL),
('trf2', 'Tribunal Regional Federal da 2ª Região', NULL, 'federal', '{eproc}', false, NULL, 'https://www.trf2.jus.br/trf2/artigo/coport/cadastramento-de-advogados', '2026-12-07'),
('trf3', 'Tribunal Regional Federal da 3ª Região', NULL, 'federal', '{pje}', true, 'Não reverificado.', 'https://www.trf3.jus.br/pje/acesso-ao-sistema', NULL),
('trf4', 'Tribunal Regional Federal da 4ª Região', NULL, 'federal', '{eproc}', false, 'Origem do eproc.', 'https://www.trf4.jus.br/eproc', '2026-12-07'),
('trf5', 'Tribunal Regional Federal da 5ª Região', NULL, 'federal', '{pje}', true, 'Não reverificado.', 'https://www.trf5.jus.br/index.php/pje?action=acesso-pje', NULL),
('trf6', 'Tribunal Regional Federal da 6ª Região', 'MG', 'federal', '{eproc,pje}', true, 'PJe legado só para consulta.', 'https://portal.trf6.jus.br/consulta-eproc/', '2026-12-07'),
('stj', 'Superior Tribunal de Justiça', NULL, 'superior', '{outro}', false, 'Central do Processo Eletrônico (CPE).', 'https://www.stj.jus.br/sites/portalp/Processos/peticionamento', '2026-12-07'),
('stf', 'Supremo Tribunal Federal', NULL, 'superior', '{outro}', false, 'Peticionamento próprio.', 'https://noticias.stf.jus.br/?p=94122', '2026-12-07'),
('tse', 'Tribunal Superior Eleitoral', NULL, 'eleitoral', '{pje}', true, NULL, 'https://www.cnj.jus.br/pje-sistema-chega-a-todas-as-zonas-eleitorais-do-pais-ate-o-fim-de-2019/', '2026-12-07');

-- Justiça do Trabalho: PJe-JT nas 24 Regiões desde 2012
INSERT INTO tribunais_sistemas (sigla, nome, uf, segmento, sistemas, mni_pje, observacao, fonte, conferido_em)
SELECT 'trt' || n, 'Tribunal Regional do Trabalho da ' || n || 'ª Região', NULL, 'trabalho', '{pje}', true, 'PJe-JT.', 'https://www.csjt.jus.br/web/csjt/historico', DATE '2026-12-07'
FROM generate_series(1, 24) AS n;

-- Justiça Eleitoral: PJe em todas as zonas desde 2019 (índice do DataJud: tre-sp, tre-mg...)
INSERT INTO tribunais_sistemas (sigla, nome, uf, segmento, sistemas, mni_pje, observacao, fonte, conferido_em)
SELECT 'tre-' || lower(uf), 'Tribunal Regional Eleitoral (' || uf || ')', uf, 'eleitoral', '{pje}', true, NULL,
  'https://www.cnj.jus.br/pje-sistema-chega-a-todas-as-zonas-eleitorais-do-pais-ate-o-fim-de-2019/', DATE '2026-12-07'
FROM unnest(ARRAY['AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO']) AS uf;
