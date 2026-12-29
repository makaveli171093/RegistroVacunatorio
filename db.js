import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import pg from 'pg';
import {
  DEFAULT_CONFIG,
  VACCINE_GROUPS,
  normalizeSchemaGroups,
  flattenVaccineColumns,
  resolveReportGroups,
} from './shared/schema.js';

const { Pool } = pg;

/**
 * Carga variables desde .env sin sobrescribir variables de entorno existentes.
 */
export function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

export async function createPostgresDatabase(dataDir, poolConfigOverride = null) {
  const poolConfig =
    poolConfigOverride ||
    (process.env.DATABASE_URL
      ? {
          connectionString: process.env.DATABASE_URL,
          ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined,
        }
      : {
          host: process.env.PGHOST || '127.0.0.1',
          port: Number(process.env.PGPORT || 5432),
          database: process.env.PGDATABASE || 'registro_vacunas',
          user: process.env.PGUSER || 'postgres',
          password: process.env.PGPASSWORD || '',
          ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined,
        });

  const pool = new Pool({
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    ...poolConfig,
  });

  function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
    const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
    return { salt, hash };
  }

  function verifyPassword(password, salt, expectedHash) {
    const computed = crypto.scryptSync(String(password), salt, 64);
    const expected = Buffer.from(expectedHash, 'hex');
    if (computed.length !== expected.length) return false;
    return crypto.timingSafeEqual(computed, expected);
  }

  async function withTransaction(fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async function initSchemaAndMigrate() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vaccine_schema (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        version INTEGER NOT NULL,
        schema_json JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
      );

      CREATE TABLE IF NOT EXISTS records (
        id TEXT PRIMARY KEY,
        fecha TEXT NOT NULL DEFAULT '',
        ci_celular TEXT NOT NULL DEFAULT '',
        nombre TEXT NOT NULL DEFAULT '',
        fecha_nacimiento TEXT NOT NULL DEFAULT '',
        sex TEXT NOT NULL DEFAULT '',
        nota TEXT NOT NULL DEFAULT '',
        schema_version INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_records_fecha ON records(fecha);

      CREATE TABLE IF NOT EXISTS record_doses (
        record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
        dose_key TEXT NOT NULL,
        value INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (record_id, dose_key)
      );

      CREATE INDEX IF NOT EXISTS idx_record_doses_key ON record_doses(dose_key);

      CREATE TABLE IF NOT EXISTS admin_users (
        username TEXT PRIMARY KEY,
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
        updated_at TIMESTAMPTZ NOT NULL
      );

      CREATE TABLE IF NOT EXISTS admin_sessions (
        token TEXT PRIMARY KEY,
        username TEXT NOT NULL REFERENCES admin_users(username) ON DELETE CASCADE,
        expires_at BIGINT NOT NULL
      );
    `);

    const nowIso = new Date().toISOString();

    // Intentar leer respaldo previo de SQLite o JSON si existen en dataDir
    let legacyData = null;
    const sqlitePath = path.join(dataDir, 'vacunas.db');
    if (fs.existsSync(sqlitePath)) {
      try {
        const { DatabaseSync } = await import('node:sqlite');
        const sdb = new DatabaseSync(sqlitePath, { open: true, readOnly: true });
        const cfgRows = sdb.prepare('SELECT key, value FROM config').all();
        const schRow = sdb.prepare('SELECT version, schema_json FROM vaccine_schema WHERE id = 1').get();
        const recRows = sdb.prepare('SELECT * FROM records').all();
        const doseRows = sdb.prepare('SELECT record_id, dose_key, value FROM record_doses').all();
        sdb.close();

        const dosesMap = new Map();
        for (const d of doseRows) {
          if (!dosesMap.has(d.record_id)) dosesMap.set(d.record_id, {});
          if (d.value === 1) dosesMap.get(d.record_id)[d.dose_key] = 1;
        }
        legacyData = {
          config: Object.fromEntries(cfgRows.map((r) => [r.key, r.value])),
          schema: schRow ? { version: schRow.version, groups: JSON.parse(schRow.schema_json) } : null,
          records: recRows.map((r) => ({
            id: r.id,
            fecha: r.fecha,
            ciCelular: r.ci_celular,
            nombre: r.nombre,
            fechaNacimiento: r.fecha_nacimiento,
            sex: r.sex,
            nota: r.nota,
            schemaVersion: r.schema_version,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
            vaccines: dosesMap.get(r.id) || {},
          })),
        };
      } catch {
        legacyData = null;
      }
    }

    // 1. Configuración
    const cfgRes = await pool.query('SELECT COUNT(*)::int AS c FROM config');
    if (cfgRes.rows[0].c === 0) {
      let initialCfg = { ...DEFAULT_CONFIG };
      const legacyCfgPath = path.join(dataDir, 'config.json');
      if (legacyData?.config) {
        initialCfg = { ...initialCfg, ...legacyData.config };
      } else if (fs.existsSync(legacyCfgPath)) {
        try {
          initialCfg = { ...initialCfg, ...JSON.parse(fs.readFileSync(legacyCfgPath, 'utf8')) };
        } catch {
          // ignore
        }
      }
      for (const [k, v] of Object.entries(initialCfg)) {
        await pool.query(
          'INSERT INTO config (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
          [k, String(v ?? '')]
        );
      }
    }

    // 2. Esquema dinámico de vacunas
    const schRes = await pool.query('SELECT id FROM vaccine_schema WHERE id = 1');
    if (schRes.rows.length === 0) {
      const initGroups = legacyData?.schema?.groups || normalizeSchemaGroups(VACCINE_GROUPS);
      const initVersion = legacyData?.schema?.version || 1;
      await pool.query(
        'INSERT INTO vaccine_schema (id, version, schema_json, updated_at) VALUES (1, $1, $2::jsonb, $3)',
        [initVersion, JSON.stringify(initGroups), nowIso]
      );
    }

    // 3. Usuario administrador por defecto
    const admRes = await pool.query('SELECT COUNT(*)::int AS c FROM admin_users');
    if (admRes.rows[0].c === 0) {
      const initPass = process.env.ADMIN_INIT_PASS || 'admin1234';
      const { salt, hash } = hashPassword(initPass);
      await pool.query(
        'INSERT INTO admin_users (username, password_hash, salt, must_change_password, updated_at) VALUES ($1, $2, $3, TRUE, $4)',
        ['admin', hash, salt, nowIso]
      );
    }

    // 4. Migración de registros previos (desde SQLite o JSON) si PostgreSQL está vacío
    const recRes = await pool.query('SELECT COUNT(*)::int AS c FROM records');
    if (recRes.rows[0].c === 0) {
      let legacyList = legacyData?.records || null;
      const legacyRecPath = path.join(dataDir, 'registro_vacunas.json');
      if ((!legacyList || legacyList.length === 0) && fs.existsSync(legacyRecPath)) {
        try {
          legacyList = JSON.parse(fs.readFileSync(legacyRecPath, 'utf8'));
        } catch {
          legacyList = null;
        }
      }
      if (Array.isArray(legacyList) && legacyList.length > 0) {
        await withTransaction(async (client) => {
          for (const item of legacyList) {
            const id = String(item.id || crypto.randomUUID());
            await client.query(
              `INSERT INTO records (id, fecha, ci_celular, nombre, fecha_nacimiento, sex, nota, schema_version, created_at, updated_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
               ON CONFLICT (id) DO NOTHING`,
              [
                id,
                String(item.fecha || '').slice(0, 10),
                String(item.ciCelular || '').trim().slice(0, 60),
                String(item.nombre || '').trim().slice(0, 140),
                String(item.fechaNacimiento || '').slice(0, 10),
                item.sex === 'F' || item.sex === 'M' ? item.sex : '',
                String(item.nota || '').trim().slice(0, 240),
                item.schemaVersion || 1,
                item.createdAt || nowIso,
                item.updatedAt || nowIso,
              ]
            );
            if (item.vaccines && typeof item.vaccines === 'object') {
              for (const [k, v] of Object.entries(item.vaccines)) {
                if (v === 1 || v === true || v === '1') {
                  await client.query(
                    'INSERT INTO record_doses (record_id, dose_key, value) VALUES ($1, $2, 1) ON CONFLICT DO NOTHING',
                    [id, k]
                  );
                }
              }
            }
          }
        });
      }
    }
  }

  await initSchemaAndMigrate();

  /* ---------------- API de Configuración ---------------- */

  async function getConfig() {
    const res = await pool.query('SELECT key, value FROM config');
    const out = { ...DEFAULT_CONFIG };
    for (const r of res.rows) {
      out[r.key] = r.value;
    }
    return out;
  }

  async function updateConfig(patch) {
    const allowed = ['regional', 'licenciada1', 'licenciada2', 'horario'];
    await withTransaction(async (client) => {
      for (const k of allowed) {
        if (patch[k] !== undefined) {
          await client.query(
            `INSERT INTO config (key, value) VALUES ($1, $2)
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
            [k, String(patch[k] ?? '').trim().slice(0, 120)]
          );
        }
      }
    });
    return getConfig();
  }

  /* ---------------- API de Esquema Dinámico ---------------- */

  async function getSchema() {
    const res = await pool.query('SELECT version, schema_json, updated_at FROM vaccine_schema WHERE id = 1');
    const row = res.rows[0];
    return {
      version: row.version,
      groups: typeof row.schema_json === 'string' ? JSON.parse(row.schema_json) : row.schema_json,
      updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
    };
  }

  async function saveSchema(rawGroups) {
    const normalized = normalizeSchemaGroups(rawGroups);
    const nowIso = new Date().toISOString();
    await pool.query(
      'UPDATE vaccine_schema SET version = version + 1, schema_json = $1::jsonb, updated_at = $2 WHERE id = 1',
      [JSON.stringify(normalized), nowIso]
    );
    return getSchema();
  }

  /* ---------------- API de Registros de Pacientes ---------------- */

  async function attachDoses(recordRows) {
    if (recordRows.length === 0) return [];
    const ids = recordRows.map((r) => r.id);
    const doseRes = await pool.query(
      'SELECT record_id, dose_key, value FROM record_doses WHERE record_id = ANY($1::text[])',
      [ids]
    );
    const dosesByRec = new Map();
    for (const d of doseRes.rows) {
      let map = dosesByRec.get(d.record_id);
      if (!map) {
        map = {};
        dosesByRec.set(d.record_id, map);
      }
      if (d.value === 1) map[d.dose_key] = 1;
    }
    return recordRows.map((r) => ({
      id: r.id,
      fecha: r.fecha,
      ciCelular: r.ci_celular,
      nombre: r.nombre,
      fechaNacimiento: r.fecha_nacimiento,
      sex: r.sex,
      nota: r.nota,
      schemaVersion: r.schema_version,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
      vaccines: dosesByRec.get(r.id) || {},
    }));
  }

  async function listRecords(filters = {}) {
    const clauses = [];
    const params = [];
    const addParam = (val) => {
      params.push(val);
      return `$${params.length}`;
    };

    if (filters.date) {
      clauses.push(`fecha = ${addParam(filters.date)}`);
    } else if (filters.month) {
      clauses.push(`fecha LIKE ${addParam(`${filters.month}%`)}`);
    } else {
      if (filters.from) {
        clauses.push(`fecha >= ${addParam(filters.from)}`);
      }
      if (filters.to) {
        clauses.push(`fecha <= ${addParam(filters.to)}`);
      }
    }

    if (filters.q) {
      const p = addParam(`%${String(filters.q).trim().toLowerCase()}%`);
      clauses.push(`(LOWER(nombre) LIKE ${p} OR LOWER(ci_celular) LIKE ${p} OR LOWER(nota) LIKE ${p})`);
    }

    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const orderDir = filters.sort === 'desc' ? 'DESC' : 'ASC';
    const res = await pool.query(
      `SELECT * FROM records ${whereSql} ORDER BY fecha ${orderDir}, created_at ${orderDir}`,
      params
    );
    return attachDoses(res.rows);
  }

  async function getRecordById(id) {
    const res = await pool.query('SELECT * FROM records WHERE id = $1', [id]);
    if (res.rows.length === 0) return null;
    const list = await attachDoses(res.rows);
    return list[0];
  }

  async function upsertRecordWithClient(client, input, forcedId, schema) {
    const nowIso = new Date().toISOString();
    const id = String(forcedId || input.id || crypto.randomUUID());

    const existingRes = await client.query('SELECT created_at, schema_version FROM records WHERE id = $1', [id]);
    const existing = existingRes.rows[0];

    const knownKeys = new Set(flattenVaccineColumns(schema.groups).map((c) => c.key));
    const existingDoseRes = await client.query('SELECT dose_key FROM record_doses WHERE record_id = $1', [id]);
    for (const d of existingDoseRes.rows) knownKeys.add(d.dose_key);

    const cleanVaccines = {};
    if (input.vaccines && typeof input.vaccines === 'object') {
      for (const [k, v] of Object.entries(input.vaccines)) {
        if ((v === 1 || v === true || v === '1') && knownKeys.has(k)) {
          cleanVaccines[k] = 1;
        }
      }
    }

    const sex = input.sex === 'F' || input.sex === 'M' ? input.sex : '';
    const fecha = typeof input.fecha === 'string' ? input.fecha.slice(0, 10) : '';
    const ciCelular = String(input.ciCelular ?? '').trim().slice(0, 60);
    const nombre = String(input.nombre ?? '').trim().slice(0, 140);
    const fechaNacimiento = typeof input.fechaNacimiento === 'string' ? input.fechaNacimiento.slice(0, 10) : '';
    const nota = String(input.nota ?? '').trim().slice(0, 240);
    const createdAt = existing?.created_at || input.createdAt || nowIso;
    const schemaVersion = existing?.schema_version || schema.version;

    await client.query(
      `INSERT INTO records (id, fecha, ci_celular, nombre, fecha_nacimiento, sex, nota, schema_version, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (id) DO UPDATE SET
         fecha = EXCLUDED.fecha,
         ci_celular = EXCLUDED.ci_celular,
         nombre = EXCLUDED.nombre,
         fecha_nacimiento = EXCLUDED.fecha_nacimiento,
         sex = EXCLUDED.sex,
         nota = EXCLUDED.nota,
         updated_at = EXCLUDED.updated_at`,
      [id, fecha, ciCelular, nombre, fechaNacimiento, sex, nota, schemaVersion, createdAt, nowIso]
    );

    await client.query('DELETE FROM record_doses WHERE record_id = $1', [id]);
    for (const key of Object.keys(cleanVaccines)) {
      await client.query('INSERT INTO record_doses (record_id, dose_key, value) VALUES ($1, $2, 1)', [id, key]);
    }
    return id;
  }

  async function upsertRecord(input, forcedId = null) {
    const schema = await getSchema();
    const id = await withTransaction((client) => upsertRecordWithClient(client, input, forcedId, schema));
    return getRecordById(id);
  }

  async function deleteRecord(id) {
    const res = await pool.query('DELETE FROM records WHERE id = $1', [id]);
    return res.rowCount > 0;
  }

  async function importRecords(list, mode = 'merge') {
    const schema = await getSchema();
    await withTransaction(async (client) => {
      if (mode === 'replace') {
        await client.query('DELETE FROM records');
      }
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        await upsertRecordWithClient(client, item, item.id || null, schema);
      }
    });
    return listRecords();
  }

  /* ---------------- Reportes Históricos ---------------- */

  async function getReportData(filters = {}) {
    const [records, schema] = await Promise.all([listRecords(filters), getSchema()]);
    const reportGroups = resolveReportGroups(schema.groups, records);
    const counts = Object.create(null);
    let totalF = 0;
    let totalM = 0;
    let totalDoses = 0;

    for (const r of records) {
      if (r.sex === 'F') totalF += 1;
      if (r.sex === 'M') totalM += 1;
      for (const [k, v] of Object.entries(r.vaccines || {})) {
        if (v === 1) {
          counts[k] = (counts[k] || 0) + 1;
          totalDoses += 1;
        }
      }
    }

    return {
      records,
      groups: reportGroups,
      summary: {
        totalPatients: records.length,
        totalF,
        totalM,
        totalDoses,
        countsByKey: counts,
      },
    };
  }

  /* ---------------- Autenticación Admin ---------------- */

  async function authenticateAdmin(username, password) {
    const res = await pool.query('SELECT * FROM admin_users WHERE username = $1', [String(username || '').trim()]);
    const user = res.rows[0];
    if (!user) return null;
    if (!verifyPassword(password, user.salt, user.password_hash)) return null;

    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = Date.now() + 1000 * 60 * 60 * 12;
    await pool.query('DELETE FROM admin_sessions WHERE expires_at < $1', [Date.now()]);
    await pool.query('INSERT INTO admin_sessions (token, username, expires_at) VALUES ($1, $2, $3)', [
      token,
      user.username,
      expiresAt,
    ]);
    return {
      token,
      username: user.username,
      mustChangePassword: Boolean(user.must_change_password),
    };
  }

  async function getAdminSession(token) {
    if (!token) return null;
    const res = await pool.query('SELECT token, username, expires_at FROM admin_sessions WHERE token = $1', [token]);
    const row = res.rows[0];
    if (!row || Number(row.expires_at) < Date.now()) {
      if (row) await pool.query('DELETE FROM admin_sessions WHERE token = $1', [token]);
      return null;
    }
    const uRes = await pool.query('SELECT must_change_password FROM admin_users WHERE username = $1', [row.username]);
    return {
      username: row.username,
      mustChangePassword: Boolean(uRes.rows[0]?.must_change_password),
    };
  }

  async function logoutAdmin(token) {
    if (!token) return;
    await pool.query('DELETE FROM admin_sessions WHERE token = $1', [token]);
  }

  async function changeAdminPassword(username, currentPassword, newPassword) {
    const res = await pool.query('SELECT * FROM admin_users WHERE username = $1', [username]);
    const user = res.rows[0];
    if (!user) return { ok: false, error: 'Usuario no encontrado' };
    if (!verifyPassword(currentPassword, user.salt, user.password_hash)) {
      return { ok: false, error: 'La contraseña actual es incorrecta' };
    }
    if (!newPassword || String(newPassword).length < 6) {
      return { ok: false, error: 'La nueva contraseña debe tener al menos 6 caracteres' };
    }
    const { salt, hash } = hashPassword(newPassword);
    await pool.query(
      'UPDATE admin_users SET password_hash = $1, salt = $2, must_change_password = FALSE, updated_at = $3 WHERE username = $4',
      [hash, salt, new Date().toISOString(), username]
    );
    return { ok: true };
  }

  async function close() {
    await pool.end();
  }

  return {
    getConfig,
    updateConfig,
    getSchema,
    saveSchema,
    listRecords,
    getRecordById,
    upsertRecord,
    deleteRecord,
    importRecords,
    getReportData,
    authenticateAdmin,
    getAdminSession,
    logoutAdmin,
    changeAdminPassword,
    close,
  };
}
