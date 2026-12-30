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
const VIEWS_DIR = path.join(__dirname, 'views');
const SHARED_DIR = path.join(__dirname, 'shared');
const ASSETS_DIR = path.join(__dirname, 'assets');

// Referencias estáticas para que el empaquetador de Vercel incluya todas las vistas y activos
const _BUNDLED_PATHS = [
  path.join(__dirname, 'views', 'index.html'),
  path.join(__dirname, 'views', 'app.js'),
  path.join(__dirname, 'views', 'admin.html'),
  path.join(__dirname, 'views', 'admin.js'),
  path.join(__dirname, 'public', 'login.html'),
  path.join(__dirname, 'public', 'login.js'),
  path.join(__dirname, 'public', 'session.js'),
  path.join(__dirname, 'public', 'styles.css'),
  path.join(__dirname, 'public', 'admin.css'),
  path.join(__dirname, 'assets', 'logo-cps.png'),
];
void _BUNDLED_PATHS;

let dbPromise = null;
async function getDb() {
  if (!dbPromise) {
    dbPromise = createPostgresDatabase(DATA_DIR).catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

const SESSION_COOKIE = 'vacunas_session';

// Limitador de intentos fallidos de login (protección contra fuerza bruta)
const loginFailures = new Map(); // key -> { count, resetAt }
function checkLoginRateLimit(key) {
  const now = Date.now();
  const entry = loginFailures.get(key);
  if (!entry || entry.resetAt < now) return { allowed: true };
  if (entry.count >= 10) {
    return { allowed: false, retrySec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true };
}
function recordLoginFailure(key) {
  const now = Date.now();
  const entry = loginFailures.get(key);
  if (!entry || entry.resetAt < now) {
    loginFailures.set(key, { count: 1, resetAt: now + 5 * 60 * 1000 });
  } else {
    entry.count += 1;
  }
}
function clearLoginFailure(key) {
  loginFailures.delete(key);
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || '';
}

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

async function getSessionFromReq(req, db) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (!token) return { valid: false, reason: 'missing' };
  return db.validateAndTouchSession(token, getClientIp(req));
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

function isHttpsRequest(req) {
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https' || Boolean(req?.socket?.encrypted);
}

function buildSessionCookie(req, value = '', clear = false) {
  const attrs = [
    `${SESSION_COOKIE}=${clear ? '' : encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (clear) attrs.push('Max-Age=0');
  if (isHttpsRequest(req)) attrs.push('Secure');
  return attrs.join('; ');
}

function redirect(res, location, clearCookie = false, req = null) {
  const headers = {
    Location: location,
    'Cache-Control': 'no-store',
  };
  if (clearCookie) {
    headers['Set-Cookie'] = buildSessionCookie(req, '', true);
  }
  res.writeHead(302, headers);
  res.end();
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
    const ip = getClientIp(req);

    /* ---------------- Archivos públicos de Login / Assets ---------------- */

    if (req.method === 'GET' && (pathname === '/login' || pathname === '/login.html')) {
      return serveStaticFile(res, PUBLIC_DIR, 'login.html');
    }
    if (req.method === 'GET' && (pathname === '/login.js' || pathname === '/session.js' || pathname === '/styles.css' || pathname === '/admin.css')) {
      return serveStaticFile(res, PUBLIC_DIR, pathname.slice(1));
    }
    if (req.method === 'GET' && pathname.startsWith('/assets/')) {
      return serveStaticFile(res, ASSETS_DIR, pathname.slice('/assets/'.length));
    }

    const db = await getDb();

    /* ---------------- Rutas públicas de salud y autenticación ---------------- */

    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, storage: 'postgresql' });
    }

    if (req.method === 'GET' && pathname === '/api/auth/me') {
      const session = await getSessionFromReq(req, db);
      if (!session.valid) {
        return sendJson(
          res,
          200,
          { authenticated: false, reason: session.reason },
          session.reason === 'timeout'
            ? { 'Set-Cookie': buildSessionCookie(req, '', true) }
            : {}
        );
      }
      return sendJson(res, 200, { authenticated: true, user: session.user });
    }

    if (req.method === 'POST' && pathname === '/api/auth/login') {
      const body = await parseBody(req);
      const userKey = `${ip}|${String(body.username || '').trim().toLowerCase()}`;
      const limit = checkLoginRateLimit(userKey);
      if (!limit.allowed) {
        return sendJson(res, 429, {
          error: `Demasiados intentos fallidos. Espera ${limit.retrySec} segundos antes de reintentar.`,
        });
      }

      const auth = await db.authenticateUser(body.username, body.password, ip);
      if (!auth.ok) {
        recordLoginFailure(userKey);
        return sendJson(res, 401, { error: auth.error });
      }
      clearLoginFailure(userKey);
      return sendJson(
        res,
        200,
        { authenticated: true, user: auth.user },
        {
          'Set-Cookie': buildSessionCookie(req, auth.token, false),
        }
      );
    }

    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      const cookies = parseCookies(req);
      await db.logoutUser(cookies[SESSION_COOKIE], ip);
      return sendJson(
        res,
        200,
        { ok: true },
        {
          'Set-Cookie': buildSessionCookie(req, '', true),
        }
      );
    }

    /* ---------------- Barrera de sesión obligatoria para todo lo demás ---------------- */

    const session = await getSessionFromReq(req, db);

    if (pathname.startsWith('/api/')) {
      if (!session.valid) {
        const headers =
          session.reason === 'timeout'
            ? { 'Set-Cookie': buildSessionCookie(req, '', true) }
            : {};
        return sendJson(
          res,
          401,
          {
            error:
              session.reason === 'timeout'
                ? 'Sesión cerrada por inactividad. Vuelve a iniciar sesión.'
                : 'Acceso no autorizado. Inicia sesión.',
            reason: session.reason,
          },
          headers
        );
      }
    } else if (!session.valid) {
      if (req.method === 'GET') {
        const qs = new URLSearchParams();
        if (session.reason === 'timeout') qs.set('reason', 'timeout');
        if (pathname !== '/' && pathname !== '/index.html') qs.set('next', pathname);
        const target = qs.toString() ? `/login?${qs.toString()}` : '/login';
        return redirect(res, target, session.reason === 'timeout', req);
      }
      return sendJson(res, 401, { error: 'Acceso no autorizado.' });
    }

    const user = session.user;
    const isRespOrAdmin = user && (user.role === 'responsable' || user.role === 'administrador');
    const isAdmin = user && user.role === 'administrador';

    /* ---------------- Páginas protegidas ---------------- */

    if (req.method === 'GET' && !pathname.startsWith('/api/')) {
      if (pathname === '/' || pathname === '/index.html') {
        return serveStaticFile(res, VIEWS_DIR, 'index.html');
      }
      if (pathname === '/app.js') {
        return serveStaticFile(res, VIEWS_DIR, 'app.js');
      }
      if (pathname === '/admin' || pathname === '/admin/' || pathname === '/admin.html') {
        if (!isRespOrAdmin) {
          res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(
            '<!DOCTYPE html><html lang="es"><body style="font-family:sans-serif;padding:2rem"><h1>403 — Acceso restringido</h1><p>Tu categoría de usuario (<strong>registrador</strong>) no tiene permiso para acceder al panel de administración.</p><p><a href="/">← Volver a la planilla</a></p></body></html>'
          );
        }
        return serveStaticFile(res, VIEWS_DIR, 'admin.html');
      }
      if (pathname === '/admin.js') {
        if (!isRespOrAdmin) {
          res.writeHead(403);
          return res.end('Forbidden');
        }
        return serveStaticFile(res, VIEWS_DIR, 'admin.js');
      }
      if (pathname.startsWith('/shared/')) {
        return serveStaticFile(res, SHARED_DIR, pathname.slice('/shared/'.length));
      }
      return serveStaticFile(res, PUBLIC_DIR, pathname.slice(1));
    }

    /* ---------------- Rutas API autenticadas ---------------- */

    if (req.method === 'POST' && pathname === '/api/auth/password') {
      const body = await parseBody(req);
      const result = await db.changeOwnPassword(user.username, body.currentPassword, body.newPassword, ip);
      if (!result.ok) return sendJson(res, 400, { error: result.error });
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && pathname === '/api/bootstrap') {
      const filters = getFiltersFromUrl(urlObj);
      const [config, schema, records] = await Promise.all([
        db.getConfig(),
        db.getSchema(),
        db.listRecords(filters),
      ]);
      return sendJson(res, 200, {
        user,
        config,
        schema: {
          version: schema.version,
          groups: getActiveSchemaGroups(schema.groups),
          allGroups: schema.groups,
        },
        records,
      });
    }

    /* ---------------- Registros e Informes (Registrador, Responsable, Admin) ---------------- */

    if (req.method === 'GET' && pathname === '/api/records') {
      return sendJson(res, 200, await db.listRecords(getFiltersFromUrl(urlObj)));
    }

    if (req.method === 'POST' && pathname === '/api/records') {
      const body = await parseBody(req);
      const saved = await db.upsertRecord(body, null, user, ip);
      return sendJson(res, 201, saved);
    }

    if (req.method === 'PUT' && pathname.startsWith('/api/records/')) {
      const id = decodeURIComponent(pathname.slice('/api/records/'.length));
      const body = await parseBody(req);
      if (!(await db.getRecordById(id))) {
        return sendJson(res, 404, { error: 'Registro no encontrado' });
      }
      const updated = await db.upsertRecord(body, id, user, ip);
      return sendJson(res, 200, updated);
    }

    if (req.method === 'DELETE' && pathname.startsWith('/api/records/')) {
      const id = decodeURIComponent(pathname.slice('/api/records/'.length));
      const deleted = await db.deleteRecord(id, user, ip);
      if (!deleted) return sendJson(res, 404, { error: 'Registro no encontrado' });
      return sendJson(res, 200, { ok: true, id });
    }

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
      await db.logEvent({
        actorUsername: user.username,
        actorRole: user.role,
        action: 'EXPORT_XLSX',
        entityType: 'report',
        entityId: label,
        summary: `Descargó Excel (.xlsx) del periodo ${label} (${report.records.length} registros)`,
        ip,
      });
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
      await db.logEvent({
        actorUsername: user.username,
        actorRole: user.role,
        action: 'EXPORT_CSV',
        entityType: 'report',
        entityId: label,
        summary: `Descargó CSV del periodo ${label} (${report.records.length} registros)`,
        ip,
      });
      const filename = `registro_vacunas_${label.replace(/[^a-zA-Z0-9_-]/g, '_')}.csv`;
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      });
      return res.end(csv);
    }

    /* ---------------- Operaciones de Responsable y Administrador ---------------- */

    if (req.method === 'PUT' && pathname === '/api/config') {
      if (!isRespOrAdmin) return sendJson(res, 403, { error: 'Requiere rol Responsable o Administrador.' });
      const body = await parseBody(req);
      return sendJson(res, 200, await db.updateConfig(body, user, ip));
    }

    if (req.method === 'GET' && pathname === '/api/export/json') {
      if (!isRespOrAdmin) return sendJson(res, 403, { error: 'Requiere rol Responsable o Administrador.' });
      const [config, schema, records] = await Promise.all([
        db.getConfig(),
        db.getSchema(),
        db.listRecords(),
      ]);
      await db.logEvent({
        actorUsername: user.username,
        actorRole: user.role,
        action: 'EXPORT_JSON',
        entityType: 'backup',
        entityId: 'full',
        summary: `Descargó respaldo JSON completo (${records.length} registros)`,
        ip,
      });
      const payload = JSON.stringify({ config, schema, records }, null, 2);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="respaldo_registro_vacunas.json"',
      });
      return res.end(payload);
    }

    if (req.method === 'POST' && pathname === '/api/records/import') {
      if (!isRespOrAdmin) return sendJson(res, 403, { error: 'Requiere rol Responsable o Administrador.' });
      const body = await parseBody(req);
      if (!Array.isArray(body.records)) {
        return sendJson(res, 400, { error: 'Se esperaba un arreglo records' });
      }
      const merged = await db.importRecords(body.records, body.mode === 'replace' ? 'replace' : 'merge', user, ip);
      return sendJson(res, 200, { count: merged.length, records: merged });
    }

    if (req.method === 'GET' && pathname === '/api/admin/schema') {
      if (!isRespOrAdmin) return sendJson(res, 403, { error: 'Requiere rol Responsable o Administrador.' });
      return sendJson(res, 200, await db.getSchema());
    }

    if (req.method === 'PUT' && pathname === '/api/admin/schema') {
      if (!isRespOrAdmin) return sendJson(res, 403, { error: 'Requiere rol Responsable o Administrador.' });
      const body = await parseBody(req);
      if (!Array.isArray(body.groups) || body.groups.length === 0) {
        return sendJson(res, 400, { error: 'El esquema debe contener al menos un grupo' });
      }
      const saved = await db.saveSchema(body.groups, user, ip);
      return sendJson(res, 200, saved);
    }

    if (req.method === 'GET' && pathname === '/api/admin/logs') {
      if (!isRespOrAdmin) return sendJson(res, 403, { error: 'Requiere rol Responsable o Administrador.' });
      const logs = await db.listAuditLogs({
        limit: urlObj.searchParams.get('limit') || 200,
        offset: urlObj.searchParams.get('offset') || 0,
        actor: urlObj.searchParams.get('actor') || '',
        action: urlObj.searchParams.get('action') || '',
        from: urlObj.searchParams.get('from') || '',
        to: urlObj.searchParams.get('to') || '',
      });
      return sendJson(res, 200, { logs });
    }

    /* ---------------- Operaciones exclusivas de Administrador ---------------- */

    if (req.method === 'GET' && pathname === '/api/admin/users') {
      if (!isAdmin) return sendJson(res, 403, { error: 'Solo el Administrador puede gestionar usuarios.' });
      return sendJson(res, 200, { users: await db.listUsers() });
    }

    if (req.method === 'POST' && pathname === '/api/admin/users') {
      if (!isAdmin) return sendJson(res, 403, { error: 'Solo el Administrador puede crear usuarios.' });
      const body = await parseBody(req);
      const result = await db.createUser(body, user, ip);
      if (!result.ok) return sendJson(res, 400, { error: result.error });
      return sendJson(res, 201, { ok: true, users: await db.listUsers() });
    }

    if (req.method === 'PUT' && pathname.startsWith('/api/admin/users/')) {
      if (!isAdmin) return sendJson(res, 403, { error: 'Solo el Administrador puede editar usuarios.' });
      const targetUsername = decodeURIComponent(pathname.slice('/api/admin/users/'.length));
      const body = await parseBody(req);
      const result = await db.updateUser(targetUsername, body, user, ip);
      if (!result.ok) return sendJson(res, 400, { error: result.error });
      return sendJson(res, 200, { ok: true, users: await db.listUsers() });
    }

    if (req.method === 'GET' && pathname === '/api/admin/settings') {
      if (!isAdmin) return sendJson(res, 403, { error: 'Solo el Administrador puede ver esta configuración.' });
      return sendJson(res, 200, { idleTimeoutMinutes: await db.getIdleTimeoutMinutes() });
    }

    if (req.method === 'PUT' && pathname === '/api/admin/settings') {
      if (!isAdmin) return sendJson(res, 403, { error: 'Solo el Administrador puede modificar el tiempo de autologout.' });
      const body = await parseBody(req);
      const minutes = await db.setIdleTimeoutMinutes(body.idleTimeoutMinutes, user, ip);
      return sendJson(res, 200, { idleTimeoutMinutes: minutes });
    }

    if (req.method === 'POST' && pathname === '/api/admin/purge-records') {
      if (!isAdmin) return sendJson(res, 403, { error: 'Solo el Administrador puede borrar toda la base de registros.' });
      const body = await parseBody(req);
      if (String(body.confirmText || '').trim().toUpperCase() !== 'BORRAR TODO') {
        return sendJson(res, 400, { error: 'Debes escribir exactamente "BORRAR TODO" para confirmar.' });
      }
      const result = await db.purgeAllRecords(user, body.password, ip);
      if (!result.ok) return sendJson(res, 401, { error: result.error });
      return sendJson(res, 200, result);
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

if (process.env.VERCEL) {
  server.listen(process.env.PORT ?? 3000);
} else {
  // En servidor dedicado (Ubuntu/Windows) aseguramos conexión inicial al arrancar
  await getDb().catch((err) => {
    console.error('Error conectando a PostgreSQL:', err.message);
    console.error('Revisa tu archivo .env (DATABASE_URL o PGHOST/PGPORT/PGDATABASE/PGUSER/PGPASSWORD).');
    process.exit(1);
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
}

export default server;
