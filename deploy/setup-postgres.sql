-- Ejecutar como usuario postgres (en Ubuntu: sudo -u postgres psql -f deploy/setup-postgres.sql)
-- Cambia 'CAMBIA_ESTA_CLAVE' antes de ejecutar en producción.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vacunas_user') THEN
    CREATE ROLE vacunas_user WITH LOGIN PASSWORD 'CAMBIA_ESTA_CLAVE';
  END IF;
END
$$;

SELECT 'CREATE DATABASE registro_vacunas OWNER vacunas_user ENCODING ''UTF8'''
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'registro_vacunas')\gexec

GRANT ALL PRIVILEGES ON DATABASE registro_vacunas TO vacunas_user;
