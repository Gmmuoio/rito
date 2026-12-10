// Regrava os segredos guardados no banco com a chave mestra atual (RITO_CHAVE_SEGREDOS) e no formato atual (v2, com
// AAD). Usado para trocar a chave (a antiga fica em RITO_CHAVE_SEGREDOS_ANTIGA só até isto terminar) e para passar os
// segredos antigos (v1) para o formato novo. Sem --aplicar, só conta o que mudaria. Ver README → "Trocar a chave".
import { banco, comConta, linhas, query } from './db.js';
import { cifrar, decifrarDetalhado, podeGuardarSegredos, CONTEXTO } from './segredos.js';

// onde o Rito guarda segredo cifrado (e com que contexto de AAD cada um foi cifrado)
const ONDE = [
  {
    nome: 'IA do escritório (chave de API e conta do ChatGPT)',
    ler: () => linhas('SELECT conta_id, ia FROM wa_conexoes WHERE ia IS NOT NULL'),
    campos: (r) => [
      ['chave_cifrada', r.ia?.chave_cifrada, CONTEXTO.iaChave(r.conta_id)],
      ['conta_cifrada', r.ia?.conta_cifrada, CONTEXTO.chatgptConta(r.conta_id)],
    ],
    gravar: (r, novos) => query('UPDATE wa_conexoes SET ia = ia || $1::jsonb WHERE conta_id = $2', [JSON.stringify(novos), r.conta_id]),
  },
  {
    nome: 'Segredo dos webhooks',
    ler: () => linhas('SELECT id, conta_id, segredo_cifrado FROM webhooks WHERE segredo_cifrado IS NOT NULL'),
    campos: (r) => [['segredo_cifrado', r.segredo_cifrado, CONTEXTO.webhook(r.conta_id)]],
    gravar: (r, novos) => query('UPDATE webhooks SET segredo_cifrado = $1 WHERE id = $2', [novos.segredo_cifrado, r.id]),
  },
  {
    // token/chave de cada provedor de WhatsApp (tela de Conexões). Valor gravado sem contexto ("geral", antes do contexto
    // por provedor) abre com o anterior e é regravado amarrado ao escritório e ao provedor.
    nome: 'Credenciais dos provedores de WhatsApp',
    ler: () => linhas("SELECT conta_id, config_provedores FROM wa_conexoes WHERE config_provedores <> '{}'::jsonb"),
    campos: (r) => Object.entries(r.config_provedores || {}).flatMap(([prov, cfg]) => Object.entries(cfg || {})
      .filter(([k, v]) => k.endsWith('_cifrado') && v).map(([k, v]) => [`${prov}.${k}`, v, CONTEXTO.waProvedor(r.conta_id, prov), null])),
    gravar: (r, novos) => {
      const cfg = structuredClone(r.config_provedores);
      for (const [campo, valor] of Object.entries(novos)) { const [prov, k] = campo.split('.'); cfg[prov][k] = valor; }
      return query('UPDATE wa_conexoes SET config_provedores = $1::jsonb WHERE conta_id = $2', [JSON.stringify(cfg), r.conta_id]);
    },
  },
  {
    nome: 'Meta (token e App Secret: Instagram, Lead Ads, campanhas)',
    ler: () => linhas('SELECT conta_id, token_cifrado, app_secret_cifrado FROM meta_integracao'),
    campos: (r) => ['token_cifrado', 'app_secret_cifrado'].map((c) => [c, r[c], CONTEXTO.meta(r.conta_id)]),
    gravar: (r, novos) => {
      const cols = Object.keys(novos);
      return query(`UPDATE meta_integracao SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE conta_id = $1`, [r.conta_id, ...cols.map((c) => novos[c])]);
    },
  },
  {
    nome: 'Credenciais do PJe (senha e certificado A1)',
    ler: () => linhas('SELECT id, conta_id, usuario_id, senha_cifrada, pfx_cifrado, pfx_senha_cifrada FROM credenciais_mni'),
    // o 4º item é o contexto com que o valor pode ter sido gravado antes ("geral", das versões sem contexto do PJe):
    // abre com ele e regrava amarrado ao advogado
    campos: (r) => ['senha_cifrada', 'pfx_cifrado', 'pfx_senha_cifrada'].map((c) => [c, r[c], CONTEXTO.pje(r.conta_id, r.usuario_id), null]),
    gravar: (r, novos) => {
      const cols = Object.keys(novos);
      return query(`UPDATE credenciais_mni SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [r.id, ...cols.map((c) => novos[c])]);
    },
  },
];

/**
 * Percorre todos os escritórios. Devolve { lidos, ja_atualizados, regravados, ilegiveis: [{ onde, campo, conta }] }.
 * Com aplicar=false nada é gravado (regravados = quantos seriam). Segredo que não abre com nenhuma das duas chaves
 * fica como está e aparece em ilegiveis (falta a chave antiga certa, ou o dado já estava corrompido).
 */
export async function trocarChaveSegredos({ aplicar = false, log = () => {} } = {}) {
  if (!podeGuardarSegredos()) throw new Error('Defina RITO_CHAVE_SEGREDOS (a chave NOVA) antes de rodar.');
  const res = { lidos: 0, ja_atualizados: 0, regravados: 0, ilegiveis: [] };
  const contas = (await banco().query('SELECT id FROM contas ORDER BY id')).rows;
  for (const { id: contaId } of contas) {
    await comConta(contaId, async () => {
      for (const lugar of ONDE) {
        for (const r of await lugar.ler()) {
          const novos = {};
          for (const [campo, valor, contexto, anterior] of lugar.campos(r)) {
            if (!valor) continue;
            res.lidos++;
            // sem log aqui: o que não abrir sai no relatório (ilegiveis)
            let d = decifrarDetalhado(valor, contexto, { avisar: false });
            let contextoAntigo = false;
            if (!d && anterior !== undefined) { d = decifrarDetalhado(valor, anterior ?? undefined, { avisar: false }); contextoAntigo = !!d; }
            if (!d) { res.ilegiveis.push({ onde: lugar.nome, campo, conta: contaId }); continue; }
            if (d.versao === 'v2' && d.chave === 'atual' && !contextoAntigo) { res.ja_atualizados++; continue; }
            novos[campo] = cifrar(d.texto, contexto);
          }
          const n = Object.keys(novos).length;
          if (!n) continue;
          res.regravados += n;
          if (aplicar) await lugar.gravar(r, novos);
          log(`${aplicar ? 'Regravado' : 'A regravar'}: ${lugar.nome}, escritório ${contaId} (${Object.keys(novos).join(', ')})`);
        }
      }
    });
  }
  return res;
}
