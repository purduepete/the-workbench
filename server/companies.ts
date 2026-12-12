import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type {
    Company,
    CompanyAction,
    CompanyAssignmentMutation,
    CompanyCategory,
    CompanyMutationResult,
    CompanyState,
} from '../shared/companies.js';

export class CompanyConflict extends Error {}

export interface CompanyStore {
    list(): Promise<CompanyState>;
    apply(action: CompanyAction): Promise<CompanyMutationResult>;
    assign(change: CompanyAssignmentMutation): Promise<CompanyMutationResult>;
}

const updated: CompanyMutationResult = { outcome: 'updated' };
const kept: CompanyMutationResult = { outcome: 'kept' };
const assignmentKey = (kind: 'task' | 'journal', id: string) => `${kind}:${id}`;

export class MemoryCompanyStore implements CompanyStore {
    private readonly companies = new Map<string, Company>();
    private readonly defaults: Record<CompanyCategory, string | null>;
    private readonly assignments = new Map<string, string | null>();
    private readonly receipts = new Map<string, CompanyMutationResult>();
    private readonly assignmentReceipts = new Map<string, CompanyMutationResult>();

    constructor(private readonly isAvailable: (kind: 'task' | 'journal', id: string) => boolean) {
        const home = randomUUID();
        const work = randomUUID();
        this.companies.set(home, { id: home, name: 'Headlong Labs', archived: false });
        this.companies.set(work, { id: work, name: 'Microsoft', archived: false });
        this.defaults = { home, work };
    }

    created(kind: 'task' | 'journal', id: string, category: CompanyCategory, sourceId?: string): void {
        const key = assignmentKey(kind, id);
        if (this.assignments.has(key)) return;
        const source = sourceId === undefined ? undefined : assignmentKey(kind, sourceId);
        this.assignments.set(
            key,
            source && this.assignments.has(source) ? this.assignments.get(source)! : this.defaults[category]
        );
    }

    async list(): Promise<CompanyState> {
        return {
            companies: [...this.companies.values()].map((company) => ({ ...company })),
            defaults: { ...this.defaults },
            assignments: [...this.assignments].map(([key, companyId]) => {
                const separator = key.indexOf(':');
                const itemKind = key.slice(0, separator) === 'task' ? 'task' : 'journal';
                return { itemKind, itemId: key.slice(separator + 1), companyId };
            }),
        };
    }

    async apply(action: CompanyAction): Promise<CompanyMutationResult> {
        const prior = this.receipts.get(action.mutationId);
        if (prior) return prior;
        const company = action.kind === 'default' ? undefined : this.companies.get(action.id);
        let result = updated;
        if (action.kind === 'create') {
            if (
                company ||
                [...this.companies.values()].some((item) => item.name.toLowerCase() === action.name.toLowerCase())
            )
                throw new CompanyConflict('A company with that name or identity already exists.');
            this.companies.set(action.id, { id: action.id, name: action.name, archived: false });
        } else if (action.kind === 'default') {
            if (this.defaults[action.category] !== action.expectedCompanyId)
                throw new CompanyConflict('The default company changed elsewhere. Refresh and try again.');
            const target = action.companyId ? this.companies.get(action.companyId) : undefined;
            if (action.companyId && (!target || target.archived))
                throw new CompanyConflict('Choose an active company.');
            if (this.defaults[action.category] === action.companyId) result = kept;
            this.defaults[action.category] = action.companyId;
        } else {
            if (!company) throw new CompanyConflict('The company no longer exists.');
            if (action.kind === 'rename') {
                if (company.name !== action.expectedName)
                    throw new CompanyConflict('The company name changed elsewhere. Refresh and try again.');
                if (
                    [...this.companies.values()].some(
                        (item) => item.id !== company.id && item.name.toLowerCase() === action.name.toLowerCase()
                    )
                )
                    throw new CompanyConflict('A company with that name already exists.');
                if (company.name === action.name) result = kept;
                company.name = action.name;
            } else if (action.kind === 'archive') {
                if (action.archived && Object.values(this.defaults).includes(company.id))
                    throw new CompanyConflict('Change or clear this company’s defaults before archiving it.');
                if (company.archived === action.archived) result = kept;
                company.archived = action.archived;
            } else {
                if (Object.values(this.defaults).includes(company.id))
                    throw new CompanyConflict('Change or clear this company’s defaults before deleting it.');
                if ([...this.assignments.values()].includes(company.id))
                    throw new CompanyConflict('This company is used by a task or note. Archive it instead.');
                this.companies.delete(company.id);
            }
        }
        this.receipts.set(action.mutationId, result);
        return result;
    }

    async assign(change: CompanyAssignmentMutation): Promise<CompanyMutationResult> {
        const prior = this.assignmentReceipts.get(change.mutationId);
        if (prior) return prior;
        const key = assignmentKey(change.itemKind, change.itemId);
        if (!this.assignments.has(key) || !this.isAvailable(change.itemKind, change.itemId))
            throw new CompanyConflict('The task or note is not available yet.');
        const current = this.assignments.get(key) ?? null;
        if (current !== change.expectedCompanyId)
            throw new CompanyConflict('The company changed elsewhere. Review the assignment and try again.');
        const company = change.companyId ? this.companies.get(change.companyId) : undefined;
        if (change.companyId !== current && change.companyId && (!company || company.archived))
            throw new CompanyConflict('The selected company is unavailable or archived.');
        const result = current === change.companyId ? kept : updated;
        this.assignments.set(key, change.companyId);
        this.assignmentReceipts.set(change.mutationId, result);
        return result;
    }
}

export class PostgresCompanyStore implements CompanyStore {
    constructor(private readonly pool: Pool) {}

    async list(): Promise<CompanyState> {
        const client = await this.pool.connect();
        try {
            await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
            const companies = await client.query<Company>(
                'SELECT id, name, archived FROM public.companies ORDER BY name'
            );
            const defaults = await client.query<{ category: CompanyCategory; companyId: string }>(
                'SELECT category, company_id AS "companyId" FROM public.company_defaults'
            );
            const assignments = await client.query<CompanyState['assignments'][number]>(
                `SELECT 'task' AS "itemKind", id AS "itemId", company_id AS "companyId" FROM public.tasks
                 UNION ALL
                 SELECT 'journal' AS "itemKind", id AS "itemId", company_id AS "companyId" FROM public.journal_entries`
            );
            await client.query('COMMIT');
            const result: CompanyState = {
                companies: companies.rows,
                defaults: { home: null, work: null },
                assignments: assignments.rows,
            };
            for (const row of defaults.rows) result.defaults[row.category] = row.companyId;
            return result;
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    private async transaction(
        table: 'company_mutations' | 'company_assignment_mutations',
        mutationId: string,
        write: (client: PoolClient) => Promise<CompanyMutationResult>
    ): Promise<CompanyMutationResult> {
        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');
            await client.query("SELECT pg_advisory_xact_lock(hashtext('the-workbench:companies'))");
            const prior = await client.query<CompanyMutationResult>(
                `SELECT outcome FROM public.${table} WHERE mutation_id = $1`,
                [mutationId]
            );
            const result = prior.rows[0] ?? (await write(client));
            await client.query('COMMIT');
            return result;
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    async apply(action: CompanyAction): Promise<CompanyMutationResult> {
        return this.transaction('company_mutations', action.mutationId, async (client) => {
            let result = updated;
            if (action.kind === 'create') {
                const existing = await client.query(
                    'SELECT id FROM public.companies WHERE id = $1 OR lower(trim(name)) = lower($2)',
                    [action.id, action.name]
                );
                if (existing.rowCount)
                    throw new CompanyConflict('A company with that name or identity already exists.');
                await client.query('INSERT INTO public.companies (id, name) VALUES ($1, $2)', [action.id, action.name]);
            } else if (action.kind === 'default') {
                const previous = await client.query<{ companyId: string }>(
                    'SELECT company_id AS "companyId" FROM public.company_defaults WHERE category = $1',
                    [action.category]
                );
                const current = previous.rows[0]?.companyId ?? null;
                if (current !== action.expectedCompanyId)
                    throw new CompanyConflict('The default company changed elsewhere. Refresh and try again.');
                if (action.companyId) {
                    const target = await client.query(
                        'SELECT id FROM public.companies WHERE id = $1 AND NOT archived',
                        [action.companyId]
                    );
                    if (!target.rowCount) throw new CompanyConflict('Choose an active company.');
                    await client.query(
                        `INSERT INTO public.company_defaults (category, company_id) VALUES ($1, $2)
                         ON CONFLICT (category) DO UPDATE SET company_id = EXCLUDED.company_id`,
                        [action.category, action.companyId]
                    );
                } else await client.query('DELETE FROM public.company_defaults WHERE category = $1', [action.category]);
                if (current === action.companyId) result = kept;
            } else {
                const existing = await client.query<Company>(
                    'SELECT id, name, archived FROM public.companies WHERE id = $1',
                    [action.id]
                );
                const company = existing.rows[0];
                if (!company) throw new CompanyConflict('The company no longer exists.');
                if (action.kind === 'rename') {
                    if (company.name !== action.expectedName)
                        throw new CompanyConflict('The company name changed elsewhere. Refresh and try again.');
                    const duplicate = await client.query(
                        'SELECT id FROM public.companies WHERE id <> $1 AND lower(trim(name)) = lower($2)',
                        [action.id, action.name]
                    );
                    if (duplicate.rowCount) throw new CompanyConflict('A company with that name already exists.');
                    if (company.name === action.name) result = kept;
                    await client.query('UPDATE public.companies SET name = $2 WHERE id = $1', [action.id, action.name]);
                } else if (action.kind === 'archive') {
                    if (action.archived) {
                        const defaults = await client.query(
                            'SELECT category FROM public.company_defaults WHERE company_id = $1',
                            [action.id]
                        );
                        if (defaults.rowCount)
                            throw new CompanyConflict('Change or clear this company’s defaults before archiving it.');
                    }
                    if (company.archived === action.archived) result = kept;
                    await client.query('UPDATE public.companies SET archived = $2 WHERE id = $1', [
                        action.id,
                        action.archived,
                    ]);
                } else {
                    const used = await client.query(
                        `SELECT id FROM public.tasks WHERE company_id = $1
                         UNION ALL SELECT id FROM public.journal_entries WHERE company_id = $1
                         UNION ALL SELECT company_id FROM public.company_defaults WHERE company_id = $1 LIMIT 1`,
                        [action.id]
                    );
                    if (used.rowCount)
                        throw new CompanyConflict(
                            'This company is in use or is a default. Archive it after changing its defaults.'
                        );
                    await client.query('DELETE FROM public.companies WHERE id = $1', [action.id]);
                }
            }
            await client.query('INSERT INTO public.company_mutations (mutation_id, outcome) VALUES ($1, $2)', [
                action.mutationId,
                result.outcome,
            ]);
            return result;
        });
    }

    async assign(change: CompanyAssignmentMutation): Promise<CompanyMutationResult> {
        return this.transaction('company_assignment_mutations', change.mutationId, async (client) => {
            const table = change.itemKind === 'task' ? 'tasks' : 'journal_entries';
            const row = await client.query<{ companyId: string | null; deleted: boolean }>(
                `SELECT company_id AS "companyId", deleted FROM public.${table} WHERE id = $1 FOR UPDATE`,
                [change.itemId]
            );
            const item = row.rows[0];
            if (!item || item.deleted) throw new CompanyConflict('The task or note is not available.');
            if (item.companyId !== change.expectedCompanyId)
                throw new CompanyConflict('The company changed elsewhere. Review the assignment and try again.');
            if (change.companyId && change.companyId !== item.companyId) {
                const target = await client.query('SELECT id FROM public.companies WHERE id = $1 AND NOT archived', [
                    change.companyId,
                ]);
                if (!target.rowCount) throw new CompanyConflict('The selected company is unavailable or archived.');
            }
            const result = item.companyId === change.companyId ? kept : updated;
            if (result === updated)
                await client.query(`UPDATE public.${table} SET company_id = $2 WHERE id = $1`, [
                    change.itemId,
                    change.companyId,
                ]);
            await client.query(
                `INSERT INTO public.company_assignment_mutations
                 (mutation_id, item_kind, item_id, expected_company_id, company_id, outcome)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [
                    change.mutationId,
                    change.itemKind,
                    change.itemId,
                    change.expectedCompanyId,
                    change.companyId,
                    result.outcome,
                ]
            );
            return result;
        });
    }
}
