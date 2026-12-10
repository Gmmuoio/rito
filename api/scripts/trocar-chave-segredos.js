// Troca da chave mestra dos segredos (RITO_CHAVE_SEGREDOS). Passo a passo no README → "Trocar a chave dos segredos".
//   npm run segredos:trocar                 → só confere: quantos segredos serão regravados e se algum não abre
//   npm run segredos:trocar -- --aplicar    → regrava tudo com a chave nova (e no formato atual, com AAD)
// Precisa de: RITO_CHAVE_SEGREDOS = chave nova; RITO_CHAVE_SEGREDOS_ANTIGA = chave anterior (enquanto houver segredo com ela).
import { abrirBanco, fecharBanco } from '../src/db.js';
import { trocarChaveSegredos } from '../src/trocar-chave.js';

const aplicar = process.argv.includes('--aplicar');
abrirBanco();
try {
  const r = await trocarChaveSegredos({ aplicar, log: (m) => console.log(m) });
  console.log(`\nSegredos lidos: ${r.lidos} · já no formato e chave atuais: ${r.ja_atualizados} · ${aplicar ? 'regravados' : 'a regravar'}: ${r.regravados}`);
  if (r.ilegiveis.length) {
    console.log(`\nNão abriram (${r.ilegiveis.length}): confira RITO_CHAVE_SEGREDOS_ANTIGA. Eles ficam como estão.`);
    for (const i of r.ilegiveis) console.log(`  - ${i.onde} · ${i.campo} · escritório ${i.conta}`);
    process.exitCode = 1;
  } else if (!aplicar && r.regravados) console.log('\nTudo abre. Rode de novo com --aplicar para regravar.');
  else if (aplicar) console.log('\nPronto. Agora pode tirar RITO_CHAVE_SEGREDOS_ANTIGA do .env e reiniciar a API.');
} finally {
  await fecharBanco();
}
