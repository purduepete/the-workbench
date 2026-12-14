import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresCompanyStore } from '../server/companies.js';
import { PostgresIdeasStore } from '../server/store.js';
import type { GlobalNoteSave, JournalSave } from '../shared/contracts.js';
import type { TaskMutation } from '../shared/tasks.js';

const url = process.env.TEST_DATABASE_URL;
const expectedSystemIdentifier = process.env.TEST_POSTGRES_SYSTEM_IDENTIFIER;
if (url) {
    const target = new URL(url);
    if (
        !['postgres:', 'postgresql:'].includes(target.protocol) ||
        !['localhost', '127.0.0.1'].includes(target.hostname) ||
        target.port !== '55450' ||
        target.pathname !== '/the_workbench_test' ||
        target.username !== 'workbench_test' ||
        target.search !== '' ||
        target.hash !== ''
    ) {
        throw new Error(
            'PostgreSQL tests require the local disposable the_workbench_test database on port 55450 and workbench_test role, without connection overrides.'
        );
    }
    if (!expectedSystemIdentifier || !/^\d+$/.test(expectedSystemIdentifier)) {
        throw new Error('PostgreSQL tests require the independently verified disposable cluster system identifier.');
    }
    if (Object.keys(process.env).some((name) => /^PG/i.test(name))) {
        throw new Error('PostgreSQL tests do not allow inherited PG environment variables.');
    }
}
const enabled = Boolean(url);
const legacyReceiptId = randomUUID();
const orphanReceiptId = randomUUID();
const existingIdeaId = randomUUID();
const existingTaskId = randomUUID();
const existingTaskReceiptId = randomUUID();

const save = (baseVersion: number, body: string): JournalSave => ({
    kind: 'save',
    mutationId: randomUUID(),
    entryDate: '2026-10-29',
    baseVersion,
    body,
    tags: [],
    updatedAt: '2026-10-29T20:05:00.000Z',
    editedLabel: '10/29/2026 13:05',
});

const globalSave = (id: string, baseVersion: number, body: string, legacyPinned?: boolean): GlobalNoteSave => ({
    kind: 'save',
    mutationId: randomUUID(),
    id,
    baseVersion,
    title: 'Postgres global note',
    body,
    tags: [],
    ...(legacyPinned === undefined ? {} : { pinned: legacyPinned }),
    updatedAt: '2026-10-29T20:05:00.000Z',
    editedLabel: '10/29/2026 13:05',
});

describe.skipIf(!enabled)('PostgresIdeasStore journal against a real database', () => {
    let pool: pg.Pool;
    let store: PostgresIdeasStore;
    let backfilled: { category: string; company: string }[];
    let companyMigration: string;
    let missingRoleState: { version: number; companies: string | null };

    beforeAll(async () => {
        pool = new pg.Pool({ connectionString: url, max: 6 });
        const identity = await pool.query<{
            database: string;
            username: string;
            system_identifier: string;
            objects: string;
            runtime_role_exists: boolean;
        }>(`SELECT current_database() AS database, session_user AS username,
                   (pg_control_system()).system_identifier::text AS system_identifier,
                   ((SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace)
                    + (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
                    + (SELECT count(*) FROM pg_type WHERE typnamespace = 'public'::regnamespace))::text AS objects,
                   EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sd_the_workbench_runtime') AS runtime_role_exists`);
        const target = identity.rows[0];
        if (
            !target ||
            target.database !== 'the_workbench_test' ||
            target.username !== 'workbench_test' ||
            target.system_identifier !== expectedSystemIdentifier ||
            target.objects !== '0' ||
            target.runtime_role_exists
        ) {
            throw new Error(
                'PostgreSQL tests require the verified fresh disposable cluster with an empty public schema.'
            );
        }
        for (const file of [
            '001_initial.sql',
            '002_journal.sql',
            '003_tasks.sql',
            '004_application_id.sql',
            '005_note_categories.sql',
        ]) {
            await pool.query(await readFile(new URL(`../deploy/postgresql/${file}`, import.meta.url), 'utf8'));
        }
        await pool.query(
            `INSERT INTO public.journal_entries
                 (entry_date, body, tags, category, deleted, created_at, updated_at, version)
             VALUES ('2026-01-01', 'Retained work', '{}', 'work', FALSE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 2)`
        );
        await pool.query(
            `INSERT INTO public.journal_mutations (mutation_id, entry_date, outcome, result_version)
             VALUES ($1, '2026-01-01', 'created', 1)`,
            [legacyReceiptId]
        );
        await pool.query(
            await readFile(new URL('../deploy/postgresql/006_daily_note_sections.sql', import.meta.url), 'utf8')
        );
        await pool.query(
            `INSERT INTO public.ideas (id, title, body, tags, pinned, archived, solution, status, created_at, updated_at, version)
             VALUES ($1, 'Existing idea', 'Body', '{home}', TRUE, FALSE, 'ferry-tracker', 'done',
                     '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z', 4)`,
            [existingIdeaId]
        );
        await pool.query(
            await readFile(new URL('../deploy/postgresql/007_idea_priority.sql', import.meta.url), 'utf8')
        );
        // A kept delete for a day that never had a row leaves a receipt with no note.
        await pool.query(
            `INSERT INTO public.journal_mutations (mutation_id, entry_date, outcome, result_version, category)
             VALUES ($1, '2026-02-02', 'kept', 0, 'home')`,
            [orphanReceiptId]
        );
        await pool.query(
            await readFile(new URL('../deploy/postgresql/008_multiple_daily_notes.sql', import.meta.url), 'utf8')
        );
        await pool.query(
            await readFile(new URL('../deploy/postgresql/009_note_comments.sql', import.meta.url), 'utf8')
        );
        await pool.query(
            await readFile(new URL('../deploy/postgresql/010_idea_github_issues.sql', import.meta.url), 'utf8')
        );
        await pool.query(
            `INSERT INTO public.tasks (id, task_date, category, title, body, position, created_at, updated_at, version)
             VALUES ($1, '2026-01-02', 'home', 'Existing task', 'Retained', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 1)`,
            [existingTaskId]
        );
        await pool.query(
            `INSERT INTO public.task_mutations (mutation_id, task_date, outcome)
             VALUES ($1, '2026-01-02', 'created')`,
            [existingTaskReceiptId]
        );
        await pool.query(
            await readFile(new URL('../deploy/postgresql/011_undated_tasks.sql', import.meta.url), 'utf8')
        );
        await pool.query(await readFile(new URL('../deploy/postgresql/012_note_order.sql', import.meta.url), 'utf8'));
        const unclassifiedId = randomUUID();
        await pool.query(
            `INSERT INTO public.journal_entries
                (id, entry_date, body, tags, category, deleted, created_at, updated_at, version)
             VALUES ($1, '2025-01-01', 'Unclassified', '{}', 'unclassified', FALSE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 1)`,
            [unclassifiedId]
        );
        const migration = await readFile(new URL('../deploy/postgresql/013_companies.sql', import.meta.url), 'utf8');
        const psqlCommand = '\\set ON_ERROR_STOP 1';
        if (!migration.includes(psqlCommand)) throw new Error('Expected the migration psql error-stop command.');
        companyMigration = migration.replace(psqlCommand, '');
        const client = await pool.connect();
        try {
            try {
                await expect(client.query(companyMigration)).rejects.toThrow('The Workbench runtime role is required');
            } finally {
                await client.query('ROLLBACK');
            }
            const result = await client.query<{ version: number; companies: string | null }>(
                `SELECT version, to_regclass('public.companies')::text AS companies
                 FROM public.solutiondeploy_schema WHERE app_id = 'the-workbench'`
            );
            missingRoleState = result.rows[0];
        } finally {
            client.release();
        }
        await pool.query('CREATE ROLE sd_the_workbench_runtime NOLOGIN');
        await pool.query(companyMigration);
        const assignments = await pool.query<{ category: string; company: string }>(
            `SELECT task.category, company.name AS company
             FROM public.tasks task JOIN public.companies company ON company.id = task.company_id WHERE task.id = $1
             UNION ALL
             SELECT entry.category, company.name AS company
             FROM public.journal_entries entry JOIN public.companies company ON company.id = entry.company_id
             WHERE entry.body = 'Retained work' OR entry.id = $2`,
            [existingTaskId, unclassifiedId]
        );
        backfilled = assignments.rows;
        await pool.query('DELETE FROM public.journal_entries WHERE id = $1', [unclassifiedId]);
        const archiveMigration = await readFile(
            new URL('../deploy/postgresql/014_item_archives.sql', import.meta.url),
            'utf8'
        );
        if (!archiveMigration.includes(psqlCommand)) throw new Error('Expected the migration psql error-stop command.');
        await pool.query(archiveMigration.replace(psqlCommand, ''));
        store = new PostgresIdeasStore(pool);
    });

    afterAll(async () => {
        await pool?.end();
    });

    it('backfills task, work note and unclassified note companies', () => {
        expect(backfilled).toEqual(
            expect.arrayContaining([
                { category: 'home', company: 'Headlong Labs' },
                { category: 'work', company: 'Microsoft' },
                { category: 'unclassified', company: 'Headlong Labs' },
            ])
        );
        expect(backfilled).toHaveLength(3);
    });

    it('grants the runtime role access to the new company tables', async () => {
        const result = await pool.query<{ access: boolean; ledger_write: boolean }>(
            `SELECT
                (SELECT bool_and(has_table_privilege('sd_the_workbench_runtime', 'public.' || table_name, privilege))
                 FROM (VALUES
                     ('companies', 'SELECT,INSERT,UPDATE,DELETE'),
                     ('company_defaults', 'SELECT,INSERT,UPDATE,DELETE'),
                     ('company_mutations', 'SELECT,INSERT'),
                     ('company_assignment_mutations', 'SELECT,INSERT')
                 ) AS required(table_name, privileges)
                 CROSS JOIN LATERAL unnest(string_to_array(privileges, ',')) AS privilege) AS access,
                has_table_privilege('sd_the_workbench_runtime', 'public.solutiondeploy_schema', 'INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_write`
        );
        expect(result.rows[0]).toEqual({ access: true, ledger_write: false });
    });

    it('rolls back the migration if the runtime role is missing', () => {
        expect(missingRoleState).toEqual({ version: 11, companies: null });
    });

    it('locks the schema version before checking it', async () => {
        const holder = await pool.connect();
        const migrator = await pool.connect();
        let holderOpen = false;
        try {
            const holderPid = (await holder.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid;
            const migratorPid = (await migrator.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid;
            await holder.query('BEGIN');
            holderOpen = true;
            await holder.query("UPDATE public.solutiondeploy_schema SET version = 11 WHERE app_id = 'the-workbench'");
            const attempt = migrator.query(companyMigration).then(
                () => null,
                (error: unknown) => error
            );
            let blocked = false;
            try {
                for (let i = 0; i < 40 && !blocked; i++) {
                    const result = await pool.query<{ blocked: boolean }>(
                        'SELECT $1::integer = ANY(pg_blocking_pids($2::integer)) AS blocked',
                        [holderPid, migratorPid]
                    );
                    blocked = result.rows[0].blocked;
                    if (!blocked) await new Promise((resolve) => setTimeout(resolve, 25));
                }
            } finally {
                await holder.query('ROLLBACK');
                holderOpen = false;
            }
            const result = await attempt;
            expect(blocked).toBe(true);
            expect(result).toBeInstanceOf(Error);
            if (!(result instanceof Error)) throw new Error('The migration unexpectedly succeeded.');
            expect(result.message).toContain('The Workbench schema version 11 is required');
        } finally {
            if (holderOpen) await holder.query('ROLLBACK');
            await migrator.query('ROLLBACK');
            holder.release();
            migrator.release();
        }
    });

    it('preserves assignments and cleared defaults when older clients sync', async () => {
        const companies = new PostgresCompanyStore(pool);
        const defaults = (await companies.list()).defaults;
        const home = defaults.home;
        const work = defaults.work;
        if (!home || !work) throw new Error('Expected the migrated company defaults.');
        const taskId = randomUUID();
        const noteId = randomUUID();
        const task: Extract<TaskMutation, { kind: 'save' }> = {
            kind: 'save',
            mutationId: randomUUID(),
            id: taskId,
            taskDate: '2026-02-20',
            category: 'home',
            title: 'Offline task',
            body: '',
            updatedAt: '2026-02-20T12:00:00.000Z',
        };
        const note: JournalSave = {
            ...save(0, 'Offline note'),
            id: noteId,
            entryDate: '2026-02-20',
            category: 'work',
        };
        await store.applyTask(task);
        await store.applyJournal(note);
        await companies.assign({
            mutationId: randomUUID(),
            itemKind: 'task',
            itemId: taskId,
            expectedCompanyId: home,
            companyId: work,
        });
        await companies.assign({
            mutationId: randomUUID(),
            itemKind: 'journal',
            itemId: noteId,
            expectedCompanyId: work,
            companyId: null,
        });
        await store.applyTask({ ...task, mutationId: randomUUID(), title: 'Old client edit' });
        await store.applyJournal({ ...note, mutationId: randomUUID(), baseVersion: 1, body: 'Old client edit' });
        const assignments = (await companies.list()).assignments;
        expect(assignments).toEqual(
            expect.arrayContaining([
                { itemKind: 'task', itemId: taskId, companyId: work },
                { itemKind: 'journal', itemId: noteId, companyId: null },
            ])
        );
        await companies.apply({
            kind: 'default',
            mutationId: randomUUID(),
            category: 'home',
            expectedCompanyId: home,
            companyId: null,
        });
        try {
            const pendingId = randomUUID();
            await store.applyTask({ ...task, id: pendingId, mutationId: randomUUID() });
            expect((await companies.list()).assignments).toContainEqual({
                itemKind: 'task',
                itemId: pendingId,
                companyId: null,
            });
        } finally {
            await companies.apply({
                kind: 'default',
                mutationId: randomUUID(),
                category: 'home',
                expectedCompanyId: null,
                companyId: home,
            });
        }
    });

    it('sets existing ideas to High and keeps their other fields', async () => {
        expect(await store.list()).toMatchObject([
            {
                id: existingIdeaId,
                title: 'Existing idea',
                pinned: true,
                solution: 'ferry-tracker',
                status: 'done',
                priority: 'high',
                version: 4,
            },
        ]);
        await expect(
            pool.query(`UPDATE public.ideas SET priority = 'urgent' WHERE id = $1`, [existingIdeaId])
        ).rejects.toThrow(/check constraint/);
    });

    it('keeps the stored priority when an older client updates an idea', async () => {
        await store.apply({
            kind: 'update',
            mutationId: randomUUID(),
            id: existingIdeaId,
            baseVersion: 4,
            copyId: randomUUID(),
            fields: {
                title: 'Medium now',
                body: 'Body',
                tags: ['home'],
                pinned: true,
                archived: false,
                solution: 'ferry-tracker',
                status: 'done',
                priority: 'medium',
                updatedAt: '2026-01-03T00:00:00.000Z',
            },
        });
        const response = await store.apply({
            kind: 'update',
            mutationId: randomUUID(),
            id: existingIdeaId,
            baseVersion: 5,
            copyId: randomUUID(),
            fields: {
                title: 'Old client edit',
                body: 'Body',
                tags: ['home'],
                pinned: true,
                archived: false,
                solution: 'ferry-tracker',
                status: 'done',
                updatedAt: '2026-01-04T00:00:00.000Z',
            },
        });
        expect(response).toMatchObject({ outcome: 'updated', idea: { title: 'Old client edit', priority: 'medium' } });
    });

    it('adds, edits, merges, retries and deletes comments on a daily note', async () => {
        const noteId = randomUUID();
        const id = randomUUID();
        const comment = (baseVersion: number, body: string, updatedAt = '2026-03-04T10:00:00.000Z') => ({
            kind: 'save' as const,
            mutationId: randomUUID(),
            id,
            noteId,
            baseVersion,
            body,
            updatedAt,
            editedLabel: '03/04/2026 02:00',
        });
        const first = comment(0, 'Follow-up one');
        expect(await store.applyComment(first)).toMatchObject({
            outcome: 'created',
            comment: { noteId, body: 'Follow-up one', version: 1, createdAt: '2026-03-04T10:00:00.000Z' },
        });
        // A retried mutation returns its first receipt without writing again.
        expect(await store.applyComment(first)).toMatchObject({ outcome: 'created', resultVersion: 1 });
        expect(await store.applyComment(comment(1, 'Edited', '2026-03-04T11:00:00.000Z'))).toMatchObject({
            outcome: 'updated',
            comment: { body: 'Edited', version: 2, createdAt: '2026-03-04T10:00:00.000Z' },
        });
        expect(await store.applyComment(comment(1, 'Stale'))).toMatchObject({
            outcome: 'merged',
            comment: { body: 'Edited\n\n--- Edit from 03/04/2026 02:00 ---\nStale', version: 3 },
        });
        expect(
            await store.applyComment({ kind: 'delete', mutationId: randomUUID(), id, baseVersion: 1 })
        ).toMatchObject({ outcome: 'kept' });
        expect(
            await store.applyComment({ kind: 'delete', mutationId: randomUUID(), id, baseVersion: 3 })
        ).toMatchObject({ outcome: 'deleted', comment: { deleted: true, body: '' } });
        expect((await store.listComments()).filter((value) => value.noteId === noteId)).toMatchObject([
            { id, deleted: true, version: 4 },
        ]);
        await expect(
            pool.query("UPDATE public.journal_comments SET body = repeat('x', 20001) WHERE id = $1", [id])
        ).rejects.toThrow(/check constraint/);
    });

    it('is ready after all migrations', async () => {
        await expect(store.ready()).resolves.toBeUndefined();
    });

    it('archives dated notes and tasks, skips stale or undated ones, and restores on undating', async () => {
        const access = await pool.query<{ access: boolean }>(
            `SELECT bool_and(has_table_privilege('sd_the_workbench_runtime', 'public.' || name, privilege)) AS access
             FROM (VALUES ('item_archives', 'SELECT'), ('item_archives', 'INSERT'), ('item_archives', 'DELETE'),
                          ('item_archive_mutations', 'SELECT'), ('item_archive_mutations', 'INSERT')) AS p(name, privilege)`
        );
        expect(access.rows[0].access).toBe(true);
        const noteId = randomUUID();
        const datedId = randomUUID();
        const undatedId = randomUUID();
        await store.applyJournal({ ...save(0, 'Archive me'), id: noteId, entryDate: '2026-04-04', category: 'home' });
        const task = (id: string, taskDate: string | null): Extract<TaskMutation, { kind: 'save' }> => ({
            kind: 'save',
            mutationId: randomUUID(),
            id,
            taskDate,
            category: 'home',
            title: 'Archive task',
            body: '',
            updatedAt: '2026-04-04T10:00:00.000Z',
        });
        await store.applyTask(task(datedId, '2026-04-04'));
        await store.applyTask(task(undatedId, null));
        const mutationId = randomUUID();
        const archive = {
            mutationId,
            archived: true,
            items: [
                { itemKind: 'journal' as const, itemId: noteId, expectedVersion: 1 },
                { itemKind: 'task' as const, itemId: datedId, expectedVersion: 1 },
                { itemKind: 'task' as const, itemId: undatedId, expectedVersion: 1 },
                { itemKind: 'task' as const, itemId: randomUUID(), expectedVersion: 1 },
            ],
        };
        const first = await store.archive.apply(archive);
        expect(first.results.map((item) => item.outcome)).toEqual(['archived', 'archived', 'skipped', 'skipped']);
        expect(await store.archive.apply(archive)).toEqual({ ...first, state: await store.archive.list() });
        await expect(store.archive.apply({ ...archive, archived: false })).rejects.toThrow(/different change/);
        expect(first.state.items.map((item) => item.itemId).sort()).toEqual([noteId, datedId].sort());
        await store.applyTask({ ...task(datedId, null), previousTaskDate: '2026-04-04' });
        expect((await store.archive.list()).items.map((item) => item.itemId)).toEqual([noteId]);
        const restored = await store.archive.apply({
            mutationId: randomUUID(),
            archived: false,
            items: [{ itemKind: 'journal', itemId: noteId, expectedVersion: 99 }],
        });
        expect(restored.results[0].outcome).toBe('restored');
        expect(restored.state.items).toEqual([]);
        const noteItem = { itemKind: 'journal' as const, itemId: noteId, expectedVersion: 1 };
        await store.archive.apply({ mutationId: randomUUID(), archived: true, items: [noteItem] });
        await store.applyJournal({
            kind: 'delete',
            mutationId: randomUUID(),
            id: noteId,
            entryDate: '2026-04-04',
            baseVersion: 1,
        });
        await store.applyJournal({ ...save(0, 'Revived'), id: noteId, entryDate: '2026-04-04', category: 'home' });
        expect((await store.archive.list()).items).toEqual([]);
        await pool.query('DELETE FROM public.tasks WHERE id = ANY($1::uuid[])', [[datedId, undatedId]]);
    });

    it('gives each existing daily row its own id and an empty title, and attaches every receipt', async () => {
        const [retained] = (await store.listJournal()).filter((entry) => entry.entryDate === '2026-01-01');
        expect(retained).toMatchObject({ title: '', body: 'Retained work', category: 'work', version: 2 });
        expect(retained.id).toMatch(/^[0-9a-f-]{36}$/);
        const receipts = await pool.query<{ mutation_id: string; note_id: string | null }>(
            'SELECT mutation_id, note_id FROM public.journal_mutations'
        );
        expect(receipts.rows.find((row) => row.mutation_id === legacyReceiptId)?.note_id).toBe(retained.id);
        expect(receipts.rows.every((row) => row.note_id)).toBe(true);
        await expect(
            pool.query(`UPDATE public.journal_entries SET title = repeat('x', 141) WHERE id = $1`, [retained.id])
        ).rejects.toThrow(/check constraint/);
    });

    it('stores several titled notes in one day and section, each saved and deleted by id', async () => {
        const entryDate = '2026-03-03';
        const ids = [randomUUID(), randomUUID()];
        const note = (id: string, title: string, body: string): JournalSave => ({
            ...save(0, body),
            id,
            entryDate,
            title,
            category: 'home',
        });
        await store.applyJournal(note(ids[0], 'Standup', 'First note'));
        await store.applyJournal({
            ...note(ids[1], 'Interview', 'Second note'),
            updatedAt: new Date(Date.parse(note(ids[0], '', '').updatedAt) + 60_000).toISOString(),
        });
        expect((await store.listJournal()).filter((entry) => entry.entryDate === entryDate)).toMatchObject([
            { id: ids[0], title: 'Standup', body: 'First note' },
            { id: ids[1], title: 'Interview', body: 'Second note' },
        ]);
        expect(await store.applyJournal({ ...note(ids[1], 'Interview prep', 'Edited'), baseVersion: 1 })).toMatchObject(
            { outcome: 'updated', id: ids[1], entry: { title: 'Interview prep', body: 'Edited' } }
        );
        // An older client cannot tell which of the two notes it meant.
        await expect(store.applyJournal({ ...save(0, 'Old client'), entryDate, category: 'home' })).rejects.toThrow(
            /more than one note/
        );
        expect(
            await store.applyJournal({
                kind: 'delete',
                mutationId: randomUUID(),
                id: ids[0],
                entryDate,
                baseVersion: 1,
            })
        ).toMatchObject({ outcome: 'deleted', id: ids[0], entry: { deleted: true, title: '' } });
        expect(
            (await store.listJournal()).filter((entry) => entry.entryDate === entryDate && !entry.deleted)
        ).toMatchObject([{ id: ids[1], body: 'Edited' }]);
    });

    it('keeps legacy retry receipts attached to the retained row after adding a new section', async () => {
        const oldSave = {
            ...save(0, 'Original home'),
            entryDate: '2026-01-01',
            category: 'home' as const,
            mutationId: legacyReceiptId,
        };
        expect(await store.applyJournal(oldSave)).toMatchObject({
            outcome: 'created',
            resultVersion: 1,
            category: 'work',
            entry: { category: 'work', body: 'Retained work', version: 2 },
        });
        await store.applyJournal({ ...oldSave, mutationId: randomUUID(), body: 'Separate home' });
        expect((await store.applyJournal(oldSave)).entry).toMatchObject({
            category: 'work',
            body: 'Retained work',
            version: 2,
        });
    });

    it('persists Home/Work for daily notes and preserves categories on old-client saves', async () => {
        const daily = { ...save(0, 'Category daily'), entryDate: '2026-01-05', category: 'work' as const };
        expect((await store.applyJournal(daily)).entry?.category).toBe('work');
        expect((await store.listJournal()).find((entry) => entry.entryDate === daily.entryDate)?.category).toBe('work');
        const oldDaily = { ...save(1, 'Old client daily'), entryDate: daily.entryDate };
        expect((await store.applyJournal(oldDaily)).entry?.category).toBe('work');
        const other = await store.applyJournal({
            ...oldDaily,
            mutationId: randomUUID(),
            baseVersion: 0,
            category: null,
        });
        expect(other.entry).toMatchObject({ category: null, version: 1 });
        expect((await store.listJournal()).filter((entry) => entry.entryDate === daily.entryDate)).toHaveLength(2);
        const deleted = await store.applyJournal({
            kind: 'delete',
            mutationId: randomUUID(),
            entryDate: daily.entryDate,
            category: null,
            baseVersion: 1,
        });
        expect(deleted.entry).toMatchObject({ deleted: true });
        expect(
            (await store.listJournal()).find(
                (entry) => entry.entryDate === daily.entryDate && entry.category === 'work'
            )
        ).toMatchObject({ body: 'Old client daily', deleted: false, version: 2 });
    });

    it('serializes concurrent first saves for one day into one entry', async () => {
        const results = await Promise.all(
            ['Phone', 'Laptop', 'Tablet'].map((body) => store.applyJournal(save(0, body)))
        );
        expect(results.filter((result) => result.outcome === 'created')).toHaveLength(1);
        const [entry] = await store.listJournal();
        expect(entry.entryDate).toBe('2026-10-29');
        for (const body of ['Phone', 'Laptop', 'Tablet']) expect(entry.body).toContain(body);
    });

    it('keeps a retried receipt and tombstones on delete', async () => {
        const [current] = await store.listJournal();
        const replace = save(current.version, 'Replaced');
        const first = await store.applyJournal(replace);
        expect(await store.applyJournal(replace)).toMatchObject({
            outcome: 'updated',
            resultVersion: first.resultVersion,
        });
        const deleted = await store.applyJournal({
            kind: 'delete',
            mutationId: randomUUID(),
            entryDate: '2026-10-29',
            baseVersion: first.resultVersion,
        });
        expect(deleted).toMatchObject({ outcome: 'deleted', entry: { deleted: true, body: '' } });
        expect(await store.applyJournal(save(0, 'Restored'))).toMatchObject({
            outcome: 'created',
            resultVersion: deleted.resultVersion + 1,
        });
    });

    it('merges stale global saves, ignores old pin flags and keeps receipts', async () => {
        const id = randomUUID();
        const first = globalSave(id, 0, 'Phone');
        expect(await store.applyGlobalNote(first)).toMatchObject({
            outcome: 'created',
            note: { id, body: 'Phone', version: 1 },
        });
        const stale = globalSave(id, 0, 'Laptop', true);
        const merged = await store.applyGlobalNote(stale);
        expect(merged).toMatchObject({
            outcome: 'merged',
            note: { body: 'Phone\n\n--- Edit from 10/29/2026 13:05 ---\nLaptop', version: 2 },
        });
        expect(merged.note).not.toHaveProperty('pinned');
        expect(await store.applyGlobalNote(stale)).toMatchObject({ resultVersion: 2 });
        const deleted = await store.applyGlobalNote({
            kind: 'delete',
            mutationId: randomUUID(),
            id,
            baseVersion: 2,
        });
        expect(deleted).toMatchObject({ outcome: 'deleted', note: { deleted: true, body: '' } });
    });

    it('serializes task ordering, transfers categories, preserves completion and permanent tombstone receipts', async () => {
        const taskDate = '2026-11-02';
        const taskSave = (id: string, category: 'home' | 'work' = 'home'): TaskMutation => ({
            kind: 'save',
            mutationId: randomUUID(),
            id,
            taskDate,
            category,
            title: 'Postgres task',
            body: '',
            updatedAt: '2026-11-02T17:00:00.000Z',
        });
        const ids = [randomUUID(), randomUUID(), randomUUID()];
        const first = taskSave(ids[0]);
        await Promise.all([store.applyTask(first), store.applyTask(first), store.applyTask(taskSave(ids[1]))]);
        let tasks = (await store.listTasks()).filter((task) => task.taskDate === taskDate);
        expect(tasks).toHaveLength(2);
        expect(tasks.map((task) => task.position)).toEqual([0, 1]);
        await store.applyTask({
            kind: 'complete',
            mutationId: randomUUID(),
            id: ids[0],
            taskDate,
            completed: true,
            updatedAt: '2026-11-02T17:01:00.000Z',
        });
        await store.applyTask(taskSave(ids[0], 'work'));
        expect((await store.listTasks()).find((task) => task.id === ids[0])).toMatchObject({
            completed: true,
            category: 'work',
            position: 0,
        });
        const order: TaskMutation = {
            kind: 'reorder',
            mutationId: randomUUID(),
            taskDate,
            category: 'home',
            orderedIds: [ids[1]],
        };
        await store.applyTask(taskSave(ids[2]));
        expect((await store.applyTask(order)).outcome).toBe('reordered');
        expect(
            (await store.applyTask({ ...order, mutationId: randomUUID(), orderedIds: [ids[0], ids[1]] })).outcome
        ).toBe('kept');
        const deleted: TaskMutation = { kind: 'delete', mutationId: randomUUID(), id: ids[1], taskDate };
        expect((await store.applyTask(deleted)).outcome).toBe('deleted');
        expect((await store.applyTask(taskSave(ids[1]))).outcome).toBe('kept');
        expect((await store.applyTask(deleted)).outcome).toBe('deleted');
        expect(await store.applyTask({ ...first, taskDate: '2026-11-03' })).toMatchObject({
            outcome: 'created',
            taskDate,
            tasks: expect.any(Array),
        });
        tasks = (await store.applyTask(order)).tasks;
        expect(tasks).toHaveLength(3);
        expect(tasks.find((task) => task.id === ids[1])).toMatchObject({ deleted: true });
        expect(tasks.filter((task) => task.category === 'home' && !task.deleted).map((task) => task.id)).toEqual([
            ids[2],
        ]);
    });

    it('moves a task from a date to no date and back, and reorders undated tasks', async () => {
        const now = '2026-11-02T17:00:00.000Z';
        const id = randomUUID();
        const save: Extract<TaskMutation, { kind: 'save' }> = {
            kind: 'save',
            mutationId: randomUUID(),
            id,
            taskDate: '2026-12-01',
            category: 'work',
            title: 'Moving task',
            body: '',
            updatedAt: now,
        };
        await store.applyTask(save);
        const cleared = await store.applyTask({
            ...save,
            mutationId: randomUUID(),
            previousTaskDate: save.taskDate,
            taskDate: null,
        });
        expect(cleared).toMatchObject({
            outcome: 'updated',
            tasks: [{ id, taskDate: null }],
            previous: { taskDate: save.taskDate, tasks: [] },
        });
        const otherId = randomUUID();
        await store.applyTask({ ...save, id: otherId, mutationId: randomUUID(), taskDate: null });
        const reordered = await store.applyTask({
            kind: 'reorder',
            mutationId: randomUUID(),
            taskDate: null,
            category: 'work',
            orderedIds: [otherId, id],
        });
        expect(reordered.tasks.filter((task) => task.category === 'work').map((task) => task.id)).toEqual([
            otherId,
            id,
        ]);
        const dated = await store.applyTask({
            ...save,
            mutationId: randomUUID(),
            previousTaskDate: null,
            taskDate: '2026-12-02',
        });
        expect(dated).toMatchObject({
            outcome: 'updated',
            tasks: [{ id, taskDate: '2026-12-02' }],
            previous: { taskDate: null, tasks: [{ id: otherId }] },
        });
    });

    it('moves an undated task and splits edited steps atomically with idempotent retries', async () => {
        const sourceId = randomUUID();
        const now = '2026-11-02T17:00:00.000Z';
        await store.applyTask({
            kind: 'save',
            mutationId: randomUUID(),
            id: sourceId,
            taskDate: null,
            category: 'home',
            title: 'Source',
            body: '- [ ] First\n- [x] Second',
            updatedAt: now,
        });
        const companies = new PostgresCompanyStore(pool);
        const defaults = (await companies.list()).defaults;
        if (!defaults.home || !defaults.work) throw new Error('Expected the migrated company defaults.');
        await companies.assign({
            mutationId: randomUUID(),
            itemKind: 'task',
            itemId: sourceId,
            expectedCompanyId: defaults.home,
            companyId: defaults.work,
        });
        const ordered = await store.listTasks();
        expect(ordered.findIndex((task) => task.id === existingTaskId)).toBeLessThan(
            ordered.findIndex((task) => task.id === sourceId)
        );
        const split: Extract<TaskMutation, { kind: 'split' }> = {
            kind: 'split',
            mutationId: randomUUID(),
            id: randomUUID(),
            taskDate: '2026-11-04',
            category: 'home',
            title: 'New',
            body: '- [x] Second',
            sourceId,
            sourceTaskDate: null,
            sourceNewTaskDate: '2026-11-03',
            sourceOriginalTitle: 'Source',
            sourceTitle: 'Edited source',
            sourceBody: '- [ ] First\n- [x] Second',
            sourceEditedBody: '- [ ] Edited first\n- [x] Second',
            remainingBody: '- [ ] Edited first',
            updatedAt: now,
        };
        expect(await store.applyTask(split)).toMatchObject({
            outcome: 'created',
            source: { id: sourceId, taskDate: '2026-11-03', title: 'Edited source', body: '- [ ] Edited first' },
        });
        expect((await store.applyTask(split)).outcome).toBe('created');
        expect((await store.listTasks()).filter((task) => task.id === split.id)).toHaveLength(1);
        expect((await companies.list()).assignments).toEqual(
            expect.arrayContaining([
                { itemKind: 'task', itemId: sourceId, companyId: defaults.work },
                { itemKind: 'task', itemId: split.id, companyId: defaults.work },
            ])
        );
        const conflicting = { ...split, mutationId: randomUUID(), id: randomUUID() };
        expect((await store.applyTask(conflicting)).outcome).toBe('kept');
        expect((await store.listTasks()).some((task) => task.id === conflicting.id)).toBe(false);
    });

    it('migrates to schema 13 and passes the readiness probe', async () => {
        const version = await pool.query(
            "SELECT version FROM public.solutiondeploy_schema WHERE app_id = 'the-workbench'"
        );
        expect(version.rows[0].version).toBe(13);
        expect((await store.listTasks()).find((task) => task.id === existingTaskId)).toMatchObject({
            taskDate: '2026-01-02',
            title: 'Existing task',
            body: 'Retained',
        });
        const receipt = await pool.query(
            'SELECT has_previous, previous_task_date FROM public.task_mutations WHERE mutation_id = $1',
            [existingTaskReceiptId]
        );
        expect(receipt.rows[0]).toMatchObject({ has_previous: false, previous_task_date: null });
        await expect(store.ready()).resolves.toBeUndefined();
    });

    it('persists same-day note order, rejects stale ids and does not replay a retry', async () => {
        const entryDate = '2026-11-25';
        const ids = [randomUUID(), randomUUID()];
        for (const id of ids) {
            await store.applyJournal({ ...save(0, 'Note'), id, entryDate, title: 'Note', category: 'home' });
        }
        const first = {
            mutationId: randomUUID(),
            entryDate,
            category: 'home' as const,
            orderedIds: [...ids].reverse(),
        };
        expect(await store.applyJournalOrder(first)).toMatchObject({
            outcome: 'reordered',
            order: { orderedIds: [...ids].reverse() },
        });
        const second = { ...first, mutationId: randomUUID(), orderedIds: ids };
        await store.applyJournalOrder(second);
        expect(await store.applyJournalOrder(first)).toMatchObject({ order: { orderedIds: ids } });
        expect(
            await store.applyJournalOrder({ ...second, mutationId: randomUUID(), orderedIds: [randomUUID()] })
        ).toMatchObject({ outcome: 'kept', order: { orderedIds: ids } });
        expect(await store.listJournalOrders()).toContainEqual({ entryDate, category: 'home', orderedIds: ids });
        const concurrent = { ...first, mutationId: randomUUID() };
        expect(await Promise.all([store.applyJournalOrder(concurrent), store.applyJournalOrder(concurrent)])).toEqual([
            { outcome: 'reordered', order: { entryDate, category: 'home', orderedIds: [...ids].reverse() } },
            { outcome: 'reordered', order: { entryDate, category: 'home', orderedIds: [...ids].reverse() } },
        ]);
        const receipts = await pool.query(
            'SELECT mutation_id FROM public.journal_order_mutations WHERE mutation_id = $1',
            [concurrent.mutationId]
        );
        expect(receipts.rowCount).toBe(1);
    });

    it('claims an issue once, checks version and solution, and guards every change by claim and state', async () => {
        const id = randomUUID();
        await store.apply({
            kind: 'create',
            mutationId: randomUUID(),
            id,
            createdAt: '2026-10-29T18:00:00.000Z',
            fields: {
                title: 'Linked entry',
                body: 'Body',
                tags: [],
                pinned: false,
                archived: false,
                solution: 'ferry-tracker',
                status: 'open',
                priority: 'high',
                updatedAt: '2026-10-29T18:00:00.000Z',
            },
        });
        const claim = (claimId: string, baseVersion = 1, solution = 'ferry-tracker') =>
            store.claimIssue({ ideaId: id, baseVersion, solution, claimId, repository: 'purduepete/ferry-tracker' });
        const [one, two] = [randomUUID(), randomUUID()];
        expect(await claim(one, 2)).toBeNull();
        expect(await claim(one, 1, 'other-app')).toBeNull();
        const results = await Promise.all([claim(one), claim(two)]);
        expect(results.filter(Boolean)).toEqual([{ title: 'Linked entry', body: 'Body' }]);
        const held = (await store.getIssueLink(id))!;
        expect(held).toMatchObject({
            state: 'creating',
            repository: 'purduepete/ferry-tracker',
            snapshotTitle: 'Linked entry',
        });
        expect(await store.markIssueUncertain(id, held.claimId === one ? two : one)).toBe(false);
        expect(await store.deleteIssueClaim(id, held.claimId, 'uncertain')).toBe(false);
        expect(await store.linkIssue(id, held.claimId, 'uncertain', 3, 'https://github.com/x/y/issues/3')).toBe(false);
        expect(await store.markIssueUncertain(id, held.claimId)).toBe(true);
        expect((await store.list()).find((idea) => idea.id === id)?.githubIssue).toEqual({
            state: 'uncertain',
            repository: 'purduepete/ferry-tracker',
            claimId: held.claimId,
        });
        expect(await store.linkIssue(id, held.claimId, 'uncertain', 3, 'https://github.com/x/y/issues/3')).toBe(true);
        expect(await store.markIssueUncertain(id, held.claimId)).toBe(false);
        expect(await store.deleteIssueClaim(id, held.claimId, 'uncertain')).toBe(false);
        // Editing and deleting the entry leave the link and never change its version.
        const edited = await store.apply({
            kind: 'update',
            mutationId: randomUUID(),
            id,
            baseVersion: 1,
            copyId: randomUUID(),
            fields: {
                title: 'Edited',
                body: '',
                tags: [],
                pinned: false,
                archived: false,
                solution: null,
                status: 'n/a',
                priority: 'high',
                updatedAt: '2026-10-30T18:00:00.000Z',
            },
        });
        expect(edited.idea).toMatchObject({ version: 2, githubIssue: { state: 'linked', number: 3 } });
        await store.apply({ kind: 'delete', mutationId: randomUUID(), id });
        expect(await store.getIssueLink(id)).toMatchObject({ state: 'linked', number: 3 });
        await expect(
            pool.query('UPDATE public.idea_github_issues SET issue_number = NULL WHERE idea_id = $1', [id])
        ).rejects.toThrow(/check constraint/);
    });
});
