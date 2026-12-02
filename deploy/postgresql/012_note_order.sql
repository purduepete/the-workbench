BEGIN;
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.solutiondeploy_schema WHERE app_id = 'the-workbench' AND version = 10
    ) THEN
        RAISE EXCEPTION 'The Workbench schema version 10 is required';
    END IF;
END $$;

CREATE TABLE public.journal_day_orders (
    entry_date DATE NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('home', 'work')),
    ordered_ids UUID[] NOT NULL,
    PRIMARY KEY (entry_date, category)
);

CREATE TABLE public.journal_order_mutations (
    mutation_id UUID PRIMARY KEY,
    entry_date DATE NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('home', 'work')),
    outcome TEXT NOT NULL CHECK (outcome IN ('reordered', 'kept'))
);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sd_the_workbench_runtime') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.journal_day_orders, public.journal_order_mutations
            TO sd_the_workbench_runtime;
    END IF;
END $$;

UPDATE public.solutiondeploy_schema SET version = 11 WHERE app_id = 'the-workbench' AND version = 10;
COMMIT;
