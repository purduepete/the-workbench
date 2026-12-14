import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { archiveKey } from '../shared/archive.js';
import type {
    ArchiveItemKind,
    ArchiveItemResult,
    ArchiveMutation,
    ArchiveResult,
    ArchiveState,
} from '../shared/archive.js';

export interface ArchiveStore {
    list(): Promise<ArchiveState>;
    /** Applies once per mutationId. Ineligible items are skipped, never rejected, so one stale item can't block a batch. */
    apply(mutation: ArchiveMutation): Promise<ArchiveResult>;
}

export interface ArchiveCandidate {
    version: number;
    deleted: boolean;
    /** Tasks need a date to stay archived; daily notes always have one. */
    dated: boolean;
}

export class ArchiveMutationConflict extends Error {
    constructor() {
        super('This archive change id was already used for a different change.');
    }
}

const requestHash = ({ archived, items }: ArchiveMutation) =>
    createHash('sha256')
        .update(JSON.stringify([archived, items.map((item) => [item.itemKind, item.itemId, item.expectedVersion])]))
        .digest('hex');

const eligible = (item: ArchiveCandidate | undefined, expectedVersion: number) =>
    !!item && !item.deleted && item.dated && item.version === expectedVersion;

export class MemoryArchiveStore implements ArchiveStore {
    private readonly archived = new Map<string, string>();
    private readonly receipts = new Map<string, { hash: string; results: ArchiveItemResult[] }>();

    constructor(private readonly lookup: (kind: ArchiveItemKind, id: string) => ArchiveCandidate | undefined) {}

    /** Called after a task write so a task that lost its date or was deleted returns to the main views. */
    release(kind: ArchiveItemKind, id: string): void {
        const item = this.lookup(kind, id);
        if (!item || item.deleted || !item.dated) this.archived.delete(archiveKey(kind, id));
    }

    async list(): Promise<ArchiveState> {
        return {
            items: [...this.archived]
                .filter(([key]) => {
                    const [kind, id] = key.split(':') as [ArchiveItemKind, string];
                    const item = this.lookup(kind, id);
                    return !!item && !item.deleted && item.dated;
                })
                .map(([key, archivedAt]) => {
                    const [itemKind, itemId] = key.split(':') as [ArchiveItemKind, string];
                    return { itemKind, itemId, archivedAt };
                }),
        };
    }

    async apply(mutation: ArchiveMutation): Promise<ArchiveResult> {
        const hash = requestHash(mutation);
        const prior = this.receipts.get(mutation.mutationId);
        if (prior && prior.hash !== hash) throw new ArchiveMutationConflict();
        let results = prior?.results;
        if (!results) {
            const now = new Date().toISOString();
            results = mutation.items.map(({ itemKind, itemId, expectedVersion }) => {
                const key = archiveKey(itemKind, itemId);
                if (!mutation.archived)
                    return { itemKind, itemId, outcome: this.archived.delete(key) ? 'restored' : 'kept' };
                if (!eligible(this.lookup(itemKind, itemId), expectedVersion))
                    return { itemKind, itemId, outcome: 'skipped' };
                if (this.archived.has(key)) return { itemKind, itemId, outcome: 'kept' };
                this.archived.set(key, now);
                return { itemKind, itemId, outcome: 'archived' };
            });
            this.receipts.set(mutation.mutationId, { hash, results });
        }
        return { results, state: await this.list() };
    }
}

type CandidateRow = { itemKind: ArchiveItemKind; itemId: string } & ArchiveCandidate;

const listSql = `SELECT a.item_kind AS "itemKind", a.item_id AS "itemId", a.archived_at AS "archivedAt"
    FROM public.item_archives AS a
    LEFT JOIN public.tasks AS t ON a.item_kind = 'task' AND t.id = a.item_id
    LEFT JOIN public.journal_entries AS j ON a.item_kind = 'journal' AND j.id = a.item_id
    WHERE (a.item_kind = 'task' AND t.id IS NOT NULL AND NOT t.deleted AND t.task_date IS NOT NULL)
       OR (a.item_kind = 'journal' AND j.id IS NOT NULL AND NOT j.deleted)
    ORDER BY a.archived_at, a.item_kind, a.item_id`;

async function listWith(db: Pool | PoolClient): Promise<ArchiveState> {
    const result = await db.query<{ itemKind: ArchiveItemKind; itemId: string; archivedAt: Date }>(listSql);
    return { items: result.rows.map((row) => ({ ...row, archivedAt: row.archivedAt.toISOString() })) };
}

export class PostgresArchiveStore implements ArchiveStore {
    constructor(private readonly pool: Pool) {}

    list(): Promise<ArchiveState> {
        return listWith(this.pool);
    }

    async apply(mutation: ArchiveMutation): Promise<ArchiveResult> {
        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');
            // Task writes take this lock first, so archive changes serialize with date moves and splits.
            await client.query("SELECT pg_advisory_xact_lock(hashtext('the-workbench:companies'))");
            const hash = requestHash(mutation);
            const prior = await client.query<{ results: ArchiveItemResult[]; requestHash: string }>(
                'SELECT results, request_hash AS "requestHash" FROM public.item_archive_mutations WHERE mutation_id = $1',
                [mutation.mutationId]
            );
            if (prior.rows[0] && prior.rows[0].requestHash !== hash) throw new ArchiveMutationConflict();
            const results = prior.rows[0]?.results ?? (await this.write(client, mutation, hash));
            const state = await listWith(client);
            await client.query('COMMIT');
            return { results, state };
        } catch (error) {
            await client.query('ROLLBACK').catch(() => undefined);
            throw error;
        } finally {
            client.release();
        }
    }

    private async write(client: PoolClient, mutation: ArchiveMutation, hash: string): Promise<ArchiveItemResult[]> {
        const ids = (kind: ArchiveItemKind) =>
            mutation.items.filter((item) => item.itemKind === kind).map((item) => item.itemId);
        let results: ArchiveItemResult[];
        if (mutation.archived) {
            const tasks = await client.query<CandidateRow>(
                `SELECT 'task' AS "itemKind", id AS "itemId", version, deleted, task_date IS NOT NULL AS dated
                 FROM public.tasks WHERE id = ANY($1::uuid[]) FOR SHARE`,
                [ids('task')]
            );
            const notes = await client.query<CandidateRow>(
                `SELECT 'journal' AS "itemKind", id AS "itemId", version, deleted, TRUE AS dated
                 FROM public.journal_entries WHERE id = ANY($1::uuid[]) FOR SHARE`,
                [ids('journal')]
            );
            const current = new Map(
                [...tasks.rows, ...notes.rows].map((row) => [archiveKey(row.itemKind, row.itemId), row])
            );
            const existing = await client.query<{ key: string }>(
                `SELECT item_kind || ':' || item_id AS key FROM public.item_archives
                 WHERE (item_kind = 'task' AND item_id = ANY($1::uuid[]))
                    OR (item_kind = 'journal' AND item_id = ANY($2::uuid[]))`,
                [ids('task'), ids('journal')]
            );
            const archived = new Set(existing.rows.map((row) => row.key));
            results = mutation.items.map(({ itemKind, itemId, expectedVersion }) => {
                const key = archiveKey(itemKind, itemId);
                if (!eligible(current.get(key), expectedVersion)) return { itemKind, itemId, outcome: 'skipped' };
                return { itemKind, itemId, outcome: archived.has(key) ? 'kept' : 'archived' };
            });
            const added = results.filter((item) => item.outcome === 'archived');
            if (added.length)
                await client.query(
                    `INSERT INTO public.item_archives (item_kind, item_id)
                     SELECT "itemKind", "itemId" FROM jsonb_to_recordset($1::jsonb) AS r("itemKind" text, "itemId" uuid)
                     ON CONFLICT DO NOTHING`,
                    [JSON.stringify(added)]
                );
        } else {
            const removed = await client.query<{ key: string }>(
                `DELETE FROM public.item_archives
                 WHERE (item_kind = 'task' AND item_id = ANY($1::uuid[]))
                    OR (item_kind = 'journal' AND item_id = ANY($2::uuid[]))
                 RETURNING item_kind || ':' || item_id AS key`,
                [ids('task'), ids('journal')]
            );
            const restored = new Set(removed.rows.map((row) => row.key));
            results = mutation.items.map(({ itemKind, itemId }) => ({
                itemKind,
                itemId,
                outcome: restored.has(archiveKey(itemKind, itemId)) ? 'restored' : 'kept',
            }));
        }
        await client.query(
            `INSERT INTO public.item_archive_mutations (mutation_id, archived, request_hash, results)
             VALUES ($1, $2, $3, $4::jsonb)`,
            [mutation.mutationId, mutation.archived, hash, JSON.stringify(results)]
        );
        return results;
    }
}
