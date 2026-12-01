BEGIN;
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.solutiondeploy_schema WHERE app_id = 'the-workbench' AND version = 9
    ) THEN
        RAISE EXCEPTION 'The Workbench schema version 9 is required';
    END IF;
END $$;
ALTER TABLE public.tasks ALTER COLUMN task_date DROP NOT NULL;
ALTER TABLE public.task_mutations ALTER COLUMN task_date DROP NOT NULL;
ALTER TABLE public.task_mutations ADD COLUMN previous_task_date DATE;
ALTER TABLE public.task_mutations ADD COLUMN has_previous BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE public.solutiondeploy_schema SET version = 10 WHERE app_id = 'the-workbench' AND version = 9;
COMMIT;
