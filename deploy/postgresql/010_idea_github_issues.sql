BEGIN;
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.solutiondeploy_schema WHERE app_id = 'the-workbench' AND version = 8
    ) THEN
        RAISE EXCEPTION 'The Workbench schema version 8 is required';
    END IF;
END $$;

-- The GitHub issue filed from an entry. idea_id has no foreign key, like journal_comments, so the link
-- survives deleting or reassigning the entry; the ideas table and its versions are unchanged.
CREATE TABLE public.idea_github_issues (
    idea_id UUID PRIMARY KEY,
    claim_id UUID NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('creating', 'uncertain', 'linked')),
    repository TEXT NOT NULL,
    issue_number INTEGER NULL CHECK (issue_number > 0),
    issue_url TEXT NULL,
    claimed_at TIMESTAMPTZ NOT NULL,
    snapshot_title TEXT NULL,
    linked_at TIMESTAMPTZ NULL,
    CHECK ((state = 'linked') = (issue_number IS NOT NULL AND issue_url IS NOT NULL))
);

-- New tables get no automatic runtime privileges; match the runtime grant plan.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sd_the_workbench_runtime') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.idea_github_issues TO sd_the_workbench_runtime;
    END IF;
END $$;

UPDATE public.solutiondeploy_schema SET version = 9 WHERE app_id = 'the-workbench' AND version = 8;
COMMIT;
