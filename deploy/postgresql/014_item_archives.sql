-- Apply through Manage-Postgres.ps1 ApplySql -Transactional (psql --single-transaction) as the migrator with
-- -OwnerRole sd_the_workbench_owner, after an independent review and a backup. Additive only: the schema-12/13
-- release keeps running while this applies.
\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL lock_timeout = '10s';

DO $$
DECLARE
    current_version INTEGER;
BEGIN
    SELECT version INTO current_version
    FROM public.solutiondeploy_schema
    WHERE app_id = 'the-workbench'
    FOR UPDATE;
    IF current_version IS DISTINCT FROM 12 THEN
        RAISE EXCEPTION 'The Workbench schema version 12 is required';
    END IF;
END $$;

CREATE TABLE public.item_archives (
    item_kind TEXT NOT NULL CHECK (item_kind IN ('task', 'journal')),
    item_id UUID NOT NULL,
    archived_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (item_kind, item_id)
);

CREATE TABLE public.item_archive_mutations (
    mutation_id UUID PRIMARY KEY,
    archived BOOLEAN NOT NULL,
    request_hash TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    results JSONB NOT NULL CHECK (jsonb_typeof(results) = 'array'),
    applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sd_the_workbench_runtime') THEN
        RAISE EXCEPTION 'The Workbench runtime role is required';
    END IF;
    GRANT SELECT, INSERT, DELETE ON public.item_archives TO sd_the_workbench_runtime;
    GRANT SELECT, INSERT ON public.item_archive_mutations TO sd_the_workbench_runtime;
END $$;

DO $$
BEGIN
    UPDATE public.solutiondeploy_schema SET version = 13 WHERE app_id = 'the-workbench' AND version = 12;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The Workbench schema version was not updated';
    END IF;
END $$;

COMMIT;
