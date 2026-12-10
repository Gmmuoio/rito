// Entrada da API na Vercel: o mesmo servidor do server.js, sem as rotinas de segundo plano (monitor do DataJud, DJEN,
// WhatsApp, secretaria e webhooks), porque a função dorme entre as requisições. As migrações rodam no build
// (vercel.json), não aqui.
import { abrirBanco, conferirPapelDaAplicacao } from './src/db.js';
import { criarServidor } from './server.js';

abrirBanco();
await conferirPapelDaAplicacao(); // recusa subir se a aplicação passaria por cima da RLS
criarServidor().listen(Number(process.env.PORT) || 3000);
