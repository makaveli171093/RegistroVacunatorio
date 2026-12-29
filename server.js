import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getActiveSchemaGroups,
  flattenVaccineColumns,
  computeAgeParts,
  formatAge,
} from './shared/schema.js';
import { loadEnvFile, createPostgresDatabase } from './db.js';
import { buildXlsxBuffer } from './xlsx.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

loadEnvFile(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT || 3456);
const HOST = process.env.HOST || '0.0.0.0';

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const SHARED_DIR = path.join(__dirname, 'shared');
const ASSETS_DIR = path.join(__dirname, 'assets');

let db;
try {
  db = await createPostgresDatabase(DATA_DIR);
} catch (err) {
  console.error('Error conectando a PostgreSQL:', err.message);
  console.error('Revisa tu archivo .env (DATABASE_URL o PGHOST/PGPORT/PGDATABASE/PGUSER/PGPASSWORD).');
  process.exit(1);
}

const SESSION_COOKIE = 'vacunas_admin_session';

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

async function getAdminFromReq(req) {
  const cookies = parseCookies(req);
  return db.getAdminSession(cookies[SESSION_COOKIE]);
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 10 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function getFiltersFromUrl(urlObj) {
  return {
    date: urlObj.searchParams.get('date') || '',
    month: urlObj.searchParams.get('month') || '',
    from: urlObj.searchParams.get('from') || '',
    to: urlObj.searchParams.get('to') || '',
    q: urlObj.searchParams.get('q') || '',
    sort: urlObj.searchParams.get('sort') === 'desc' ? 'desc' : 'asc',
  };
}

function formatFilterLabel(filters) {
  if (filters.date) return filters.date;
  if (filters.month) return filters.month;
  if (filters.from || filters.to) return `${filters.from || 'inicio'}_a_${filters.to || 'hoy'}`;
  return 'Todos';
}

function buildCsv(records, groups) {
  const cols = flattenVaccineColumns(groups);
  const esc = (v) => {
    const s = String(v ?? '');
    if (/[",\n\r;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const headers = [
    'N°',
    'FECHA',
    'C.I. O CELULAR',
    'NOMBRE Y APELLIDO',
    'FECHA DE NACIMIENTO',
    'EDAD',
    'SEXO F',
    'SEXO M',
    ...cols.map((c) => `${c.groupLabel} | ${c.vaccineName} | ${c.doseLabel}`),
  ];
  const lines = [headers.map(esc).join(',')];
  records.forEach((r, idx) => {
    const age = formatAge(computeAgeParts(r.fechaNacimiento, r.fecha));
    const row = [
      idx + 1,
      r.fecha,
      r.ciCelular,
      r.nombre,
      r.fechaNacimiento,
      age,
      r.sex === 'F' ? 1 : '',
      r.sex === 'M' ? 1 : '',
      ...cols.map((c) => (r.vaccines?.[c.key] === 1 ? 1 : '')),
    ];
    lines.push(row.map(esc).join(','));
  });
  return '\uFEFF' + lines.join('\r\n');
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function serveStaticFile(res, baseDir, relPath) {
  const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.resolve(baseDir, safePath);
  if (!fullPath.startsWith(path.resolve(baseDir))) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(fullPath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, storage: 'postgresql' });
    }

    if (req.method === 'GET' && pathname === '/api/bootstrap') {
      const filters = getFiltersFromUrl(urlObj);
      const [config, schema, records] = await Promise.all([
        db.getConfig(),
        db.getSchema(),
        db.listRecords(filters),
      ]);
      return sendJson(res, 200, {
        config,
        schema: {
          version: schema.version,
          groups: getActiveSchemaGroups(schema.groups),
          allGroups: schema.groups,
        },
        records,
      });
    }

    if (req.method === 'PUT' && pathname === '/api/config') {
      const body = await parseBody(req);
      return sendJson(res, 200, await db.updateConfig(body));
    }

    /* ---------------- Registros ---------------- */

    if (req.method === 'GET' && pathname === '/api/records') {
      return sendJson(res, 200, await db.listRecords(getFiltersFromUrl(urlObj)));
    }

    if (req.method === 'POST' && pathname === '/api/records') {
      const body = await parseBody(req);
      const saved = await db.upsertRecord(body);
      return sendJson(res, 201, saved);
    }

    if (req.method === 'PUT' && pathname.startsWith('/api/records/')) {
      const id = decodeURIComponent(pathname.slice('/api/records/'.length));
      const body = await parseBody(req);
      if (!(await db.getRecordById(id))) {
        return sendJson(res, 404, { error: 'Registro no encontrado' });
      }
      const updated = await db.upsertRecord(body, id);
      return sendJson(res, 200, updated);
    }

    if (req.method === 'DELETE' && pathname.startsWith('/api/records/')) {
      const id = decodeURIComponent(pathname.slice('/api/records/'.length));
      const deleted = await db.deleteRecord(id);
      if (!deleted) return sendJson(res, 404, { error: 'Registro no encontrado' });
      return sendJson(res, 200, { ok: true, id });
    }

    if (req.method === 'POST' && pathname === '/api/records/import') {
      const body = await parseBody(req);
      if (!Array.isArray(body.records)) {
        return sendJson(res, 400, { error: 'Se esperaba un arreglo records' });
      }
      const merged = await db.importRecords(body.records, body.mode === 'replace' ? 'replace' : 'merge');
      return sendJson(res, 200, { count: merged.length, records: merged });
    }

    /* ---------------- Reportes Históricos y Exportaciones ---------------- */

    if (req.method === 'GET' && pathname === '/api/reports/summary') {
      const filters = getFiltersFromUrl(urlObj);
      const report = await db.getReportData(filters);
      return sendJson(res, 200, {
        filters,
        groups: report.groups,
        summary: report.summary,
      });
    }

    if (req.method === 'GET' && pathname === '/api/export/excel') {
      const filters = getFiltersFromUrl(urlObj);
      const [report, config] = await Promise.all([db.getReportData(filters), db.getConfig()]);
      const label = formatFilterLabel(filters);
      const xlsxBuf = buildXlsxBuffer(report.records, config, `Periodo: ${label}`, report.groups);
      const filename = `registro_vacunas_${label.replace(/[^a-zA-Z0-9_-]/g, '_')}.xlsx`;
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
      });
      return res.end(xlsxBuf);
    }

    if (req.method === 'GET' && pathname === '/api/export/csv') {
      const filters = getFiltersFromUrl(urlObj);
      const report = await db.getReportData(filters);
      const label = formatFilterLabel(filters);
      const csv = buildCsv(report.records, report.groups);
      const filename = `registro_vacunas_${label.replace(/[^a-zA-Z0-9_-]/g, '_')}.csv`;
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      });
      return res.end(csv);
    }

    if (req.method === 'GET' && pathname === '/api/export/json') {
      const [config, schema, records] = await Promise.all([
        db.getConfig(),
        db.getSchema(),
        db.listRecords(),
      ]);
      const payload = JSON.stringify({ config, schema, records }, null, 2);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="respaldo_registro_vacunas.json"',
      });
      return res.end(payload);
    }

    /* ---------------- Autenticación y Esquema Administrador ---------------- */

    if (req.method === 'GET' && pathname === '/api/admin/me') {
      const session = await getAdminFromReq(req);
      if (!session) return sendJson(res, 200, { authenticated: false });
      return sendJson(res, 200, { authenticated: true, ...session });
    }

    if (req.method === 'POST' && pathname === '/api/admin/login') {
      const body = await parseBody(req);
      const session = await db.authenticateAdmin(body.username, body.password);
      if (!session) {
        return sendJson(res, 401, { error: 'Usuario o contraseña incorrectos' });
      }
      return sendJson(
        res,
        200,
        { authenticated: true, username: session.username, mustChangePassword: session.mustChangePassword },
        {
          'Set-Cookie': `${SESSION_COOKIE}=${encodeURIComponent(session.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200`,
        }
      );
    }

    if (req.method === 'POST' && pathname === '/api/admin/logout') {
      const cookies = parseCookies(req);
      await db.logoutAdmin(cookies[SESSION_COOKIE]);
      return sendJson(
        res,
        200,
        { ok: true },
        {
          'Set-Cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
        }
      );
    }

    if (req.method === 'POST' && pathname === '/api/admin/password') {
      const session = await getAdminFromReq(req);
      if (!session) return sendJson(res, 401, { error: 'Sesión requerida' });
      const body = await parseBody(req);
      const result = await db.changeAdminPassword(session.username, body.currentPassword, body.newPassword);
      if (!result.ok) return sendJson(res, 400, { error: result.error });
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && pathname === '/api/admin/schema') {
      const session = await getAdminFromReq(req);
      if (!session) return sendJson(res, 401, { error: 'Sesión requerida' });
      return sendJson(res, 200, await db.getSchema());
    }

    if (req.method === 'PUT' && pathname === '/api/admin/schema') {
      const session = await getAdminFromReq(req);
      if (!session) return sendJson(res, 401, { error: 'Sesión requerida' });
      const body = await parseBody(req);
      if (!Array.isArray(body.groups) || body.groups.length === 0) {
        return sendJson(res, 400, { error: 'El esquema debe contener al menos un grupo' });
      }
      const saved = await db.saveSchema(body.groups);
      return sendJson(res, 200, saved);
    }

    /* ---------------- Archivos estáticos ---------------- */

    if (req.method === 'GET') {
      if (pathname === '/' || pathname === '/index.html') {
        return serveStaticFile(res, PUBLIC_DIR, 'index.html');
      }
      if (pathname === '/admin' || pathname === '/admin/' || pathname === '/admin.html') {
        return serveStaticFile(res, PUBLIC_DIR, 'admin.html');
      }
      if (pathname.startsWith('/shared/')) {
        return serveStaticFile(res, SHARED_DIR, pathname.slice('/shared/'.length));
      }
      if (pathname.startsWith('/assets/')) {
        return serveStaticFile(res, ASSETS_DIR, pathname.slice('/assets/'.length));
      }
      return serveStaticFile(res, PUBLIC_DIR, pathname.slice(1));
    }

    res.writeHead(405);
    res.end('Method Not Allowed');
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: err.message || 'Error interno' });
  }
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.log(`El puerto ${PORT} ya está ocupado por otra instancia del servidor.`);
    process.exit(0);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(path.join(DATA_DIR, 'server.pid'), String(process.pid), 'utf8');
  console.log(`Registro de Vacunas (PostgreSQL) activo en http://127.0.0.1:${PORT} (red local: http://<IP>:${PORT})`);
});
