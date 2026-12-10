// Sigilo antes da IA (src/sigilo.js) e texto sem cara de IA (src/estilo-ia.js). Dados FICTÍCIOS (CPF/CNPJ de exemplo
// com dígito verificador válido, gerados para teste).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ocultar, revelar, novoMapa, cpfValido, cnpjValido } from '../src/sigilo.js';

const TEXTO = 'Cliente Maria Exemplo, CPF 529.982.247-25 (também 52998224725), CNPJ 11.222.333/0001-81, e-mail maria@exemplo.test, '
  + 'tel (11) 98765-4321 e +5511987654321, CEP 01310-100, OAB/SP 123.456, RG nº 12.345.678-9, agência 1234 conta 56789-0, '
  + 'cartão 4111 1111 1111 1111, Pix 123e4567-e89b-12d3-a456-426614174000. '
  + 'Processo 0000832-35.2018.4.01.3202, valor R$ 15.000,00 em 04/12/2026, art. 523 do CPC. Número 12345678901 não é CPF.';

test('sigilo: documentos, contatos e contas viram marcadores; processo, valores, datas e artigos ficam', () => {
  assert.ok(cpfValido('529.982.247-25'));
  assert.ok(!cpfValido('12345678901'));
  assert.ok(cnpjValido('11.222.333/0001-81'));
  const mapa = novoMapa();
  const o = ocultar(TEXTO, mapa, { nomes: ['Maria Exemplo'] });
  for (const dado of ['529.982.247-25', '52998224725', '11.222.333', 'maria@exemplo.test', '98765-4321', '+5511987654321', '01310-100',
    '123.456', '12.345.678-9', '56789-0', '4111 1111', '123e4567', 'Maria Exemplo']) {
    assert.ok(!o.includes(dado), `não pode sair: ${dado}`);
  }
  for (const fica of ['0000832-35.2018.4.01.3202', 'R$ 15.000,00', '04/12/2026', 'art. 523', '12345678901']) assert.ok(o.includes(fica), `fica: ${fica}`);
  // o mesmo CPF (com e sem pontuação) vira o mesmo marcador
  assert.equal(o.match(/\[CPF_1\]/g).length, 2);
  assert.ok(!o.includes('[CPF_2]'));
  // volta: também quando a IA devolve o marcador sem colchetes
  const resposta = 'O cliente [NOME_1] (CPF_1) mora no CEP [CEP_1]; contato [EMAIL_1]. Marcador inexistente [CPF_9] fica.';
  assert.equal(revelar(resposta, mapa), 'O cliente Maria Exemplo (529.982.247-25) mora no CEP 01310-100; contato maria@exemplo.test. Marcador inexistente [CPF_9] fica.');
});
