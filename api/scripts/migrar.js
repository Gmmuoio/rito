// Aplica as migrações pendentes (o servidor também faz isso ao subir).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { abrirBanco, fecharBanco } from '../src/db.js';
import { migrar } from '../src/migrar.js';

abrirBanco();
const aplicadas = await migrar(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migracoes'));
console.log(aplicadas.length ? `Migrações aplicadas: ${aplicadas.join(', ')}` : 'Banco já está atualizado.');
await fecharBanco();
