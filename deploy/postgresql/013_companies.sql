-- Apply only after an independent review, a backup, and stopping Workbench writes.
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
    IF current_version IS DISTINCT FROM 11 THEN
        RAISE EXCEPTION 'The Workbench schema version 11 is required';
    END IF;
END $$;

LOCK TABLE public.tasks, public.journal_entries IN ACCESS EXCLUSIVE MODE;

CREATE TABLE public.companies (
    id UUID PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 128),
    archived BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE UNIQUE INDEX companies_name_unique ON public.companies (lower(trim(name)));

CREATE TABLE public.company_defaults (
    category TEXT PRIMARY KEY CHECK (category IN ('home', 'work')),
    company_id UUID NOT NULL REFERENCES public.companies(id)
);

INSERT INTO public.companies (id, name)
VALUES (gen_random_uuid(), 'Headlong Labs'), (gen_random_uuid(), 'Microsoft');
INSERT INTO public.company_defaults (category, company_id)
SELECT 'home', id FROM public.companies WHERE name = 'Headlong Labs'
UNION ALL
SELECT 'work', id FROM public.companies WHERE name = 'Microsoft';

ALTER TABLE public.tasks ADD COLUMN company_id UUID REFERENCES public.companies(id);
ALTER TABLE public.journal_entries ADD COLUMN company_id UUID REFERENCES public.companies(id);

UPDATE public.tasks AS task
SET company_id = defaults.company_id
FROM public.company_defaults AS defaults
WHERE defaults.category = task.category;
UPDATE public.journal_entries AS entry
SET company_id = defaults.company_id
FROM public.company_defaults AS defaults
WHERE defaults.category = CASE WHEN entry.category = 'work' THEN 'work' ELSE 'home' END;

CREATE TABLE public.company_assignment_mutations (
    mutation_id UUID PRIMARY KEY,
    item_kind TEXT NOT NULL CHECK (item_kind IN ('task', 'journal')),
    item_id UUID NOT NULL,
    expected_company_id UUID,
    company_id UUID,
    outcome TEXT NOT NULL CHECK (outcome IN ('updated', 'kept')),
    applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.company_mutations (
    mutation_id UUID PRIMARY KEY,
    outcome TEXT NOT NULL CHECK (outcome IN ('updated', 'kept')),
    applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.solutiondeploy_migration_operations (
    operation_id TEXT PRIMARY KEY CHECK (operation_id ~ '^[a-z0-9][a-z0-9-]{1,79}$'),
    plan_hash TEXT NOT NULL CHECK (plan_hash ~ '^[a-f0-9]{64}$'),
    migration_sha256 TEXT NOT NULL CHECK (migration_sha256 ~ '^[a-f0-9]{64}$'),
    committed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION public.workbench_default_company() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('the-workbench:companies'));
    SELECT defaults.company_id INTO NEW.company_id
    FROM public.company_defaults AS defaults
    JOIN public.companies AS company ON company.id = defaults.company_id AND NOT company.archived
    WHERE defaults.category = CASE WHEN NEW.category = 'work' THEN 'work' ELSE 'home' END;
    RETURN NEW;
END $$;

CREATE TRIGGER tasks_default_company BEFORE INSERT ON public.tasks
FOR EACH ROW EXECUTE FUNCTION public.workbench_default_company();
CREATE TRIGGER journal_default_company BEFORE INSERT ON public.journal_entries
FOR EACH ROW EXECUTE FUNCTION public.workbench_default_company();

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sd_the_workbench_runtime') THEN
        RAISE EXCEPTION 'The Workbench runtime role is required';
    END IF;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.companies, public.company_defaults
        TO sd_the_workbench_runtime;
    GRANT SELECT, INSERT ON public.company_assignment_mutations, public.company_mutations
        TO sd_the_workbench_runtime;
END $$;

DO $commit_evidence$
DECLARE
    operation_id TEXT := current_setting('solutiondeploy.workbench_operation_id', true);
    plan_hash TEXT := current_setting('solutiondeploy.workbench_plan_hash', true);
    migration_sha256 TEXT := current_setting('solutiondeploy.workbench_migration_sha256', true);
BEGIN
    IF operation_id IS NOT NULL THEN
        IF operation_id !~ '^[a-z0-9][a-z0-9-]{1,79}$' OR
           plan_hash !~ '^[a-f0-9]{64}$' OR migration_sha256 !~ '^[a-f0-9]{64}$' THEN
            RAISE EXCEPTION 'Workbench migration operation evidence is invalid';
        END IF;
        INSERT INTO public.solutiondeploy_migration_operations
            (operation_id, plan_hash, migration_sha256)
        VALUES (operation_id, plan_hash, migration_sha256);
    END IF;
END
$commit_evidence$;

DO $$
BEGIN
    UPDATE public.solutiondeploy_schema SET version = 12 WHERE app_id = 'the-workbench' AND version = 11;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The Workbench schema version was not updated';
    END IF;
END $$;
COMMIT;
