// Seed de desenvolvimento com dados 100% FICTÍCIOS (Issue #32 · Regra 3 do README).
// Cria do zero: 2 escritórios (para testar isolamento RLS), 5 usuários (todos os papéis, com processos
// liberados para a estagiária), 15 clientes (CPFs/CNPJs válidos inventados), 10 processos (CNJs válidos,
// com monitorar=false para não consultar o DataJud), movimentações, prazos, leads, documentos e honorários.
//
// Uso:
//   npm run banco-local   # terminal 1
//   npm run seed          # terminal 2
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { abrirBanco, banco, comConta, fecharBanco, linha, query, transacao } from '../src/db.js';
import { migrar } from '../src/migrar.js';
import { hashSenha } from '../src/auth.js';

const PASTA_API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOSTS_LOCAIS = new Set(['127.0.0.1', 'localhost', '::1', '']);

export function validarAmbienteSeed(env = process.env) {
  if (env.SEED_CONFIRMA === '1') return;
  if (env.NODE_ENV === 'production') {
    throw new Error('Seed recusado em NODE_ENV=production (cria usuários com senha pública). Use apenas em desenvolvimento ou defina SEED_CONFIRMA=1.');
  }
  const urlStr = String(env.DATABASE_URL || '').trim();
  if (!urlStr) return;
  let host = '';
  try {
    host = new URL(urlStr).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    throw new Error('DATABASE_URL inválida para rodar o seed.');
  }
  if (!HOSTS_LOCAIS.has(host)) {
    throw new Error(`Seed recusado fora de banco local (host "${host}"). Para forçar conscientemente, defina SEED_CONFIRMA=1.`);
  }
}

export function gerarCpfFicticio(base9) {
  const digits = String(base9).padStart(9, '0').slice(0, 9);
  const calc = (s) => {
    let soma = 0;
    for (let i = 0; i < s.length; i++) soma += Number(s[i]) * (s.length + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  const d1 = calc(digits);
  const d2 = calc(`${digits}${d1}`);
  return `${digits}${d1}${d2}`;
}

export function gerarCnpjFicticio(base12) {
  const digits = String(base12).padStart(12, '0').slice(0, 12);
  const calc = (s, pesos) => {
    const soma = pesos.reduce((a, p, i) => a + p * Number(s[i]), 0);
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = calc(digits, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = calc(`${digits}${d1}`, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${digits}${d1}${d2}`;
}

export function gerarCnjFicticio(seq7, ano4, j1, tr2, orig4) {
  const s = String(seq7).padStart(7, '0');
  const num = `${s}${ano4}${j1}${tr2}${orig4}00`;
  let rem = 0;
  for (const ch of num) rem = (rem * 10 + Number(ch)) % 97;
  const dv = String(98 - rem).padStart(2, '0');
  return {
    formatado: `${s}-${dv}.${ano4}.${j1}.${tr2}.${orig4}`,
    limpo: `${s}${dv}${ano4}${j1}${tr2}${orig4}`,
  };
}

function isoOffset(dias) {
  return new Date(Date.now() + dias * 86400000).toISOString().slice(0, 10);
}

const CLIENTES_ESCRITORIO_1 = [
  ['Clara Mendes (teste)', 'PF', gerarCpfFicticio('111222331')],
  ['Roberto Alencar (teste)', 'PF', gerarCpfFicticio('111222332')],
  ['Patrícia Duarte (teste)', 'PF', gerarCpfFicticio('111222333')],
  ['Marcos Vinícius Prado (teste)', 'PF', gerarCpfFicticio('111222334')],
  ['Helena Vasconcelos (teste)', 'PF', gerarCpfFicticio('111222335')],
  ['Eduardo Nogueira (teste)', 'PF', gerarCpfFicticio('111222336')],
  ['Sofia Cavalcanti (teste)', 'PF', gerarCpfFicticio('111222337')],
  ['Thiago Azevedo (teste)', 'PF', gerarCpfFicticio('111222338')],
  ['Aline Ferraz (teste)', 'PF', gerarCpfFicticio('111222339')],
  ['Construtora Horizonte Ltda. (teste)', 'PJ', gerarCnpjFicticio('102030400001')],
  ['Padaria Estrela do Sul Ltda. (teste)', 'PJ', gerarCnpjFicticio('102030400002')],
  ['Clínica Vida Plena S/S (teste)', 'PJ', gerarCnpjFicticio('102030400003')],
];

const CLIENTES_ESCRITORIO_2 = [
  ['Juliana Ramos (teste)', 'PF', gerarCpfFicticio('222333441')],
  ['Bruno Monteiro (teste)', 'PF', gerarCpfFicticio('222333442')],
  ['Transportadora Atlas Ltda. (teste)', 'PJ', gerarCnpjFicticio('203040500001')],
];

const PROCESSOS_SPEC = [
  // Ano 2099 e origem 0000: CNJ estruturalmente válido mas impossível de coincidir com processo real
  { seq: '0000001', ano: '2099', j: '8', tr: '26', orig: '0000', trib: 'tjsp', seg: '8', classe: 'Procedimento Comum Cível', orgao: '14ª Vara Cível · Foro Central SP' },
  { seq: '0000002', ano: '2099', j: '8', tr: '26', orig: '0000', trib: 'tjsp', seg: '8', classe: 'Ação de Alimentos', orgao: '3ª Vara da Família e Sucessões SP' },
  { seq: '0000003', ano: '2099', j: '8', tr: '26', orig: '0000', trib: 'tjsp', seg: '8', classe: 'Execução de Título Extrajudicial', orgao: '2ª Vara Cível de Santo Amaro' },
  { seq: '0000004', ano: '2099', j: '5', tr: '02', orig: '0000', trib: 'trt2', seg: '5', classe: 'Ação Trabalhista - Rito Ordinário', orgao: '42ª Vara do Trabalho de São Paulo' },
  { seq: '0000005', ano: '2099', j: '5', tr: '02', orig: '0000', trib: 'trt2', seg: '5', classe: 'Ação Trabalhista - Rito Sumaríssimo', orgao: '15ª Vara do Trabalho de São Paulo' },
  { seq: '0000006', ano: '2099', j: '4', tr: '03', orig: '0000', trib: 'trf3', seg: '4', classe: 'Mandado de Segurança Cível', orgao: '6ª Vara Federal Previdenciária SP' },
  { seq: '0000007', ano: '2099', j: '4', tr: '03', orig: '0000', trib: 'trf3', seg: '4', classe: 'Procedimento do Juizado Especial Cível', orgao: '2º Juizado Especial Federal SP' },
  { seq: '0000008', ano: '2099', j: '8', tr: '13', orig: '0000', trib: 'tjmg', seg: '8', classe: 'Inventário', orgao: '1ª Vara de Sucessões de Belo Horizonte' },
];

const PROCESSOS_ESC_2 = [
  { seq: '0000009', ano: '2099', j: '8', tr: '26', orig: '0000', trib: 'tjsp', seg: '8', classe: 'Ação de Cobrança', orgao: '8ª Vara Cível · Foro Central SP' },
  { seq: '0000010', ano: '2099', j: '5', tr: '02', orig: '0000', trib: 'trt2', seg: '5', classe: 'Ação Trabalhista - Rito Ordinário', orgao: '8ª Vara do Trabalho de São Paulo' },
];

async function criarEscritorio(nomeEscritorio, usuarios) {
  const existente = (await banco().query('SELECT id FROM contas WHERE nome = $1', [nomeEscritorio])).rows[0];
  if (existente) {
    const dono = (await banco().query(`SELECT id FROM usuarios WHERE conta_id = $1 AND papel = 'dono' LIMIT 1`, [existente.id])).rows[0];
    return { contaId: existente.id, donoId: dono?.id, porPapel: {}, novo: false };
  }
  const cliente = await banco().connect();
  try {
    await cliente.query('BEGIN');
    const conta = (await cliente.query('INSERT INTO contas (nome) VALUES ($1) RETURNING id', [nomeEscritorio])).rows[0];
    let donoId = null;
    const porPapel = {};
    for (const u of usuarios) {
      const hash = await hashSenha(u.senha);
      const criado = (
        await cliente.query(
          `INSERT INTO usuarios (conta_id, nome, email, senha_hash, papel, oab, acesso_processos)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [conta.id, u.nome, u.email, hash, u.papel, u.oab || null, u.papel === 'estagiario' ? 'selecionados' : 'todos'],
        )
      ).rows[0];
      porPapel[u.papel] = criado.id;
      if (u.papel === 'dono') donoId = criado.id;
    }
    await cliente.query('COMMIT');
    return { contaId: conta.id, donoId, porPapel, novo: true };
  } catch (e) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    cliente.release();
  }
}

async function popularEscritorioAtomico(esc, fn) {
  try {
    await comConta(esc.contaId, () => transacao(fn), { usuarioId: esc.donoId, veTodos: true });
  } catch (e) {
    // Se algo falhar no meio, remove a conta recém-criada para não deixar demo pela metade
    await banco().query('DELETE FROM contas WHERE id = $1', [esc.contaId]).catch(() => {});
    throw e;
  }
}

async function popular() {
  validarAmbienteSeed();
  abrirBanco();
  try {
    await migrar(path.join(PASTA_API, 'migracoes'));

    // Escritório 1 (principal para demonstração; OABs fictícias de teste)
    const esc1 = await criarEscritorio('Nogueira & Vasconcelos Advocacia (Demo)', [
      { nome: 'Marina Nogueira', email: 'marina@exemplo.test', senha: 'RitoDemo2026', papel: 'dono', oab: '123456/SP' },
      { nome: 'Lucas Vasconcelos', email: 'lucas@exemplo.test', senha: 'RitoDemo2026', papel: 'advogado', oab: '234567/SP' },
      { nome: 'Beatriz Salles', email: 'beatriz@exemplo.test', senha: 'RitoDemo2026', papel: 'estagiario' },
      { nome: 'Camila Rocha', email: 'camila@exemplo.test', senha: 'RitoDemo2026', papel: 'secretaria' },
    ]);

    // Escritório 2 (para provar isolamento RLS do passo 7 da demo #34)
    const esc2 = await criarEscritorio('Mendes & Silva Associados (Demo 2)', [
      { nome: 'Carlos Mendes', email: 'carlos@escritorio2.test', senha: 'RitoDemo2026', papel: 'dono', oab: '345678/RJ' },
    ]);

    if (!esc1.novo && !esc2.novo) {
      console.log('Seed já aplicado anteriormente (escritórios demo encontrados).');
      return;
    }

    const temHonorarios = (await banco().query(`SELECT to_regclass('public.honorarios') AS t`)).rows[0]?.t !== null;

    if (esc1.novo) {
      await popularEscritorioAtomico(esc1, async () => {
        const clienteIds = [];
        for (let i = 0; i < CLIENTES_ESCRITORIO_1.length; i++) {
          const [nome, tipo, doc] = CLIENTES_ESCRITORIO_1[i];
          const c = await linha(
            `INSERT INTO clientes (nome, tipo_pessoa, cpf_cnpj, telefone, email, observacoes, responsavel_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [
              nome,
              tipo,
              doc,
              `(11) 90000-${String(1001 + i).padStart(4, '0')}`,
              `cliente${i + 1}@exemplo.test`,
              'Cadastro fictício gerado pelo seed para testes e demonstração.',
              esc1.donoId,
            ],
          );
          clienteIds.push(c.id);
        }

        const procIds = [];
        for (let i = 0; i < PROCESSOS_SPEC.length; i++) {
          const sp = PROCESSOS_SPEC[i];
          const cnj = gerarCnjFicticio(sp.seq, sp.ano, sp.j, sp.tr, sp.orig);
          // monitorar = false: processos fictícios nunca consultam o DataJud nem sobrescrevem dados da demo
          const p = await linha(
            `INSERT INTO processos (numero_cnj, numero_limpo, tribunal, segmento, classe, orgao_julgador, grau, encontrado, sincronizado_em, responsavel_id, anotacoes, monitorar)
             VALUES ($1, $2, $3, $4, $5, $6, 'G1', true, now(), $7, $8, false) RETURNING id`,
            [cnj.formatado, cnj.limpo, sp.trib, sp.seg, sp.classe, sp.orgao, esc1.donoId, 'Processo fictício de demonstração.'],
          );
          procIds.push(p.id);
          await query(
            `INSERT INTO processo_clientes (processo_id, cliente_id, polo) VALUES ($1, $2, $3)`,
            [p.id, clienteIds[i % clienteIds.length], i % 3 === 0 ? 'passivo' : 'ativo'],
          );
          await query(
            `INSERT INTO movimentacoes (processo_id, impressao, grau, data_hora, codigo, nome, orgao, relevante)
             VALUES ($1, $2, 'G1', now() - make_interval(hours => $3), 122, 'Intimação para manifestação nos autos', $4, true),
                    ($1, $5, 'G1', now() - make_interval(days => $6), 26, 'Distribuição por sorteio', $4, false)`,
            [p.id, `seed-m1-${p.id}`, i + 2, sp.orgao, `seed-m2-${p.id}`, i + 5],
          );
        }

        // Libera 2 processos para a estagiária (acesso_processos='selecionados') para testar a visão restrita
        if (esc1.porPapel.estagiario && procIds.length >= 2) {
          for (const pid of procIds.slice(0, 2)) {
            await query(
              `INSERT INTO processo_acessos (processo_id, usuario_id, origem, concedido_por)
               VALUES ($1, $2, 'selecao', $3) ON CONFLICT DO NOTHING`,
              [pid, esc1.porPapel.estagiario, esc1.donoId],
            );
          }
        }

        // Prazos (inclui atrasados, hoje, amanhã, semana e cumpridos)
        const prazosSpec = [
          { desc: 'Manifestação sobre cálculo judicial (ATRASADO)', proc: procIds[0], cli: clienteIds[0], dias: -2, sit: 'aberto' },
          { desc: 'Protocolar contestação trabalhista', proc: procIds[3], cli: clienteIds[3], dias: 0, sit: 'aberto' },
          { desc: 'Réplica à contestação bancária', proc: procIds[0], cli: clienteIds[0], dias: 1, sit: 'aberto' },
          { desc: 'Juntar procuração atualizada e comprovantes', proc: procIds[5], cli: clienteIds[5], dias: 1, sit: 'aberto' },
          { desc: 'Audiência de conciliação', proc: procIds[1], cli: clienteIds[1], dias: 3, sit: 'aberto' },
          { desc: 'Recurso ordinário — preparo de custas', proc: procIds[4], cli: clienteIds[4], dias: 6, sit: 'aberto' },
          { desc: 'Petição inicial protocolada', proc: procIds[2], cli: clienteIds[2], dias: -4, sit: 'cumprido' },
        ];
        for (const pz of prazosSpec) {
          await query(
            `INSERT INTO prazos (processo_id, cliente_id, descricao, vencimento, situacao, responsavel_id, criado_por, cumprido_em)
             VALUES ($1, $2, $3, $4, $5, $6, $6, CASE WHEN $5 = 'cumprido' THEN now() ELSE NULL END)`,
            [pz.proc, pz.cli, pz.desc, isoOffset(pz.dias), pz.sit, esc1.donoId],
          );
        }

        // Leads vindos da landing
        await query(
          `INSERT INTO leads (nome, telefone, email, mensagem, origem) VALUES
           ('Fernanda Oliveira (teste)', '(11) 90000-8801', 'fernanda@exemplo.test', 'Gostaria de orientação sobre revisão de pensão alimentícia.', 'site'),
           ('Henrique Tavares (teste)', '(11) 90000-8802', 'henrique@exemplo.test', 'Recebemos notificação trabalhista e precisamos agendar consulta.', 'site')`,
        );

        // Documentos pendentes
        await query(
          `INSERT INTO documentos_pendentes (cliente_id, processo_id, descricao, ate, criado_por) VALUES
           ($1, $2, 'Procuração assinada + extratos bancários', $3, $4),
           ($5, $6, 'Comprovante de residência atualizado', $7, $4)`,
          [clienteIds[0], procIds[0], isoOffset(2), esc1.donoId, clienteIds[1], procIds[1], isoOffset(4)],
        );

        if (temHonorarios) {
          const h1 = await linha(
            `INSERT INTO honorarios (cliente_id, processo_id, descricao, modalidade, valor_total_centavos, parcelas, vencimento, criado_por)
             VALUES ($1, $2, 'Honorários ação revisional', 'parcelado', 800000, 4, $3, $4) RETURNING id`,
            [clienteIds[0], procIds[0], isoOffset(10), esc1.donoId],
          );
          await query(
            `INSERT INTO honorarios_pagamentos (honorario_id, valor_centavos, forma, criado_por) VALUES ($1, 600000, 'pix', $2)`,
            [h1.id, esc1.donoId],
          );
          const h2 = await linha(
            `INSERT INTO honorarios (cliente_id, processo_id, descricao, modalidade, valor_total_centavos, parcelas, vencimento, criado_por)
             VALUES ($1, $2, 'Defesa trabalhista empresarial', 'parcelado', 1850000, 3, $3, $4) RETURNING id`,
            [clienteIds[9], procIds[3], isoOffset(-2), esc1.donoId],
          );
          await query(
            `INSERT INTO honorarios_pagamentos (honorario_id, valor_centavos, forma, criado_por) VALUES ($1, 1200000, 'transferencia', $2)`,
            [h2.id, esc1.donoId],
          );
        }
      });
    }

    if (esc2.novo) {
      await popularEscritorioAtomico(esc2, async () => {
        const clienteIds = [];
        for (let i = 0; i < CLIENTES_ESCRITORIO_2.length; i++) {
          const [nome, tipo, doc] = CLIENTES_ESCRITORIO_2[i];
          const c = await linha(
            `INSERT INTO clientes (nome, tipo_pessoa, cpf_cnpj, telefone, email, responsavel_id)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [nome, tipo, doc, `(21) 90000-${String(2001 + i).padStart(4, '0')}`, `esc2.cli${i + 1}@exemplo.test`, esc2.donoId],
          );
          clienteIds.push(c.id);
        }
        for (let i = 0; i < PROCESSOS_ESC_2.length; i++) {
          const sp = PROCESSOS_ESC_2[i];
          const cnj = gerarCnjFicticio(sp.seq, sp.ano, sp.j, sp.tr, sp.orig);
          const p = await linha(
            `INSERT INTO processos (numero_cnj, numero_limpo, tribunal, segmento, classe, orgao_julgador, grau, encontrado, sincronizado_em, responsavel_id, monitorar)
             VALUES ($1, $2, $3, $4, $5, $6, 'G1', true, now(), $7, false) RETURNING id`,
            [cnj.formatado, cnj.limpo, sp.trib, sp.seg, sp.classe, sp.orgao, esc2.donoId],
          );
          await query(`INSERT INTO processo_clientes (processo_id, cliente_id, polo) VALUES ($1, $2, 'ativo')`, [p.id, clienteIds[i]]);
        }
      });
    }

    console.log('Seed concluído! Dados fictícios criados:');
    console.log('  Escritório 1 (dono):       marina@exemplo.test       / RitoDemo2026');
    console.log('  Escritório 1 (advogado):   lucas@exemplo.test        / RitoDemo2026');
    console.log('  Escritório 1 (estagiário): beatriz@exemplo.test      / RitoDemo2026 (2 processos liberados)');
    console.log('  Escritório 1 (secretaria): camila@exemplo.test       / RitoDemo2026');
    console.log('  Escritório 2 (teste RLS):  carlos@escritorio2.test   / RitoDemo2026');
  } finally {
    await fecharBanco();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await popular();
}
