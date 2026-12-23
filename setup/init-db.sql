-- ============================================================================
-- KHOI TAO ROLE VA DATABASE CHO SMART GREENHOUSE
-- Cach chay thu cong (tai thu muc setup\):
--   psql -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 -v "db_password=GreenhouseLocal2026!" -f init-db.sql
-- ============================================================================

\if :{?db_password}
\else
  \set db_password 'GreenhouseLocal2026!'
\endif

SELECT set_config('smart_greenhouse.db_password', :'db_password', false);

DO $$
DECLARE
    v_pass text := current_setting('smart_greenhouse.db_password', true);
BEGIN
    IF v_pass IS NULL OR length(v_pass) = 0 THEN
        RAISE EXCEPTION 'Thieu tham so db_password';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'greenhouse_app') THEN
        EXECUTE format('CREATE ROLE greenhouse_app WITH LOGIN PASSWORD %L', v_pass);
    ELSE
        EXECUTE format('ALTER ROLE greenhouse_app WITH LOGIN PASSWORD %L', v_pass);
    END IF;
END $$;

SELECT 'CREATE DATABASE smart_greenhouse OWNER greenhouse_app'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'smart_greenhouse')\gexec
