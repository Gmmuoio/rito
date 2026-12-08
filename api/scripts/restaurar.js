// npm run restaurar -- caminho/do/arquivo.ritobkp
import path from 'node:path';
import { restaurarBackup } from '../src/backup.js';

try {
  if (!process.argv[2]) throw new Error('Informe o arquivo: npm run restaurar -- backups/arquivo.ritobkp');
  const r = await restaurarBackup({ url: process.env.BACKUP_DATABASE_URL || process.env.DATABASE_URL, origem: path.resolve(process.argv[2]), senha: process.env.RITO_CHAVE_BACKUP });
  console.log(`Restaurado. ${r.total} documento(s) conferido(s).`);
  if (r.problemas.length) {
    console.error(`ATENÇÃO, há documentos com problema:\n- ${r.problemas.join('\n- ')}`);
    process.exitCode = 1;
  }
} catch (e) {
  console.error(`Restauração não feita: ${e.message}`);
  process.exitCode = 1;
}
