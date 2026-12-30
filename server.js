import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { getDb, handleRequest, DATA_DIR } from './server-handler.js';

const PORT = Number(process.env.PORT || 3456);
const HOST = process.env.HOST || '0.0.0.0';

await getDb().catch((err) => {
  console.error('Error conectando a PostgreSQL:', err.message);
  console.error('Revisa tu archivo .env (DATABASE_URL o PGHOST/PGPORT/PGDATABASE/PGUSER/PGPASSWORD).');
  process.exit(1);
});

const server = http.createServer(handleRequest);

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.log(`El puerto ${PORT} ya está ocupado por otra instancia del servidor.`);
    process.exit(0);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(path.join(DATA_DIR, 'server.pid'), String(process.pid), 'utf8');
  } catch {
    // ignore read-only fs errors
  }
  console.log(`Registro de Vacunas (PostgreSQL + Seguridad RBAC) activo en http://127.0.0.1:${PORT}`);
});
