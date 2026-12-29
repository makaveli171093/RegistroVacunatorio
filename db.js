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

export const VALID_ROLES = ['registrador', 'responsable', 'administrador'];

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
  const connStr = process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
  const useSsl =
    process.env.PGSSL === 'true' ||
    (process.env.PGSSL !== 'false' && (Boolean(process.env.VERCEL) || connStr.includes('sslmode=')));

  const poolConfig =
    poolConfigOverride ||
    (connStr
      ? {
          connectionString: connStr,
          ssl: useSsl ? { rejectUnauthorized: false } : undefined,
        }
      : {
          host: process.env.PGHOST || '127.0.0.1',
          port: Number(process.env.PGPORT || 5432),
          database: process.env.PGDATABASE || 'registro_vacunas',
          user: process.env.PGUSER || 'postgres',
          password: process.env.PGPASSWORD || '',
          ssl: useSsl ? { rejectUnauthorized: false } : undefined,
        });

  const pool = new Pool({
    max: process.env.VERCEL ? 5 : 10,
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

      CREATE TABLE IF NOT EXISTS users (
        username TEXT PRIMARY KEY,
        full_name TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL CHECK (role IN ('registrador', 'responsable', 'administrador')),
        active BOOLEAN NOT NULL DEFAULT TRUE,
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS user_sessions (
        token TEXT PRIMARY KEY,
        username TEXT NOT NULL REFERENCES users(username) ON DELETE CASCADE,
        last_activity_at BIGINT NOT NULL,
        expires_at BIGINT NOT NULL,
        ip_address TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id BIGSERIAL PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        actor_username TEXT NOT NULL,
        actor_role TEXT NOT NULL DEFAULT '',
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL DEFAULT '',
        entity_id TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        ip_address TEXT NOT NULL DEFAULT ''
      );

      CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_username);

      CREATE OR REPLACE FUNCTION prevent_audit_log_mutation() RETURNS TRIGGER AS $$
      BEGIN
        RAISE EXCEPTION 'Los registros de auditoría (audit_logs) son inmutables y no pueden modificarse ni eliminarse.';
      END;
      $$ LANGUAGE plpgsql;

      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_audit_logs_immutable') THEN
          CREATE TRIGGER trg_audit_logs_immutable
          BEFORE UPDATE OR DELETE ON audit_logs
          FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();
        END IF;
      END
      $$;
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
      let initialCfg = { ...DEFAULT_CONFIG, idle_timeout_minutes: '15' };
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
    } else {
      await pool.query(
        'INSERT INTO config (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
        ['idle_timeout_minutes', '15']
      );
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

    // 3. Migración desde tabla legacy admin_users -> users (si existe) y siembra de admin
    const usersCountRes = await pool.query('SELECT COUNT(*)::int AS c FROM users');
    if (usersCountRes.rows[0].c === 0) {
      const legacyAdminCheck = await pool.query(
        "SELECT to_regclass('public.admin_users') AS tbl"
      );
      if (legacyAdminCheck.rows[0]?.tbl) {
        const legacyAdmins = await pool.query('SELECT * FROM admin_users');
        for (const a of legacyAdmins.rows) {
          await pool.query(
            `INSERT INTO users (username, full_name, role, active, password_hash, salt, must_change_password, created_at, updated_at)
             VALUES ($1, $2, 'administrador', TRUE, $3, $4, $5, $6, $6)
             ON CONFLICT (username) DO NOTHING`,
            [a.username, 'Administrador', a.password_hash, a.salt, Boolean(a.must_change_password), a.updated_at || nowIso]
          );
        }
      }
    }

    const usersCountAfter = await pool.query('SELECT COUNT(*)::int AS c FROM users');
    if (usersCountAfter.rows[0].c === 0) {
      const initPass = process.env.ADMIN_INIT_PASS || 'admin1234';
      const { salt, hash } = hashPassword(initPass);
      await pool.query(
        `INSERT INTO users (username, full_name, role, active, password_hash, salt, must_change_password, created_at, updated_at)
         VALUES ($1, $2, 'administrador', TRUE, $3, $4, TRUE, $5, $5)`,
        ['admin', 'Administrador Principal', hash, salt, nowIso]
      );
    }

    // 4. Migración de registros previos si PostgreSQL está vacío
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

  /* ---------------- Auditoría inmutable ---------------- */

  async function writeAuditLog(clientOrPool, entry) {
    await clientOrPool.query(
      `INSERT INTO audit_logs (actor_username, actor_role, action, entity_type, entity_id, summary, details_json, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
      [
        String(entry.actorUsername || 'sistema').slice(0, 80),
        String(entry.actorRole || '').slice(0, 40),
        String(entry.action || 'UNKNOWN').slice(0, 60),
        String(entry.entityType || '').slice(0, 60),
        String(entry.entityId || '').slice(0, 120),
        String(entry.summary || '').slice(0, 300),
        JSON.stringify(entry.details || {}),
        String(entry.ip || '').slice(0, 80),
      ]
    );
  }

  async function logEvent(entry) {
    return writeAuditLog(pool, entry);
  }

  async function listAuditLogs({ limit = 200, offset = 0, actor = '', action = '', from = '', to = '' } = {}) {
    const clauses = [];
    const params = [];
    const addParam = (v) => {
      params.push(v);
      return `$${params.length}`;
    };
    if (actor) clauses.push(`LOWER(actor_username) LIKE ${addParam(`%${actor.trim().toLowerCase()}%`)}`);
    if (action) clauses.push(`action = ${addParam(action.trim())}`);
    if (from) clauses.push(`created_at >= ${addParam(`${from}T00:00:00Z`)}::timestamptz`);
    if (to) clauses.push(`created_at <= ${addParam(`${to}T23:59:59Z`)}::timestamptz`);

    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const safeLimit = Math.min(Math.max(Number(limit) || 200, 1), 1000);
    const safeOffset = Math.max(Number(offset) || 0, 0);
    const limitParam = addParam(safeLimit);
    const offsetParam = addParam(safeOffset);

    const res = await pool.query(
      `SELECT id, created_at, actor_username, actor_role, action, entity_type, entity_id, summary, details_json, ip_address
       FROM audit_logs ${whereSql}
       ORDER BY id DESC
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      params
    );
    return res.rows.map((r) => ({
      id: Number(r.id),
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      actorUsername: r.actor_username,
      actorRole: r.actor_role,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      summary: r.summary,
      details: r.details_json || {},
      ipAddress: r.ip_address || '',
    }));
  }

  /* ---------------- Configuración y Tiempo de Autologout ---------------- */

  async function getConfig() {
    const res = await pool.query('SELECT key, value FROM config');
    const out = { ...DEFAULT_CONFIG };
    for (const r of res.rows) {
      if (r.key === 'idle_timeout_minutes') continue;
      out[r.key] = r.value;
    }
    return out;
  }

  async function getIdleTimeoutMinutes() {
    const res = await pool.query("SELECT value FROM config WHERE key = 'idle_timeout_minutes'");
    const parsed = Number(res.rows[0]?.value);
    if (!Number.isFinite(parsed) || parsed < 1) return 15;
    return Math.min(Math.floor(parsed), 1440);
  }

  async function setIdleTimeoutMinutes(minutes, actor, ip = '') {
    const num = Math.floor(Number(minutes));
    if (!Number.isFinite(num) || num < 1 || num > 1440) {
      throw new Error('El tiempo de autologout debe estar entre 1 y 1440 minutos.');
    }
    const prev = await getIdleTimeoutMinutes();
    await pool.query(
      `INSERT INTO config (key, value) VALUES ('idle_timeout_minutes', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [String(num)]
    );
    await writeAuditLog(pool, {
      actorUsername: actor.username,
      actorRole: actor.role,
      action: 'SETTINGS_UPDATE',
      entityType: 'config',
      entityId: 'idle_timeout_minutes',
      summary: `Tiempo de autologout cambiado de ${prev} min a ${num} min`,
      details: { before: prev, after: num },
      ip,
    });
    return num;
  }

  async function updateConfig(patch, actor = null, ip = '') {
    const allowed = ['regional', 'licenciada1', 'licenciada2', 'horario'];
    const before = await getConfig();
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
      if (actor) {
        await writeAuditLog(client, {
          actorUsername: actor.username,
          actorRole: actor.role,
          action: 'CONFIG_UPDATE',
          entityType: 'config',
          entityId: 'service_header',
          summary: 'Actualizó datos institucionales del servicio',
          details: { before, patch },
          ip,
        });
      }
    });
    return getConfig();
  }

  /* ---------------- Esquema Dinámico ---------------- */

  async function getSchema() {
    const res = await pool.query('SELECT version, schema_json, updated_at FROM vaccine_schema WHERE id = 1');
    const row = res.rows[0];
    return {
      version: row.version,
      groups: typeof row.schema_json === 'string' ? JSON.parse(row.schema_json) : row.schema_json,
      updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
    };
  }

  async function saveSchema(rawGroups, actor = null, ip = '') {
    const normalized = normalizeSchemaGroups(rawGroups);
    const nowIso = new Date().toISOString();
    const prev = await getSchema();
    const prevCols = flattenVaccineColumns(prev.groups).length;
    const nextCols = flattenVaccineColumns(normalized).length;

    await withTransaction(async (client) => {
      await client.query(
        'UPDATE vaccine_schema SET version = version + 1, schema_json = $1::jsonb, updated_at = $2 WHERE id = 1',
        [JSON.stringify(normalized), nowIso]
      );
      if (actor) {
        await writeAuditLog(client, {
          actorUsername: actor.username,
          actorRole: actor.role,
          action: 'SCHEMA_UPDATE',
          entityType: 'vaccine_schema',
          entityId: `v${prev.version + 1}`,
          summary: `Actualizó esquema de vacunas (v${prev.version} → v${prev.version + 1}, ${prevCols} → ${nextCols} dosis)`,
          details: { prevVersion: prev.version, nextVersion: prev.version + 1, prevCols, nextCols },
          ip,
        });
      }
    });
    return getSchema();
  }

  /* ---------------- Registros de Pacientes ---------------- */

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

  async function upsertRecordWithClient(client, input, forcedId, schema, actor = null, ip = '', logChanges = true) {
    const nowIso = new Date().toISOString();
    const id = String(forcedId || input.id || crypto.randomUUID());

    const existingRes = await client.query('SELECT * FROM records WHERE id = $1', [id]);
    const existing = existingRes.rows[0];

    const knownKeys = new Set(flattenVaccineColumns(schema.groups).map((c) => c.key));
    const existingDoseRes = await client.query('SELECT dose_key FROM record_doses WHERE record_id = $1', [id]);
    const prevDoses = new Set(existingDoseRes.rows.map((d) => d.dose_key));
    for (const k of prevDoses) knownKeys.add(k);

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
    const nextDoses = Object.keys(cleanVaccines);
    for (const key of nextDoses) {
      await client.query('INSERT INTO record_doses (record_id, dose_key, value) VALUES ($1, $2, 1)', [id, key]);
    }

    if (logChanges && actor) {
      if (!existing) {
        await writeAuditLog(client, {
          actorUsername: actor.username,
          actorRole: actor.role,
          action: 'RECORD_CREATE',
          entityType: 'record',
          entityId: id,
          summary: `Creó registro: ${nombre || ciCelular || '(sin nombre)'} (${fecha || 'sin fecha'}) · ${nextDoses.length} dosis`,
          details: { fecha, ciCelular, nombre, fechaNacimiento, sex, doses: nextDoses },
          ip,
        });
      } else {
        const changes = {};
        if (existing.fecha !== fecha) changes.fecha = { before: existing.fecha, after: fecha };
        if (existing.ci_celular !== ciCelular) changes.ciCelular = { before: existing.ci_celular, after: ciCelular };
        if (existing.nombre !== nombre) changes.nombre = { before: existing.nombre, after: nombre };
        if (existing.fecha_nacimiento !== fechaNacimiento) {
          changes.fechaNacimiento = { before: existing.fecha_nacimiento, after: fechaNacimiento };
        }
        if (existing.sex !== sex) changes.sex = { before: existing.sex, after: sex };
        const addedDoses = nextDoses.filter((k) => !prevDoses.has(k));
        const removedDoses = Array.from(prevDoses).filter((k) => !cleanVaccines[k]);
        if (addedDoses.length) changes.addedDoses = addedDoses;
        if (removedDoses.length) changes.removedDoses = removedDoses;

        if (Object.keys(changes).length > 0) {
          await writeAuditLog(client, {
            actorUsername: actor.username,
            actorRole: actor.role,
            action: 'RECORD_UPDATE',
            entityType: 'record',
            entityId: id,
            summary: `Modificó registro: ${nombre || existing.nombre || ciCelular || id} (${Object.keys(changes).join(', ')})`,
            details: changes,
            ip,
          });
        }
      }
    }

    return id;
  }

  async function upsertRecord(input, forcedId = null, actor = null, ip = '') {
    const schema = await getSchema();
    const id = await withTransaction((client) =>
      upsertRecordWithClient(client, input, forcedId, schema, actor, ip, true)
    );
    return getRecordById(id);
  }

  async function deleteRecord(id, actor = null, ip = '') {
    return withTransaction(async (client) => {
      const existingRes = await client.query('SELECT * FROM records WHERE id = $1', [id]);
      if (existingRes.rows.length === 0) return false;
      const existing = existingRes.rows[0];
      const doseRes = await client.query('SELECT dose_key FROM record_doses WHERE record_id = $1', [id]);
      const doses = doseRes.rows.map((d) => d.dose_key);

      await client.query('DELETE FROM records WHERE id = $1', [id]);

      if (actor) {
        await writeAuditLog(client, {
          actorUsername: actor.username,
          actorRole: actor.role,
          action: 'RECORD_DELETE',
          entityType: 'record',
          entityId: id,
          summary: `Eliminó registro: ${existing.nombre || existing.ci_celular || '(sin nombre)'} (${existing.fecha || 'sin fecha'})`,
          details: {
            fecha: existing.fecha,
            ciCelular: existing.ci_celular,
            nombre: existing.nombre,
            fechaNacimiento: existing.fecha_nacimiento,
            sex: existing.sex,
            doses,
          },
          ip,
        });
      }
      return true;
    });
  }

  async function importRecords(list, mode = 'merge', actor = null, ip = '') {
    const schema = await getSchema();
    let count = 0;
    await withTransaction(async (client) => {
      if (mode === 'replace') {
        await client.query('DELETE FROM records');
      }
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        await upsertRecordWithClient(client, item, item.id || null, schema, actor, ip, false);
        count += 1;
      }
      if (actor) {
        await writeAuditLog(client, {
          actorUsername: actor.username,
          actorRole: actor.role,
          action: 'RECORDS_IMPORT',
          entityType: 'records',
          entityId: mode,
          summary: `Importó ${count} registros desde respaldo JSON (modo: ${mode})`,
          details: { count, mode },
          ip,
        });
      }
    });
    return listRecords();
  }

  async function purgeAllRecords(actor, password, ip = '') {
    const userRes = await pool.query('SELECT * FROM users WHERE username = $1', [actor.username]);
    const user = userRes.rows[0];
    if (!user || !verifyPassword(password, user.salt, user.password_hash)) {
      return { ok: false, error: 'Contraseña de administrador incorrecta.' };
    }

    const deletedCount = await withTransaction(async (client) => {
      const countRes = await client.query('SELECT COUNT(*)::int AS c FROM records');
      const total = countRes.rows[0].c;
      await client.query('DELETE FROM records');
      await writeAuditLog(client, {
        actorUsername: actor.username,
        actorRole: actor.role,
        action: 'PURGE_ALL_RECORDS',
        entityType: 'database',
        entityId: 'records',
        summary: `Limpieza total de base de registros (${total} registros eliminados para nuevo período)`,
        details: { deletedCount: total },
        ip,
      });
      return total;
    });

    return { ok: true, deletedCount };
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

  /* ---------------- Usuarios, Roles y Sesiones con Autologout ---------------- */

  async function authenticateUser(username, password, ip = '') {
    const cleanUser = String(username || '').trim();
    const res = await pool.query('SELECT * FROM users WHERE username = $1', [cleanUser]);
    const user = res.rows[0];
    if (!user || !user.active || !verifyPassword(password, user.salt, user.password_hash)) {
      await writeAuditLog(pool, {
        actorUsername: cleanUser || 'desconocido',
        actorRole: user?.role || '',
        action: 'LOGIN_FAILED',
        entityType: 'session',
        entityId: cleanUser,
        summary: `Intento fallido de inicio de sesión para "${cleanUser}"`,
        details: { reason: !user ? 'not_found' : !user.active ? 'inactive' : 'bad_password' },
        ip,
      });
      return { ok: false, error: !user?.active && user ? 'Usuario desactivado' : 'Usuario o contraseña incorrectos' };
    }

    const timeoutMinutes = await getIdleTimeoutMinutes();
    const now = Date.now();
    const expiresAt = now + timeoutMinutes * 60 * 1000;
    const token = crypto.randomBytes(32).toString('hex');

    await pool.query('DELETE FROM user_sessions WHERE expires_at < $1', [now]);
    await pool.query(
      'INSERT INTO user_sessions (token, username, last_activity_at, expires_at, ip_address) VALUES ($1, $2, $3, $4, $5)',
      [token, user.username, now, expiresAt, ip]
    );

    await writeAuditLog(pool, {
      actorUsername: user.username,
      actorRole: user.role,
      action: 'LOGIN_SUCCESS',
      entityType: 'session',
      entityId: user.username,
      summary: `Inició sesión (${user.role})`,
      details: { timeoutMinutes },
      ip,
    });

    return {
      ok: true,
      token,
      user: {
        username: user.username,
        fullName: user.full_name,
        role: user.role,
        mustChangePassword: Boolean(user.must_change_password),
        idleTimeoutMinutes: timeoutMinutes,
      },
    };
  }

  async function validateAndTouchSession(token, ip = '') {
    if (!token) return { valid: false, reason: 'missing' };
    const res = await pool.query(
      `SELECT s.token, s.username, s.expires_at, u.full_name, u.role, u.active, u.must_change_password
       FROM user_sessions s
       JOIN users u ON u.username = s.username
       WHERE s.token = $1`,
      [token]
    );
    const row = res.rows[0];
    if (!row) return { valid: false, reason: 'invalid' };
    const now = Date.now();
    if (!row.active) {
      await pool.query('DELETE FROM user_sessions WHERE token = $1', [token]);
      return { valid: false, reason: 'inactive' };
    }
    if (Number(row.expires_at) < now) {
      await pool.query('DELETE FROM user_sessions WHERE token = $1', [token]);
      await writeAuditLog(pool, {
        actorUsername: row.username,
        actorRole: row.role,
        action: 'SESSION_TIMEOUT',
        entityType: 'session',
        entityId: row.username,
        summary: 'Sesión cerrada automáticamente por inactividad',
        ip,
      });
      return { valid: false, reason: 'timeout' };
    }

    const timeoutMinutes = await getIdleTimeoutMinutes();
    const nextExpires = now + timeoutMinutes * 60 * 1000;
    await pool.query(
      'UPDATE user_sessions SET last_activity_at = $1, expires_at = $2 WHERE token = $3',
      [now, nextExpires, token]
    );

    return {
      valid: true,
      user: {
        username: row.username,
        fullName: row.full_name,
        role: row.role,
        mustChangePassword: Boolean(row.must_change_password),
        idleTimeoutMinutes: timeoutMinutes,
      },
    };
  }

  async function logoutUser(token, ip = '') {
    if (!token) return;
    const res = await pool.query(
      `SELECT s.username, u.role FROM user_sessions s LEFT JOIN users u ON u.username = s.username WHERE s.token = $1`,
      [token]
    );
    const row = res.rows[0];
    await pool.query('DELETE FROM user_sessions WHERE token = $1', [token]);
    if (row) {
      await writeAuditLog(pool, {
        actorUsername: row.username,
        actorRole: row.role || '',
        action: 'LOGOUT',
        entityType: 'session',
        entityId: row.username,
        summary: 'Cerró sesión',
        ip,
      });
    }
  }

  async function listUsers() {
    const res = await pool.query(
      'SELECT username, full_name, role, active, must_change_password, created_at, updated_at FROM users ORDER BY username ASC'
    );
    return res.rows.map((u) => ({
      username: u.username,
      fullName: u.full_name,
      role: u.role,
      active: Boolean(u.active),
      mustChangePassword: Boolean(u.must_change_password),
      createdAt: u.created_at instanceof Date ? u.created_at.toISOString() : String(u.created_at),
      updatedAt: u.updated_at instanceof Date ? u.updated_at.toISOString() : String(u.updated_at),
    }));
  }

  async function createUser({ username, fullName, role, password }, actor, ip = '') {
    const cleanUser = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,32}$/.test(cleanUser)) {
      return { ok: false, error: 'El usuario debe tener 3-32 caracteres (letras minúsculas, números, ., _ o -).' };
    }
    if (!VALID_ROLES.includes(role)) {
      return { ok: false, error: 'Categoría de usuario inválida.' };
    }
    if (!password || String(password).length < 6) {
      return { ok: false, error: 'La contraseña debe tener al menos 6 caracteres.' };
    }
    const existing = await pool.query('SELECT username FROM users WHERE username = $1', [cleanUser]);
    if (existing.rows.length > 0) {
      return { ok: false, error: `El usuario "${cleanUser}" ya existe.` };
    }

    const nowIso = new Date().toISOString();
    const { salt, hash } = hashPassword(password);
    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO users (username, full_name, role, active, password_hash, salt, must_change_password, created_at, updated_at)
         VALUES ($1, $2, $3, TRUE, $4, $5, TRUE, $6, $6)`,
        [cleanUser, String(fullName || '').trim().slice(0, 120), role, hash, salt, nowIso]
      );
      await writeAuditLog(client, {
        actorUsername: actor.username,
        actorRole: actor.role,
        action: 'USER_CREATE',
        entityType: 'user',
        entityId: cleanUser,
        summary: `Creó usuario "${cleanUser}" con categoría ${role}`,
        details: { username: cleanUser, fullName: String(fullName || '').trim(), role },
        ip,
      });
    });

    return { ok: true };
  }

  async function updateUser(targetUsername, patch, actor, ip = '') {
    const cleanTarget = String(targetUsername || '').trim();
    const res = await pool.query('SELECT * FROM users WHERE username = $1', [cleanTarget]);
    const target = res.rows[0];
    if (!target) return { ok: false, error: 'Usuario no encontrado.' };

    const nextRole = patch.role !== undefined ? patch.role : target.role;
    const nextActive = patch.active !== undefined ? Boolean(patch.active) : Boolean(target.active);
    const nextName = patch.fullName !== undefined ? String(patch.fullName || '').trim().slice(0, 120) : target.full_name;

    if (!VALID_ROLES.includes(nextRole)) {
      return { ok: false, error: 'Categoría de usuario inválida.' };
    }

    // Evitar desactivar o degradar al último administrador activo
    if (target.role === 'administrador' && target.active && (nextRole !== 'administrador' || !nextActive)) {
      const otherAdmins = await pool.query(
        "SELECT COUNT(*)::int AS c FROM users WHERE role = 'administrador' AND active = TRUE AND username <> $1",
        [cleanTarget]
      );
      if (otherAdmins.rows[0].c === 0) {
        return { ok: false, error: 'No puedes desactivar o cambiar el rol del último administrador activo.' };
      }
    }

    const nowIso = new Date().toISOString();
    await withTransaction(async (client) => {
      await client.query(
        'UPDATE users SET full_name = $1, role = $2, active = $3, updated_at = $4 WHERE username = $5',
        [nextName, nextRole, nextActive, nowIso, cleanTarget]
      );
      if (patch.newPassword) {
        if (String(patch.newPassword).length < 6) {
          throw new Error('La contraseña debe tener al menos 6 caracteres.');
        }
        const { salt, hash } = hashPassword(patch.newPassword);
        await client.query(
          'UPDATE users SET password_hash = $1, salt = $2, must_change_password = TRUE, updated_at = $3 WHERE username = $4',
          [hash, salt, nowIso, cleanTarget]
        );
      }
      if (!nextActive) {
        await client.query('DELETE FROM user_sessions WHERE username = $1', [cleanTarget]);
      }
      await writeAuditLog(client, {
        actorUsername: actor.username,
        actorRole: actor.role,
        action: 'USER_UPDATE',
        entityType: 'user',
        entityId: cleanTarget,
        summary: `Actualizó usuario "${cleanTarget}" (rol: ${nextRole}, activo: ${nextActive}${patch.newPassword ? ', reseteó clave' : ''})`,
        details: {
          before: { fullName: target.full_name, role: target.role, active: Boolean(target.active) },
          after: { fullName: nextName, role: nextRole, active: nextActive, passwordReset: Boolean(patch.newPassword) },
        },
        ip,
      });
    });

    return { ok: true };
  }

  async function changeOwnPassword(username, currentPassword, newPassword, ip = '') {
    const res = await pool.query('SELECT * FROM users WHERE username = $1', [username]);
    const user = res.rows[0];
    if (!user) return { ok: false, error: 'Usuario no encontrado' };
    if (!verifyPassword(currentPassword, user.salt, user.password_hash)) {
      return { ok: false, error: 'La contraseña actual es incorrecta' };
    }
    if (!newPassword || String(newPassword).length < 6) {
      return { ok: false, error: 'La nueva contraseña debe tener al menos 6 caracteres' };
    }
    const { salt, hash } = hashPassword(newPassword);
    await withTransaction(async (client) => {
      await client.query(
        'UPDATE users SET password_hash = $1, salt = $2, must_change_password = FALSE, updated_at = $3 WHERE username = $4',
        [hash, salt, new Date().toISOString(), username]
      );
      await writeAuditLog(client, {
        actorUsername: user.username,
        actorRole: user.role,
        action: 'USER_PASSWORD_CHANGE',
        entityType: 'user',
        entityId: user.username,
        summary: 'Cambió su propia contraseña',
        ip,
      });
    });
    return { ok: true };
  }

  async function close() {
    await pool.end();
  }

  return {
    getConfig,
    updateConfig,
    getIdleTimeoutMinutes,
    setIdleTimeoutMinutes,
    getSchema,
    saveSchema,
    listRecords,
    getRecordById,
    upsertRecord,
    deleteRecord,
    importRecords,
    purgeAllRecords,
    getReportData,
    logEvent,
    listAuditLogs,
    authenticateUser,
    validateAndTouchSession,
    logoutUser,
    listUsers,
    createUser,
    updateUser,
    changeOwnPassword,
    close,
  };
}
