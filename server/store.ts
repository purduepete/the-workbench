import { randomUUID } from 'node:crypto';
import { MemoryCompanyStore, PostgresCompanyStore } from './companies.js';
import type { CompanyStore } from './companies.js';
import { MemoryArchiveStore, PostgresArchiveStore } from './archive.js';
import type { ArchiveStore } from './archive.js';
import type { Pool, PoolClient } from 'pg';
import type {
    IdeaFields,
    GlobalNoteMutation,
    GlobalNoteMutationResponse,
    GlobalNoteReceipt,
    JournalCommentMutation,
    JournalCommentMutationResponse,
    JournalCommentReceipt,
    JournalMutation,
    JournalMutationResponse,
    JournalReceipt,
    JournalDayOrder,
    JournalOrderMutation,
    JournalOrderResponse,
    Mutation,
    MutationReceipt,
    MutationResponse,
    GithubIssueLink,
    ServerIdea,
    ServerGlobalNote,
    ServerJournalComment,
    ServerJournalEntry,
    NoteCategory,
} from '../shared/contracts.js';
import { limits } from '../shared/contracts.js';
import { defaultPriority } from '../shared/status.js';
import {
    JournalOverflowError,
    resolveCommentSave,
    resolveGlobalSave,
    resolveJournalCategory,
    resolveLegacyNote,
    resolveSave,
} from '../shared/journal.js';
import type { CurrentEntry } from '../shared/journal.js';
import type { ServerTask, TaskMutation, TaskMutationResponse, TaskOutcome } from '../shared/tasks.js';

// Widen max before an additive migration; raise min only after the old release is retired.
export const SCHEMA_VERSION_MIN = 13;
export const SCHEMA_VERSION_MAX = 13;

/** The stored claim or link for one entry. It outlives edits, reassignment and deletion of the entry. */
export interface IssueLinkRecord {
    ideaId: string;
    claimId: string;
    state: 'creating' | 'uncertain' | 'linked';
    repository: string;
    number: number | null;
    url: string | null;
    claimedAt: string;
    /** The title filed with the claim, kept for matching candidates after the entry is edited. */
    snapshotTitle: string | null;
}

export const toGithubIssue = (link: IssueLinkRecord | null | undefined): GithubIssueLink | null =>
    link
        ? {
              state: link.state,
              repository: link.repository,
              ...(link.state === 'uncertain' ? { claimId: link.claimId } : {}),
              ...(link.state === 'linked' ? { number: link.number!, url: link.url! } : {}),
          }
        : null;

export interface IdeasStore {
    readonly companies: CompanyStore;
    readonly archive: ArchiveStore;
    list(): Promise<ServerIdea[]>;
    getIdea(id: string): Promise<ServerIdea | null>;
    getIssueLink(ideaId: string): Promise<IssueLinkRecord | null>;
    /**
     * Atomically records a creating claim when the idea still has this version and solution and no link row
     * exists. Returns the snapshot to file, or null when nothing was claimed.
     */
    claimIssue(claim: {
        ideaId: string;
        baseVersion: number;
        solution: string;
        claimId: string;
        repository: string;
    }): Promise<{ title: string; body: string } | null>;
    /** Each of these changes the row only when idea id, claim id and expected state all match. */
    linkIssue(
        ideaId: string,
        claimId: string,
        from: 'creating' | 'uncertain',
        number: number,
        url: string
    ): Promise<boolean>;
    markIssueUncertain(ideaId: string, claimId: string): Promise<boolean>;
    deleteIssueClaim(ideaId: string, claimId: string, state: 'creating' | 'uncertain'): Promise<boolean>;
    /** Applies a mutation once. Repeating a mutationId returns the first receipt without writing again. */
    apply(mutation: Mutation): Promise<MutationResponse>;
    ready(): Promise<void>;
    listDisabledSolutions(): Promise<string[]>;
    setSolutionDisabled(id: string, disabled: boolean): Promise<void>;
    /** Every journal entry, tombstones included, newest day first. */
    listJournal(): Promise<ServerJournalEntry[]>;
    /** Applies a journal change once, like `apply`. Throws JournalOverflowError when a merge would exceed the limit. */
    applyJournal(mutation: JournalMutation): Promise<JournalMutationResponse>;
    listJournalOrders(): Promise<JournalDayOrder[]>;
    applyJournalOrder(mutation: JournalOrderMutation): Promise<JournalOrderResponse>;
    listGlobalNotes(): Promise<ServerGlobalNote[]>;
    applyGlobalNote(mutation: GlobalNoteMutation): Promise<GlobalNoteMutationResponse>;
    /** Every daily-note comment, tombstones included, oldest first. */
    listComments(): Promise<ServerJournalComment[]>;
    applyComment(mutation: JournalCommentMutation): Promise<JournalCommentMutationResponse>;
    listTasks(): Promise<ServerTask[]>;
    applyTask(mutation: TaskMutation): Promise<TaskMutationResponse>;
}

export const copyTitle = (title: string) => `${title.slice(0, limits.title - 7)} (copy)`;

const copyEntry = (entry: ServerJournalEntry): ServerJournalEntry => ({ ...entry, tags: [...entry.tags] });
/** Newest day first; within a day, notes in the order they were written. */
const compareJournal = (a: ServerJournalEntry, b: ServerJournalEntry) =>
    b.entryDate.localeCompare(a.entryDate) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
const copyGlobalNote = (note: ServerGlobalNote): ServerGlobalNote => ({ ...note, tags: [...note.tags] });
const compareComments = (a: ServerJournalComment, b: ServerJournalComment) =>
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

type TaskReceipt = Pick<TaskMutationResponse, 'outcome' | 'taskDate'> & {
    hasPrevious: boolean;
    previousTaskDate: string | null;
};
const sortTasks = (tasks: ServerTask[]) =>
    tasks.sort(
        (a, b) =>
            (b.taskDate ?? '').localeCompare(a.taskDate ?? '') ||
            a.category.localeCompare(b.category) ||
            a.position - b.position ||
            a.id.localeCompare(b.id)
    );

/** Both stores apply the same field-specific changes to a locked day's rows. */
function changeTasks(tasks: ServerTask[], mutation: TaskMutation, existing: ServerTask | undefined): TaskOutcome {
    const appendPosition = (category: ServerTask['category'], date = mutation.taskDate) =>
        tasks.reduce(
            (maximum, task) =>
                task.category === category && task.taskDate === date ? Math.max(maximum, task.position) : maximum,
            -1
        ) + 1;
    if (mutation.kind === 'reorder') {
        const active = sortTasks(
            tasks.filter(
                (task) => !task.deleted && task.category === mutation.category && task.taskDate === mutation.taskDate
            )
        );
        const byId = new Map(active.map((task) => [task.id, task]));
        if (mutation.orderedIds.some((id) => !byId.has(id))) return 'kept';
        const provided = new Set(mutation.orderedIds);
        const ordered = [
            ...mutation.orderedIds.map((id) => byId.get(id)!),
            ...active.filter((task) => !provided.has(task.id)),
        ];
        const now = new Date().toISOString();
        ordered.forEach((task, position) => {
            if (task.position === position) return;
            task.position = position;
            task.updatedAt = now;
            task.version += 1;
        });
        return 'reordered';
    }
    if (mutation.kind === 'split') {
        const source = tasks.find((task) => task.id === mutation.sourceId);
        if (
            existing ||
            !source ||
            source.deleted ||
            source.taskDate !== mutation.sourceTaskDate ||
            source.title !== mutation.sourceOriginalTitle ||
            source.body !== mutation.sourceBody ||
            source.category !== mutation.category
        )
            return 'kept';
        if (source.taskDate !== mutation.sourceNewTaskDate)
            source.position = appendPosition(source.category, mutation.sourceNewTaskDate);
        source.taskDate = mutation.sourceNewTaskDate;
        source.title = mutation.sourceTitle;
        source.body = mutation.remainingBody;
        source.updatedAt = mutation.updatedAt;
        source.version += 1;
        tasks.push({
            id: mutation.id,
            taskDate: mutation.taskDate,
            category: mutation.category,
            title: mutation.title,
            body: mutation.body,
            completed: false,
            deleted: false,
            position: appendPosition(mutation.category),
            createdAt: mutation.updatedAt,
            updatedAt: mutation.updatedAt,
            version: 1,
        });
        return 'created';
    }
    const expectedDate =
        mutation.kind === 'save' && mutation.previousTaskDate !== undefined
            ? mutation.previousTaskDate
            : mutation.taskDate;
    if (existing && (existing.deleted || existing.taskDate !== expectedDate)) return 'kept';
    if (!existing && mutation.kind === 'save' && mutation.previousTaskDate !== undefined) return 'kept';
    const current = tasks.find((task) => task.id === mutation.id);
    if (mutation.kind === 'save') {
        if (!current) {
            tasks.push({
                id: mutation.id,
                taskDate: mutation.taskDate,
                category: mutation.category,
                title: mutation.title,
                body: mutation.body,
                completed: false,
                deleted: false,
                position: appendPosition(mutation.category),
                createdAt: mutation.updatedAt,
                updatedAt: mutation.updatedAt,
                version: 1,
            });
            return 'created';
        }
        if (current.category !== mutation.category || current.taskDate !== mutation.taskDate)
            current.position = appendPosition(mutation.category);
        current.taskDate = mutation.taskDate;
        current.category = mutation.category;
        current.title = mutation.title;
        current.body = mutation.body;
        current.updatedAt = mutation.updatedAt;
        current.version += 1;
        return 'updated';
    }
    if (!current) return 'kept';
    if (mutation.kind === 'complete') {
        if (current.completed === mutation.completed) return 'kept';
        current.completed = mutation.completed;
        current.updatedAt = mutation.updatedAt;
        current.version += 1;
        return 'completed';
    }
    current.deleted = true;
    current.updatedAt = new Date().toISOString();
    current.version += 1;
    return 'deleted';
}

export class MemoryIdeasStore implements IdeasStore {
    private readonly ideas = new Map<string, ServerIdea>();
    private readonly receipts = new Map<string, MutationReceipt>();
    private readonly disabledSolutions = new Set<string>();
    private readonly journal = new Map<string, ServerJournalEntry>();
    private readonly journalReceipts = new Map<string, JournalReceipt>();
    private readonly journalOrders = new Map<string, JournalDayOrder>();
    private readonly journalOrderReceipts = new Map<
        string,
        Pick<JournalOrderResponse, 'outcome'> & {
            entryDate: string;
            category: 'home' | 'work';
        }
    >();
    private readonly globalNotes = new Map<string, ServerGlobalNote>();
    private readonly globalNoteReceipts = new Map<string, GlobalNoteReceipt>();
    private readonly tasks = new Map<string, ServerTask>();
    private readonly taskReceipts = new Map<string, TaskReceipt>();
    readonly companies = new MemoryCompanyStore((kind, id) => {
        const item = kind === 'task' ? this.tasks.get(id) : this.journal.get(id);
        return !!item && !item.deleted;
    });
    readonly archive = new MemoryArchiveStore((kind, id) => {
        if (kind === 'journal') {
            const note = this.journal.get(id);
            return note && { version: note.version, deleted: note.deleted, dated: true };
        }
        const task = this.tasks.get(id);
        return task && { version: task.version, deleted: task.deleted, dated: task.taskDate !== null };
    });
    private readonly issueLinks = new Map<string, IssueLinkRecord>();
    private readonly comments = new Map<string, ServerJournalComment>();
    private readonly commentReceipts = new Map<string, JournalCommentReceipt>();
    failing = false;

    async listComments(): Promise<ServerJournalComment[]> {
        this.check();
        return [...this.comments.values()].map((comment) => ({ ...comment })).sort(compareComments);
    }

    async applyComment(mutation: JournalCommentMutation): Promise<JournalCommentMutationResponse> {
        this.check();
        const receipt = this.commentReceipts.get(mutation.mutationId) ?? this.writeComment(mutation);
        this.commentReceipts.set(mutation.mutationId, receipt);
        const comment = this.comments.get(receipt.id);
        return { ...receipt, comment: comment ? { ...comment } : null };
    }

    private writeComment(mutation: JournalCommentMutation): JournalCommentReceipt {
        const current = this.comments.get(mutation.id);
        if (mutation.kind === 'delete') {
            if (!current || current.deleted || current.version !== mutation.baseVersion)
                return { outcome: 'kept', id: mutation.id, resultVersion: current?.version ?? 0 };
            const version = current.version + 1;
            this.comments.set(mutation.id, {
                ...current,
                body: '',
                deleted: true,
                updatedAt: new Date().toISOString(),
                version,
            });
            return { outcome: 'deleted', id: mutation.id, resultVersion: version };
        }
        const decision = resolveCommentSave(current ?? null, mutation);
        if (decision.outcome === 'overflow') throw new JournalOverflowError();
        if (!decision.bump) return { outcome: decision.outcome, id: mutation.id, resultVersion: current!.version };
        const version = (current?.version ?? 0) + 1;
        const revived = !current || current.deleted;
        this.comments.set(mutation.id, {
            id: mutation.id,
            noteId: current && !current.deleted ? current.noteId : mutation.noteId,
            body: decision.body,
            deleted: false,
            createdAt: revived ? mutation.updatedAt : current.createdAt,
            updatedAt: mutation.updatedAt,
            version,
        });
        return { outcome: decision.outcome, id: mutation.id, resultVersion: version };
    }

    async listTasks(): Promise<ServerTask[]> {
        this.check();
        return sortTasks([...this.tasks.values()].map((task) => ({ ...task })));
    }

    async applyTask(mutation: TaskMutation): Promise<TaskMutationResponse> {
        this.check();
        let receipt = this.taskReceipts.get(mutation.mutationId);
        if (!receipt) {
            const previous =
                mutation.kind === 'save'
                    ? mutation.previousTaskDate
                    : mutation.kind === 'split'
                      ? mutation.sourceTaskDate
                      : undefined;
            const tasks = [...this.tasks.values()].filter(
                (task) =>
                    task.taskDate === mutation.taskDate ||
                    (previous !== undefined && task.taskDate === previous) ||
                    (mutation.kind === 'split' && task.taskDate === mutation.sourceNewTaskDate)
            );
            const existing = mutation.kind === 'reorder' ? undefined : this.tasks.get(mutation.id);
            const outcome = changeTasks(tasks, mutation, existing);
            for (const task of tasks) {
                this.tasks.set(task.id, task);
                this.archive.release('task', task.id);
            }
            if (outcome === 'created' && (mutation.kind === 'save' || mutation.kind === 'split'))
                this.companies.created(
                    'task',
                    mutation.id,
                    mutation.category,
                    mutation.kind === 'split' ? mutation.sourceId : undefined
                );
            receipt = {
                outcome,
                taskDate: mutation.taskDate,
                hasPrevious: previous !== undefined && previous !== mutation.taskDate,
                previousTaskDate: previous ?? null,
            };
            this.taskReceipts.set(mutation.mutationId, receipt);
        }
        const all = await this.listTasks();
        return {
            outcome: receipt.outcome,
            taskDate: receipt.taskDate,
            tasks: all.filter((task) => task.taskDate === receipt.taskDate),
            ...(receipt.hasPrevious
                ? {
                      previous: {
                          taskDate: receipt.previousTaskDate,
                          tasks: all.filter((task) => task.taskDate === receipt.previousTaskDate),
                      },
                  }
                : {}),
            ...(mutation.kind === 'split' && this.tasks.has(mutation.sourceId)
                ? { source: { ...this.tasks.get(mutation.sourceId)! } }
                : {}),
        };
    }

    private view(idea: ServerIdea): ServerIdea {
        return { ...idea, tags: [...idea.tags], githubIssue: toGithubIssue(this.issueLinks.get(idea.id)) };
    }

    async list(): Promise<ServerIdea[]> {
        this.check();
        return [...this.ideas.values()].map((idea) => this.view(idea));
    }

    async getIdea(id: string): Promise<ServerIdea | null> {
        this.check();
        const idea = this.ideas.get(id);
        return idea ? this.view(idea) : null;
    }

    async getIssueLink(ideaId: string): Promise<IssueLinkRecord | null> {
        this.check();
        const link = this.issueLinks.get(ideaId);
        return link ? { ...link } : null;
    }

    async claimIssue(claim: {
        ideaId: string;
        baseVersion: number;
        solution: string;
        claimId: string;
        repository: string;
    }): Promise<{ title: string; body: string } | null> {
        this.check();
        const idea = this.ideas.get(claim.ideaId);
        if (
            !idea ||
            idea.version !== claim.baseVersion ||
            idea.solution !== claim.solution ||
            this.issueLinks.has(claim.ideaId)
        )
            return null;
        this.issueLinks.set(claim.ideaId, {
            ideaId: claim.ideaId,
            claimId: claim.claimId,
            state: 'creating',
            repository: claim.repository,
            number: null,
            url: null,
            claimedAt: new Date().toISOString(),
            snapshotTitle: idea.title,
        });
        return { title: idea.title, body: idea.body };
    }

    async linkIssue(
        ideaId: string,
        claimId: string,
        from: 'creating' | 'uncertain',
        number: number,
        url: string
    ): Promise<boolean> {
        this.check();
        const link = this.issueLinks.get(ideaId);
        if (!link || link.claimId !== claimId || link.state !== from) return false;
        this.issueLinks.set(ideaId, { ...link, state: 'linked', number, url });
        return true;
    }

    async markIssueUncertain(ideaId: string, claimId: string): Promise<boolean> {
        this.check();
        const link = this.issueLinks.get(ideaId);
        if (!link || link.claimId !== claimId || link.state !== 'creating') return false;
        this.issueLinks.set(ideaId, { ...link, state: 'uncertain' });
        return true;
    }

    async deleteIssueClaim(ideaId: string, claimId: string, state: 'creating' | 'uncertain'): Promise<boolean> {
        this.check();
        const link = this.issueLinks.get(ideaId);
        if (!link || link.claimId !== claimId || link.state !== state) return false;
        this.issueLinks.delete(ideaId);
        return true;
    }

    async apply(mutation: Mutation): Promise<MutationResponse> {
        this.check();
        const receipt = this.receipts.get(mutation.mutationId) ?? this.write(mutation);
        this.receipts.set(mutation.mutationId, receipt);
        const idea = this.ideas.get(receipt.resultId);
        return { ...receipt, idea: idea ? this.view(idea) : null };
    }

    async ready(): Promise<void> {
        this.check();
    }

    async listDisabledSolutions(): Promise<string[]> {
        this.check();
        return [...this.disabledSolutions].sort();
    }

    async setSolutionDisabled(id: string, disabled: boolean): Promise<void> {
        this.check();
        if (disabled) this.disabledSolutions.add(id);
        else this.disabledSolutions.delete(id);
    }

    private check() {
        if (this.failing) throw new Error('Memory store is set to fail.');
    }

    async listJournal(): Promise<ServerJournalEntry[]> {
        this.check();
        return [...this.journal.values()].map(copyEntry).sort(compareJournal);
    }

    async listJournalOrders(): Promise<JournalDayOrder[]> {
        this.check();
        return [...this.journalOrders.values()].map((order) => ({ ...order, orderedIds: [...order.orderedIds] }));
    }

    async applyJournalOrder(mutation: JournalOrderMutation): Promise<JournalOrderResponse> {
        this.check();
        let receipt = this.journalOrderReceipts.get(mutation.mutationId);
        if (!receipt) {
            const valid = new Set(
                [...this.journal.values()]
                    .filter(
                        (entry) =>
                            !entry.deleted &&
                            entry.entryDate === mutation.entryDate &&
                            (entry.category === 'work' ? 'work' : 'home') === mutation.category
                    )
                    .map((entry) => entry.id)
            );
            const outcome = mutation.orderedIds.every((id) => valid.has(id)) ? 'reordered' : 'kept';
            receipt = { outcome, entryDate: mutation.entryDate, category: mutation.category };
            this.journalOrderReceipts.set(mutation.mutationId, receipt);
            if (outcome === 'reordered')
                this.journalOrders.set(`${mutation.entryDate}:${mutation.category}`, {
                    entryDate: mutation.entryDate,
                    category: mutation.category,
                    orderedIds: [...mutation.orderedIds],
                });
        }
        const order = this.journalOrders.get(`${receipt.entryDate}:${receipt.category}`) ?? {
            entryDate: receipt.entryDate,
            category: receipt.category,
            orderedIds: [],
        };
        return { outcome: receipt.outcome, order: { ...order, orderedIds: [...order.orderedIds] } };
    }

    async applyJournal(mutation: JournalMutation): Promise<JournalMutationResponse> {
        this.check();
        const receipt = this.journalReceipts.get(mutation.mutationId) ?? this.writeJournal(mutation);
        this.journalReceipts.set(mutation.mutationId, receipt);
        const entry = this.journal.get(receipt.id);
        if (receipt.outcome === 'created' && entry)
            this.companies.created('journal', entry.id, entry.category === 'work' ? 'work' : 'home');
        return { ...receipt, entry: entry ? copyEntry(entry) : null };
    }

    private writeJournal(mutation: JournalMutation): JournalReceipt {
        const sameDay = [...this.journal.values()].filter((entry) => entry.entryDate === mutation.entryDate);
        let id = mutation.id;
        let category = mutation.category;
        if (id === undefined) {
            category = resolveJournalCategory(mutation.category, sameDay);
            id = resolveLegacyNote(
                sameDay.filter((entry) => (entry.category ?? null) === category),
                () => randomUUID()
            );
        }
        const current = this.journal.get(id);
        // A note's day never changes; its section does.
        const entryDate = current?.entryDate ?? mutation.entryDate;
        if (mutation.kind === 'delete') {
            const kept = current?.category ?? category;
            if (!current || current.deleted || current.version !== mutation.baseVersion)
                return { outcome: 'kept', id, entryDate, category: kept, resultVersion: current?.version ?? 0 };
            const version = current.version + 1;
            this.journal.set(id, {
                ...current,
                title: '',
                body: '',
                tags: [],
                deleted: true,
                updatedAt: new Date().toISOString(),
                version,
            });
            this.archive.release('journal', id);
            return { outcome: 'deleted', id, entryDate, category: current.category, resultVersion: version };
        }

        const decision = resolveSave(current ?? null, { ...mutation, category: category ?? mutation.category });
        if (decision.outcome === 'overflow') throw new JournalOverflowError();
        if (!current) {
            this.journal.set(id, {
                id,
                entryDate,
                title: decision.title,
                body: decision.body,
                tags: [...decision.tags],
                category: decision.category ?? null,
                deleted: false,
                createdAt: mutation.updatedAt,
                updatedAt: mutation.updatedAt,
                version: 1,
            });
            return { outcome: 'created', id, entryDate, category: decision.category ?? null, resultVersion: 1 };
        }
        if (!decision.bump)
            return {
                outcome: decision.outcome,
                id,
                entryDate,
                category: current.category,
                resultVersion: current.version,
            };
        const version = current.version + 1;
        const next = decision.category === undefined ? current.category : decision.category;
        this.journal.set(id, {
            ...current,
            title: decision.title,
            body: decision.body,
            tags: [...decision.tags],
            category: next,
            deleted: false,
            createdAt: current.deleted ? mutation.updatedAt : current.createdAt,
            updatedAt: mutation.updatedAt,
            version,
        });
        return { outcome: decision.outcome, id, entryDate, category: next, resultVersion: version };
    }
    async listGlobalNotes(): Promise<ServerGlobalNote[]> {
        this.check();
        return [...this.globalNotes.values()]
            .map(copyGlobalNote)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
    }

    async applyGlobalNote(mutation: GlobalNoteMutation): Promise<GlobalNoteMutationResponse> {
        this.check();
        const receipt = this.globalNoteReceipts.get(mutation.mutationId) ?? this.writeGlobalNote(mutation);
        this.globalNoteReceipts.set(mutation.mutationId, receipt);
        const note = this.globalNotes.get(receipt.id);
        return { ...receipt, note: note ? copyGlobalNote(note) : null };
    }

    private writeGlobalNote(mutation: GlobalNoteMutation): GlobalNoteReceipt {
        const current = this.globalNotes.get(mutation.id);
        if (mutation.kind === 'delete') {
            if (!current || current.deleted || current.version !== mutation.baseVersion)
                return { outcome: 'kept', id: mutation.id, resultVersion: current?.version ?? 0 };
            const version = current.version + 1;
            this.globalNotes.set(mutation.id, {
                ...current,
                body: '',
                tags: [],
                deleted: true,
                updatedAt: new Date().toISOString(),
                version,
            });
            return { outcome: 'deleted', id: mutation.id, resultVersion: version };
        }
        const decision = resolveGlobalSave(current ?? null, mutation);
        if (decision.outcome === 'overflow') throw new JournalOverflowError();
        if (!current || current.deleted) {
            const version = (current?.version ?? 0) + 1;
            this.globalNotes.set(mutation.id, {
                id: mutation.id,
                title: decision.title,
                body: decision.body,
                tags: [...decision.tags],
                updatedAt: mutation.updatedAt,
                createdAt: current?.createdAt ?? mutation.updatedAt,
                deleted: false,
                version,
            });
            return { outcome: 'created', id: mutation.id, resultVersion: version };
        }
        if (!decision.bump) return { outcome: decision.outcome, id: mutation.id, resultVersion: current.version };
        const version = current.version + 1;
        this.globalNotes.set(mutation.id, {
            ...current,
            title: decision.title,
            body: decision.body,
            tags: [...decision.tags],
            deleted: false,
            updatedAt: mutation.updatedAt,
            version,
        });
        return { outcome: decision.outcome, id: mutation.id, resultVersion: version };
    }

    private insert(id: string, createdAt: string, fields: IdeaFields): number {
        const existing = this.ideas.get(id);
        if (existing) return existing.version;
        this.ideas.set(id, { id, createdAt, version: 1, ...fields, tags: [...fields.tags] });
        return 1;
    }

    private write(mutation: Mutation): MutationReceipt {
        if (mutation.kind === 'create') {
            const version = this.insert(mutation.id, mutation.createdAt, mutation.fields);
            return { outcome: 'created', resultId: mutation.id, resultVersion: version };
        }
        if (mutation.kind === 'delete') {
            this.ideas.delete(mutation.id);
            return { outcome: 'deleted', resultId: mutation.id, resultVersion: 0 };
        }
        const current = this.ideas.get(mutation.id);
        const fields: IdeaFields = {
            ...mutation.fields,
            priority: mutation.fields.priority ?? current?.priority ?? defaultPriority,
        };
        if (current && current.version === mutation.baseVersion) {
            const version = current.version + 1;
            this.ideas.set(mutation.id, { ...current, ...fields, tags: [...fields.tags], version });
            return { outcome: 'updated', resultId: mutation.id, resultVersion: version };
        }
        const copy = { ...fields, title: copyTitle(fields.title) };
        const version = this.insert(mutation.copyId, new Date().toISOString(), copy);
        return { outcome: 'copied', resultId: mutation.copyId, resultVersion: version };
    }
}

interface IdeaRow {
    id: string;
    title: string;
    body: string;
    tags: string[];
    pinned: boolean;
    archived: boolean;
    solution: string | null;
    status: IdeaFields['status'];
    priority: IdeaFields['priority'];
    created_at: Date;
    updated_at: Date;
    version: number;
    issue_state: IssueLinkRecord['state'] | null;
    issue_claim_id: string | null;
    issue_repository: string | null;
    issue_number: number | null;
    issue_url: string | null;
}

const ideaColumns = `i.id, i.title, i.body, i.tags, i.pinned, i.archived, i.solution, i.status, i.priority,
    i.created_at, i.updated_at, i.version, g.state AS issue_state, g.claim_id AS issue_claim_id,
    g.repository AS issue_repository, g.issue_number, g.issue_url`;
const ideaSource = 'public.ideas i LEFT JOIN public.idea_github_issues g ON g.idea_id = i.id';

interface IssueLinkRow {
    idea_id: string;
    claim_id: string;
    state: IssueLinkRecord['state'];
    repository: string;
    issue_number: number | null;
    issue_url: string | null;
    claimed_at: Date;
    snapshot_title: string | null;
}

const toIssueLink = (row: IssueLinkRow): IssueLinkRecord => ({
    ideaId: row.idea_id,
    claimId: row.claim_id,
    state: row.state,
    repository: row.repository,
    number: row.issue_number,
    url: row.issue_url,
    claimedAt: row.claimed_at.toISOString(),
    snapshotTitle: row.snapshot_title,
});

const toIdea = (row: IdeaRow): ServerIdea => ({
    id: row.id,
    title: row.title,
    body: row.body,
    tags: row.tags,
    pinned: row.pinned,
    archived: row.archived,
    solution: row.solution,
    status: row.status,
    priority: row.priority,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    version: row.version,
    githubIssue:
        row.issue_state && row.issue_claim_id && row.issue_repository
            ? toGithubIssue({
                  ideaId: row.id,
                  claimId: row.issue_claim_id,
                  state: row.issue_state,
                  repository: row.issue_repository,
                  number: row.issue_number,
                  url: row.issue_url,
                  claimedAt: '',
                  snapshotTitle: null,
              })
            : null,
});

interface ReceiptRow {
    outcome: MutationReceipt['outcome'];
    result_id: string;
    result_version: number;
}

const isDuplicateReceipt = (error: unknown, constraint = 'applied_mutations_pkey') =>
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === '23505' &&
    (error as { constraint?: string }).constraint === constraint;

interface JournalRow {
    id: string;
    entry_date: string;
    title: string;
    body: string;
    tags: string[];
    category: NoteCategory;
    deleted: boolean;
    created_at: Date;
    updated_at: Date;
    version: number;
}

interface CommentRow {
    id: string;
    note_id: string;
    body: string;
    deleted: boolean;
    created_at: Date;
    updated_at: Date;
    version: number;
}

const commentColumns = 'id, note_id, body, deleted, created_at, updated_at, version';

const toComment = (row: CommentRow): ServerJournalComment => ({
    id: row.id,
    noteId: row.note_id,
    body: row.body,
    deleted: row.deleted,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    version: row.version,
});

interface GlobalNoteRow {
    id: string;
    title: string;
    body: string;
    tags: string[];
    deleted: boolean;
    created_at: Date;
    updated_at: Date;
    version: number;
}

const globalNoteColumns = 'id, title, body, tags, deleted, created_at, updated_at, version';

const toGlobalNote = (row: GlobalNoteRow): ServerGlobalNote => ({
    id: row.id,
    title: row.title,
    body: row.body,
    tags: row.tags,
    deleted: row.deleted,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    version: row.version,
});

// entry_date::text keeps the calendar day as-is; pg would otherwise build a Date at local midnight.
const journalColumns =
    "id, entry_date::text AS entry_date, title, body, tags, NULLIF(category, 'unclassified') AS category, deleted, created_at, updated_at, version";

const toJournalEntry = (row: JournalRow): ServerJournalEntry => ({
    id: row.id,
    entryDate: row.entry_date,
    title: row.title,
    category: row.category,
    body: row.body,
    tags: row.tags,
    deleted: row.deleted,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    version: row.version,
});

type TaskRow = Omit<ServerTask, 'createdAt' | 'updatedAt'> & { createdAt: Date; updatedAt: Date };
const taskColumns = `id, task_date::text AS "taskDate", category, title, body, completed, position, deleted,
    created_at AS "createdAt", updated_at AS "updatedAt", version`;
const toTask = (row: TaskRow): ServerTask => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
});

export class PostgresIdeasStore implements IdeasStore {
    readonly companies: PostgresCompanyStore;
    readonly archive: PostgresArchiveStore;

    constructor(private readonly pool: Pool) {
        this.companies = new PostgresCompanyStore(pool);
        this.archive = new PostgresArchiveStore(pool);
    }

    async listTasks(): Promise<ServerTask[]> {
        const result = await this.pool.query<TaskRow>(
            `SELECT ${taskColumns} FROM public.tasks ORDER BY task_date DESC NULLS LAST, category, position, id`
        );
        return result.rows.map(toTask);
    }

    private async taskReceipt(db: Pool | PoolClient, mutationId: string): Promise<TaskReceipt | null> {
        const result = await db.query<TaskReceipt>(
            `SELECT outcome, task_date::text AS "taskDate", has_previous AS "hasPrevious",
                    previous_task_date::text AS "previousTaskDate"
             FROM public.task_mutations WHERE mutation_id = $1`,
            [mutationId]
        );
        return result.rows[0] ?? null;
    }

    async applyTask(mutation: TaskMutation): Promise<TaskMutationResponse> {
        let receipt: TaskReceipt;
        try {
            receipt = await this.taskTransaction(mutation);
        } catch (error) {
            if (!isDuplicateReceipt(error, 'task_mutations_pkey')) throw error;
            const prior = await this.taskReceipt(this.pool, mutation.mutationId);
            if (!prior) throw error;
            receipt = prior;
        }
        const result = await this.pool.query<TaskRow>(
            `SELECT ${taskColumns} FROM public.tasks WHERE task_date IS NOT DISTINCT FROM $1::date ORDER BY category, position, id`,
            [receipt.taskDate]
        );
        const previous = receipt.hasPrevious
            ? await this.pool.query<TaskRow>(
                  `SELECT ${taskColumns} FROM public.tasks WHERE task_date IS NOT DISTINCT FROM $1::date ORDER BY category, position, id`,
                  [receipt.previousTaskDate]
              )
            : null;
        const source =
            mutation.kind === 'split'
                ? await this.pool.query<TaskRow>(`SELECT ${taskColumns} FROM public.tasks WHERE id = $1`, [
                      mutation.sourceId,
                  ])
                : null;
        return {
            outcome: receipt.outcome,
            taskDate: receipt.taskDate,
            tasks: result.rows.map(toTask),
            ...(previous ? { previous: { taskDate: receipt.previousTaskDate, tasks: previous.rows.map(toTask) } } : {}),
            ...(source?.rows[0] ? { source: toTask(source.rows[0]) } : {}),
        };
    }

    private async taskTransaction(mutation: TaskMutation): Promise<TaskReceipt> {
        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');
            await client.query("SELECT pg_advisory_xact_lock(hashtext('the-workbench:companies'))");
            // Category transfers and reorders share the entire day's lock, including first inserts.
            const previous =
                mutation.kind === 'save'
                    ? mutation.previousTaskDate
                    : mutation.kind === 'split'
                      ? mutation.sourceTaskDate
                      : undefined;
            const dates = [
                ...new Set([
                    mutation.taskDate,
                    ...(previous === undefined ? [] : [previous]),
                    ...(mutation.kind === 'split' ? [mutation.sourceNewTaskDate] : []),
                ]),
            ];
            dates.sort((a, b) => (a ?? '').localeCompare(b ?? ''));
            for (const date of dates)
                await client.query(
                    "SELECT pg_advisory_xact_lock(hashtextextended('the-workbench:tasks:' || COALESCE($1::text, 'undated'), 0))",
                    [date]
                );
            const prior = await this.taskReceipt(client, mutation.mutationId);
            if (prior) {
                await client.query('COMMIT');
                return prior;
            }
            const result = await client.query<TaskRow>(
                `SELECT ${taskColumns} FROM public.tasks WHERE task_date IS NOT DISTINCT FROM $1::date
                 OR ($2::boolean AND task_date IS NOT DISTINCT FROM $3::date)
                 OR ($4::boolean AND task_date IS NOT DISTINCT FROM $5::date) FOR UPDATE`,
                [
                    mutation.taskDate,
                    previous !== undefined,
                    previous ?? null,
                    mutation.kind === 'split',
                    mutation.kind === 'split' ? mutation.sourceNewTaskDate : null,
                ]
            );
            const tasks = result.rows.map(toTask);
            const versions = new Map(tasks.map((task) => [task.id, task.version]));
            let existing = mutation.kind === 'reorder' ? undefined : tasks.find((task) => task.id === mutation.id);
            if (mutation.kind !== 'reorder' && !existing) {
                const elsewhere = await client.query<TaskRow>(`SELECT ${taskColumns} FROM public.tasks WHERE id = $1`, [
                    mutation.id,
                ]);
                existing = elsewhere.rows[0] ? toTask(elsewhere.rows[0]) : undefined;
            }
            let outcome = changeTasks(tasks, mutation, existing);
            const added = tasks.find((task) => !versions.has(task.id));
            if (added) {
                const inserted = await client.query(
                    `INSERT INTO public.tasks
                        (id, task_date, category, title, body, completed, position, deleted, created_at, updated_at, version)
                     VALUES ($1, $2, $3, $4, $5, FALSE, $6, FALSE, $7, $7, 1)
                     ON CONFLICT (id) DO NOTHING RETURNING id`,
                    [added.id, added.taskDate, added.category, added.title, added.body, added.position, added.createdAt]
                );
                if (!inserted.rowCount) outcome = 'kept';
                else if (mutation.kind === 'split')
                    await client.query(
                        `UPDATE public.tasks SET company_id = (SELECT company_id FROM public.tasks WHERE id = $2)
                         WHERE id = $1`,
                        [mutation.id, mutation.sourceId]
                    );
            }
            const changed =
                outcome === 'kept'
                    ? []
                    : tasks.filter((task) => versions.has(task.id) && versions.get(task.id) !== task.version);
            if (changed.length) {
                await client.query(
                    `UPDATE public.tasks AS t
                     SET task_date = c."taskDate", category = c.category, title = c.title, body = c.body, completed = c.completed,
                         position = c.position, deleted = c.deleted, updated_at = c."updatedAt", version = c.version
                     FROM jsonb_to_recordset($1::jsonb) AS c(
                         id uuid, "taskDate" date, category text, title text, body text, completed boolean, position integer,
                         deleted boolean, "updatedAt" timestamptz, version integer)
                     WHERE t.id = c.id`,
                    [JSON.stringify(changed)]
                );
                // An archived task that loses its date or is deleted goes back to the main views.
                await client.query(
                    `DELETE FROM public.item_archives AS a USING public.tasks AS t
                     WHERE a.item_kind = 'task' AND a.item_id = t.id AND t.id = ANY($1::uuid[])
                       AND (t.task_date IS NULL OR t.deleted)`,
                    [changed.map((task) => task.id)]
                );
            }
            const receipt: TaskReceipt = {
                outcome,
                taskDate: mutation.taskDate,
                hasPrevious: previous !== undefined && previous !== mutation.taskDate,
                previousTaskDate: previous ?? null,
            };
            await client.query(
                `INSERT INTO public.task_mutations (mutation_id, task_date, outcome, has_previous, previous_task_date)
                 VALUES ($1, $2, $3, $4, $5)`,
                [mutation.mutationId, receipt.taskDate, receipt.outcome, receipt.hasPrevious, receipt.previousTaskDate]
            );
            await client.query('COMMIT');
            return receipt;
        } catch (error) {
            await client.query('ROLLBACK').catch(() => undefined);
            throw error;
        } finally {
            client.release();
        }
    }

    async list(): Promise<ServerIdea[]> {
        const result = await this.pool.query<IdeaRow>(
            `SELECT ${ideaColumns} FROM ${ideaSource} ORDER BY i.updated_at DESC, i.id`
        );
        return result.rows.map(toIdea);
    }

    async getIdea(id: string): Promise<ServerIdea | null> {
        const result = await this.pool.query<IdeaRow>(`SELECT ${ideaColumns} FROM ${ideaSource} WHERE i.id = $1`, [id]);
        return result.rows[0] ? toIdea(result.rows[0]) : null;
    }

    async getIssueLink(ideaId: string): Promise<IssueLinkRecord | null> {
        const result = await this.pool.query<IssueLinkRow>(
            `SELECT idea_id, claim_id, state, repository, issue_number, issue_url, claimed_at, snapshot_title
             FROM public.idea_github_issues WHERE idea_id = $1`,
            [ideaId]
        );
        return result.rows[0] ? toIssueLink(result.rows[0]) : null;
    }

    async claimIssue(claim: {
        ideaId: string;
        baseVersion: number;
        solution: string;
        claimId: string;
        repository: string;
    }): Promise<{ title: string; body: string } | null> {
        const result = await this.pool.query<{ title: string; body: string }>(
            `WITH src AS (
                 SELECT id, title, body FROM public.ideas WHERE id = $1 AND version = $2 AND solution = $3 FOR SHARE
             )
             INSERT INTO public.idea_github_issues (idea_id, claim_id, state, repository, claimed_at, snapshot_title)
             SELECT id, $4::uuid, 'creating', $5, now(), title FROM src
             ON CONFLICT (idea_id) DO NOTHING
             RETURNING (SELECT title FROM src) AS title, (SELECT body FROM src) AS body`,
            [claim.ideaId, claim.baseVersion, claim.solution, claim.claimId, claim.repository]
        );
        return result.rows[0] ?? null;
    }

    async linkIssue(
        ideaId: string,
        claimId: string,
        from: 'creating' | 'uncertain',
        number: number,
        url: string
    ): Promise<boolean> {
        const result = await this.pool.query(
            `UPDATE public.idea_github_issues
             SET state = 'linked', issue_number = $4, issue_url = $5, linked_at = now()
             WHERE idea_id = $1 AND claim_id = $2 AND state = $3`,
            [ideaId, claimId, from, number, url]
        );
        return result.rowCount === 1;
    }

    async markIssueUncertain(ideaId: string, claimId: string): Promise<boolean> {
        const result = await this.pool.query(
            `UPDATE public.idea_github_issues SET state = 'uncertain'
             WHERE idea_id = $1 AND claim_id = $2 AND state = 'creating'`,
            [ideaId, claimId]
        );
        return result.rowCount === 1;
    }

    async deleteIssueClaim(ideaId: string, claimId: string, state: 'creating' | 'uncertain'): Promise<boolean> {
        const result = await this.pool.query(
            'DELETE FROM public.idea_github_issues WHERE idea_id = $1 AND claim_id = $2 AND state = $3',
            [ideaId, claimId, state]
        );
        return result.rowCount === 1;
    }

    async apply(mutation: Mutation): Promise<MutationResponse> {
        let receipt: MutationReceipt;
        try {
            receipt = await this.transaction(mutation);
        } catch (error) {
            // A concurrent retry of the same mutation committed first; this attempt rolled back.
            if (!isDuplicateReceipt(error)) throw error;
            const prior = await this.receipt(this.pool, mutation.mutationId);
            if (!prior) throw error;
            receipt = prior;
        }
        const row = await this.pool.query<IdeaRow>(`SELECT ${ideaColumns} FROM ${ideaSource} WHERE i.id = $1`, [
            receipt.resultId,
        ]);
        return { ...receipt, idea: row.rows[0] ? toIdea(row.rows[0]) : null };
    }

    async ready(): Promise<void> {
        const result = await this.pool.query<{ version: number }>(
            "SELECT version FROM public.solutiondeploy_schema WHERE app_id = 'the-workbench'"
        );
        const version = result.rows[0]?.version;
        if (!Number.isInteger(version) || version! < SCHEMA_VERSION_MIN || version! > SCHEMA_VERSION_MAX)
            throw new Error(
                `The Workbench schema version ${version} is outside ${SCHEMA_VERSION_MIN}..${SCHEMA_VERSION_MAX}.`
            );
        await this.pool.query('SELECT id, priority FROM public.ideas LIMIT 1');
        await this.pool.query('SELECT mutation_id FROM public.applied_mutations LIMIT 1');
        await this.pool.query('SELECT solution_id FROM public.disabled_solutions LIMIT 1');
        await this.pool.query('SELECT id, entry_date, category, title FROM public.journal_entries LIMIT 1');
        await this.pool.query('SELECT mutation_id, category, note_id FROM public.journal_mutations LIMIT 1');
        await this.pool.query('SELECT entry_date, category, ordered_ids FROM public.journal_day_orders LIMIT 1');
        await this.pool.query(
            'SELECT mutation_id, entry_date, category, outcome FROM public.journal_order_mutations LIMIT 1'
        );
        await this.pool.query('SELECT id FROM public.global_notes LIMIT 1');
        await this.pool.query('SELECT mutation_id FROM public.global_note_mutations LIMIT 1');
        await this.pool.query('SELECT id, note_id FROM public.journal_comments LIMIT 1');
        await this.pool.query('SELECT mutation_id, comment_id FROM public.journal_comment_mutations LIMIT 1');
        await this.pool.query('SELECT idea_id, claim_id, state FROM public.idea_github_issues LIMIT 1');
        await this.pool.query('SELECT id FROM public.tasks LIMIT 1');
        await this.pool.query(
            'SELECT mutation_id, has_previous, previous_task_date FROM public.task_mutations LIMIT 1'
        );
        await this.pool.query('SELECT id FROM public.companies LIMIT 1');
        await this.pool.query('SELECT category, company_id FROM public.company_defaults LIMIT 1');
        await this.pool.query('SELECT company_id FROM public.tasks LIMIT 1');
        await this.pool.query('SELECT company_id FROM public.journal_entries LIMIT 1');
        await this.pool.query('SELECT mutation_id FROM public.company_mutations LIMIT 1');
        await this.pool.query('SELECT mutation_id FROM public.company_assignment_mutations LIMIT 1');
        await this.pool.query('SELECT item_kind, item_id, archived_at FROM public.item_archives LIMIT 1');
        await this.pool.query('SELECT mutation_id, request_hash, results FROM public.item_archive_mutations LIMIT 1');
    }

    async listJournal(): Promise<ServerJournalEntry[]> {
        const result = await this.pool.query<JournalRow>(
            `SELECT ${journalColumns} FROM public.journal_entries ORDER BY entry_date DESC, created_at, id`
        );
        return result.rows.map(toJournalEntry);
    }

    async listJournalOrders(): Promise<JournalDayOrder[]> {
        const result = await this.pool.query<JournalDayOrder>(
            `SELECT entry_date::text AS "entryDate", category, ordered_ids AS "orderedIds"
             FROM public.journal_day_orders`
        );
        return result.rows;
    }

    async applyJournalOrder(mutation: JournalOrderMutation): Promise<JournalOrderResponse> {
        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');
            await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
                `journal-order-mutation:${mutation.mutationId}`,
            ]);
            const prior = await client.query<{
                entryDate: string;
                category: 'home' | 'work';
                outcome: JournalOrderResponse['outcome'];
            }>(
                `SELECT entry_date::text AS "entryDate", category, outcome
                 FROM public.journal_order_mutations WHERE mutation_id = $1`,
                [mutation.mutationId]
            );
            const entryDate = prior.rows[0]?.entryDate ?? mutation.entryDate;
            const category = prior.rows[0]?.category ?? mutation.category;
            await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
                `journal-order:${entryDate}:${category}`,
            ]);
            let outcome = prior.rows[0]?.outcome;
            if (!outcome) {
                const valid = await client.query<{ id: string }>(
                    `SELECT id FROM public.journal_entries
                     WHERE entry_date = $1 AND NOT deleted
                       AND (category = $2 OR ($2 = 'home' AND category = 'unclassified'))`,
                    [entryDate, category]
                );
                const ids = new Set(valid.rows.map((row) => row.id));
                outcome = mutation.orderedIds.every((id) => ids.has(id)) ? 'reordered' : 'kept';
                if (outcome === 'reordered') {
                    await client.query(
                        `INSERT INTO public.journal_day_orders (entry_date, category, ordered_ids)
                         VALUES ($1, $2, $3::uuid[])
                         ON CONFLICT (entry_date, category) DO UPDATE SET ordered_ids = EXCLUDED.ordered_ids`,
                        [entryDate, category, mutation.orderedIds]
                    );
                }
                await client.query(
                    `INSERT INTO public.journal_order_mutations (mutation_id, entry_date, category, outcome)
                     VALUES ($1, $2, $3, $4)`,
                    [mutation.mutationId, entryDate, category, outcome]
                );
            }
            const result = await client.query<{ orderedIds: string[] }>(
                `SELECT ordered_ids AS "orderedIds" FROM public.journal_day_orders
                 WHERE entry_date = $1 AND category = $2`,
                [entryDate, category]
            );
            await client.query('COMMIT');
            return { outcome, order: { entryDate, category, orderedIds: result.rows[0]?.orderedIds ?? [] } };
        } catch (error) {
            await client.query('ROLLBACK').catch(() => undefined);
            throw error;
        } finally {
            client.release();
        }
    }

    async applyJournal(mutation: JournalMutation): Promise<JournalMutationResponse> {
        let receipt: JournalReceipt;
        try {
            receipt = await this.journalTransaction(mutation);
        } catch (error) {
            if (!isDuplicateReceipt(error, 'journal_mutations_pkey')) throw error;
            const prior = await this.journalReceipt(this.pool, mutation.mutationId);
            if (!prior) throw error;
            receipt = prior;
        }
        const row = await this.pool.query<JournalRow>(
            `SELECT ${journalColumns} FROM public.journal_entries WHERE id = $1`,
            [receipt.id]
        );
        return { ...receipt, entry: row.rows[0] ? toJournalEntry(row.rows[0]) : null };
    }

    async listComments(): Promise<ServerJournalComment[]> {
        const result = await this.pool.query<CommentRow>(
            `SELECT ${commentColumns} FROM public.journal_comments ORDER BY created_at, id`
        );
        return result.rows.map(toComment);
    }

    async applyComment(mutation: JournalCommentMutation): Promise<JournalCommentMutationResponse> {
        let receipt: JournalCommentReceipt;
        try {
            receipt = await this.commentTransaction(mutation);
        } catch (error) {
            if (!isDuplicateReceipt(error, 'journal_comment_mutations_pkey')) throw error;
            const prior = await this.commentReceipt(this.pool, mutation.mutationId);
            if (!prior) throw error;
            receipt = prior;
        }
        const row = await this.pool.query<CommentRow>(
            `SELECT ${commentColumns} FROM public.journal_comments WHERE id = $1`,
            [receipt.id]
        );
        return { ...receipt, comment: row.rows[0] ? toComment(row.rows[0]) : null };
    }

    private async commentReceipt(db: Pool | PoolClient, mutationId: string): Promise<JournalCommentReceipt | null> {
        const result = await db.query<{
            outcome: JournalCommentReceipt['outcome'];
            comment_id: string;
            result_version: number;
        }>(
            `SELECT outcome, comment_id, result_version
             FROM public.journal_comment_mutations WHERE mutation_id = $1`,
            [mutationId]
        );
        const row = result.rows[0];
        return row ? { outcome: row.outcome, id: row.comment_id, resultVersion: row.result_version } : null;
    }

    private async writeComment(client: PoolClient, mutation: JournalCommentMutation): Promise<JournalCommentReceipt> {
        const current = (
            await client.query<CommentRow>(
                `SELECT ${commentColumns} FROM public.journal_comments WHERE id = $1 FOR UPDATE`,
                [mutation.id]
            )
        ).rows[0];
        if (mutation.kind === 'delete') {
            if (!current || current.deleted || current.version !== mutation.baseVersion)
                return { outcome: 'kept', id: mutation.id, resultVersion: current?.version ?? 0 };
            const deleted = await client.query<{ version: number }>(
                `UPDATE public.journal_comments
                 SET body = '', deleted = TRUE, updated_at = CURRENT_TIMESTAMP, version = version + 1
                 WHERE id = $1 RETURNING version`,
                [mutation.id]
            );
            return { outcome: 'deleted', id: mutation.id, resultVersion: deleted.rows[0].version };
        }
        const decision = resolveCommentSave(current ? toComment(current) : null, mutation);
        if (decision.outcome === 'overflow') throw new JournalOverflowError();
        if (!current) {
            await client.query(
                `INSERT INTO public.journal_comments (id, note_id, body, deleted, created_at, updated_at, version)
                 VALUES ($1, $2, $3, FALSE, $4, $4, 1)`,
                [mutation.id, mutation.noteId, decision.body, mutation.updatedAt]
            );
            return { outcome: 'created', id: mutation.id, resultVersion: 1 };
        }
        if (!decision.bump) return { outcome: decision.outcome, id: mutation.id, resultVersion: current.version };
        const updated = await client.query<{ version: number }>(
            `UPDATE public.journal_comments
             SET body = $2, deleted = FALSE, updated_at = $3, version = version + 1,
                 note_id = CASE WHEN deleted THEN $4 ELSE note_id END,
                 created_at = CASE WHEN deleted THEN $3 ELSE created_at END
             WHERE id = $1 RETURNING version`,
            [mutation.id, decision.body, mutation.updatedAt, mutation.noteId]
        );
        return { outcome: decision.outcome, id: mutation.id, resultVersion: updated.rows[0].version };
    }

    private async commentTransaction(mutation: JournalCommentMutation): Promise<JournalCommentReceipt> {
        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');
            // One writer per comment before the receipt check: a concurrent retry then sees the first receipt,
            // and two devices cannot both insert a new comment id.
            await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`comment:${mutation.id}`]);
            const prior = await this.commentReceipt(client, mutation.mutationId);
            const receipt = prior ?? (await this.writeComment(client, mutation));
            if (!prior) {
                await client.query(
                    `INSERT INTO public.journal_comment_mutations (mutation_id, comment_id, outcome, result_version)
                     VALUES ($1, $2, $3, $4)`,
                    [mutation.mutationId, receipt.id, receipt.outcome, receipt.resultVersion]
                );
            }
            await client.query('COMMIT');
            return receipt;
        } catch (error) {
            await client.query('ROLLBACK').catch(() => undefined);
            throw error;
        } finally {
            client.release();
        }
    }

    async listGlobalNotes(): Promise<ServerGlobalNote[]> {
        const result = await this.pool.query<GlobalNoteRow>(
            `SELECT ${globalNoteColumns} FROM public.global_notes ORDER BY updated_at DESC, id`
        );
        return result.rows.map(toGlobalNote);
    }

    async applyGlobalNote(mutation: GlobalNoteMutation): Promise<GlobalNoteMutationResponse> {
        let receipt: GlobalNoteReceipt;
        try {
            receipt = await this.globalNoteTransaction(mutation);
        } catch (error) {
            if (!isDuplicateReceipt(error, 'global_note_mutations_pkey')) throw error;
            const prior = await this.globalNoteReceipt(this.pool, mutation.mutationId);
            if (!prior) throw error;
            receipt = prior;
        }
        const row = await this.pool.query<GlobalNoteRow>(
            `SELECT ${globalNoteColumns} FROM public.global_notes WHERE id = $1`,
            [receipt.id]
        );
        return { ...receipt, note: row.rows[0] ? toGlobalNote(row.rows[0]) : null };
    }

    private async globalNoteReceipt(db: Pool | PoolClient, mutationId: string): Promise<GlobalNoteReceipt | null> {
        const result = await db.query<{
            outcome: GlobalNoteReceipt['outcome'];
            note_id: string;
            result_version: number;
        }>(
            `SELECT outcome, note_id, result_version
             FROM public.global_note_mutations WHERE mutation_id = $1`,
            [mutationId]
        );
        const row = result.rows[0];
        return row ? { outcome: row.outcome, id: row.note_id, resultVersion: row.result_version } : null;
    }

    private async lockGlobalNote(client: PoolClient, id: string): Promise<GlobalNoteRow | null> {
        const result = await client.query<GlobalNoteRow>(
            `SELECT ${globalNoteColumns} FROM public.global_notes WHERE id = $1 FOR UPDATE`,
            [id]
        );
        return result.rows[0] ?? null;
    }

    private async writeGlobalNote(client: PoolClient, mutation: GlobalNoteMutation): Promise<GlobalNoteReceipt> {
        let current = await this.lockGlobalNote(client, mutation.id);
        if (mutation.kind === 'delete') {
            if (!current || current.deleted || current.version !== mutation.baseVersion)
                return { outcome: 'kept', id: mutation.id, resultVersion: current?.version ?? 0 };
            const deleted = await client.query<{ version: number }>(
                `UPDATE public.global_notes
                 SET body = '', tags = '{}', deleted = TRUE, updated_at = CURRENT_TIMESTAMP, version = version + 1
                 WHERE id = $1 RETURNING version`,
                [mutation.id]
            );
            return { outcome: 'deleted', id: mutation.id, resultVersion: deleted.rows[0].version };
        }
        const decision = resolveGlobalSave(current, mutation);
        if (decision.outcome === 'overflow') throw new JournalOverflowError();
        if (!current || current.deleted) {
            const inserted = await client.query<{ version: number }>(
                `INSERT INTO public.global_notes
                     (id, title, body, tags, deleted, created_at, updated_at, version)
                 VALUES ($1, $2, $3, $4, FALSE, COALESCE($5::timestamptz, $6), $6, 1)
                 ON CONFLICT (id) DO NOTHING RETURNING version`,
                [
                    mutation.id,
                    decision.title,
                    decision.body,
                    decision.tags,
                    current?.created_at.toISOString() ?? null,
                    mutation.updatedAt,
                ]
            );
            if (inserted.rows[0]) return { outcome: 'created', id: mutation.id, resultVersion: 1 };
            current = await this.lockGlobalNote(client, mutation.id);
        }
        if (!current) throw new Error('Global note disappeared during save.');
        const resolved = resolveGlobalSave(current, mutation);
        if (resolved.outcome === 'overflow') throw new JournalOverflowError();
        if (!resolved.bump) return { outcome: resolved.outcome, id: mutation.id, resultVersion: current.version };
        const updated = await client.query<{ version: number }>(
            `UPDATE public.global_notes
             SET title = $2, body = $3, tags = $4, deleted = FALSE,
                 updated_at = $5, version = version + 1
             WHERE id = $1 RETURNING version`,
            [mutation.id, resolved.title, resolved.body, resolved.tags, mutation.updatedAt]
        );
        return { outcome: resolved.outcome, id: mutation.id, resultVersion: updated.rows[0].version };
    }

    private async globalNoteTransaction(mutation: GlobalNoteMutation): Promise<GlobalNoteReceipt> {
        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');
            const prior = await this.globalNoteReceipt(client, mutation.mutationId);
            const receipt = prior ?? (await this.writeGlobalNote(client, mutation));
            if (!prior) {
                await client.query(
                    `INSERT INTO public.global_note_mutations (mutation_id, note_id, outcome, result_version)
                     VALUES ($1, $2, $3, $4)`,
                    [mutation.mutationId, receipt.id, receipt.outcome, receipt.resultVersion]
                );
            }
            await client.query('COMMIT');
            return receipt;
        } catch (error) {
            await client.query('ROLLBACK').catch(() => undefined);
            throw error;
        } finally {
            client.release();
        }
    }

    private async journalReceipt(db: Pool | PoolClient, mutationId: string): Promise<JournalReceipt | null> {
        const result = await db.query<{
            outcome: JournalReceipt['outcome'];
            note_id: string;
            entry_date: string;
            category: NoteCategory;
            result_version: number;
        }>(
            `SELECT outcome, note_id, entry_date::text AS entry_date, NULLIF(category, 'unclassified') AS category, result_version
             FROM public.journal_mutations WHERE mutation_id = $1`,
            [mutationId]
        );
        const row = result.rows[0];
        return row
            ? {
                  outcome: row.outcome,
                  id: row.note_id,
                  entryDate: row.entry_date,
                  category: row.category,
                  resultVersion: row.result_version,
              }
            : null;
    }

    private async lockEntry(client: PoolClient, id: string): Promise<(CurrentEntry & { entryDate: string }) | null> {
        const result = await client.query<CurrentEntry & { entryDate: string }>(
            `SELECT entry_date::text AS "entryDate", title, body, tags, NULLIF(category, 'unclassified') AS category,
                    deleted, version
             FROM public.journal_entries WHERE id = $1 FOR UPDATE`,
            [id]
        );
        return result.rows[0] ?? null;
    }

    /** Resolves an older client's mutation (no id) to the one note its day and section held. */
    private async legacyNote(
        client: PoolClient,
        mutation: JournalMutation
    ): Promise<{ id: string; category: NoteCategory }> {
        // Serialize legacy writers for one day so two first saves cannot both create a note.
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`journal:${mutation.entryDate}`]);
        const sameDay = (
            await client.query<Pick<ServerJournalEntry, 'id' | 'category' | 'deleted'> & { updatedAt: Date }>(
                `SELECT id, NULLIF(category, 'unclassified') AS category, deleted, updated_at AS "updatedAt"
                 FROM public.journal_entries WHERE entry_date = $1`,
                [mutation.entryDate]
            )
        ).rows.map((row) => ({ ...row, updatedAt: row.updatedAt.toISOString() }));
        const category = resolveJournalCategory(mutation.category, sameDay);
        const id = resolveLegacyNote(
            sameDay.filter((entry) => (entry.category ?? null) === category),
            () => randomUUID()
        );
        return { id, category };
    }

    private async writeJournal(client: PoolClient, mutation: JournalMutation): Promise<JournalReceipt> {
        let id = mutation.id;
        let category = mutation.category;
        if (id === undefined) ({ id, category } = await this.legacyNote(client, mutation));
        let current = await this.lockEntry(client, id);
        const entryDate = current?.entryDate ?? mutation.entryDate;
        if (mutation.kind === 'delete') {
            if (!current || current.deleted || current.version !== mutation.baseVersion)
                return {
                    outcome: 'kept',
                    id,
                    entryDate,
                    category: current?.category ?? category,
                    resultVersion: current?.version ?? 0,
                };
            const deleted = await client.query<{ version: number }>(
                `UPDATE public.journal_entries
                 SET title = '', body = '', tags = '{}', deleted = TRUE, updated_at = CURRENT_TIMESTAMP,
                     version = version + 1
                 WHERE id = $1 RETURNING version`,
                [id]
            );
            // A revived note returns to the main views instead of staying archived.
            await client.query("DELETE FROM public.item_archives WHERE item_kind = 'journal' AND item_id = $1", [id]);
            return {
                outcome: 'deleted',
                id,
                entryDate,
                category: current.category,
                resultVersion: deleted.rows[0].version,
            };
        }
        const save = { ...mutation, category: category ?? mutation.category };
        if (!current) {
            const decision = resolveSave(null, save);
            if (decision.outcome === 'overflow') throw new JournalOverflowError();
            const created = decision.category ?? null;
            const inserted = await client.query<{ version: number }>(
                `INSERT INTO public.journal_entries
                     (id, entry_date, title, body, tags, deleted, created_at, updated_at, version, category)
                 VALUES ($1, $2, $3, $4, $5, FALSE, $6, $6, 1, $7)
                 ON CONFLICT (id) DO NOTHING RETURNING version`,
                [
                    id,
                    entryDate,
                    decision.title,
                    decision.body,
                    decision.tags,
                    mutation.updatedAt,
                    created ?? 'unclassified',
                ]
            );
            if (inserted.rows[0]) return { outcome: 'created', id, entryDate, category: created, resultVersion: 1 };
            // Another device's first save for this note committed while this one waited; merge onto it.
            current = await this.lockEntry(client, id);
        }
        const decision = resolveSave(current, save);
        if (decision.outcome === 'overflow') throw new JournalOverflowError();
        if (!decision.bump || !current)
            return {
                outcome: decision.outcome,
                id,
                entryDate,
                category: current?.category ?? null,
                resultVersion: current?.version ?? 0,
            };
        const next = decision.category === undefined ? (current.category ?? null) : decision.category;
        const updated = await client.query<{ version: number }>(
            `UPDATE public.journal_entries
             SET title = $2, body = $3, tags = $4, category = $5, deleted = FALSE,
                 created_at = CASE WHEN deleted THEN $6 ELSE created_at END, updated_at = $6, version = version + 1
             WHERE id = $1 RETURNING version`,
            [id, decision.title, decision.body, decision.tags, next ?? 'unclassified', mutation.updatedAt]
        );
        return {
            outcome: decision.outcome,
            id,
            entryDate,
            category: next,
            resultVersion: updated.rows[0].version,
        };
    }
    private async journalTransaction(mutation: JournalMutation): Promise<JournalReceipt> {
        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');
            await client.query("SELECT pg_advisory_xact_lock(hashtext('the-workbench:companies'))");
            const prior = await this.journalReceipt(client, mutation.mutationId);
            const receipt = prior ?? (await this.writeJournal(client, mutation));
            if (!prior) {
                await client.query(
                    `INSERT INTO public.journal_mutations
                         (mutation_id, entry_date, outcome, result_version, category, note_id)
                     VALUES ($1, $2, $3, $4, $5, $6)`,
                    [
                        mutation.mutationId,
                        receipt.entryDate,
                        receipt.outcome,
                        receipt.resultVersion,
                        receipt.category ?? 'unclassified',
                        receipt.id,
                    ]
                );
            }
            await client.query('COMMIT');
            return receipt;
        } catch (error) {
            await client.query('ROLLBACK').catch(() => undefined);
            throw error;
        } finally {
            client.release();
        }
    }

    async listDisabledSolutions(): Promise<string[]> {
        const result = await this.pool.query<{ solution_id: string }>(
            'SELECT solution_id FROM public.disabled_solutions ORDER BY solution_id'
        );
        return result.rows.map((row) => row.solution_id);
    }

    async setSolutionDisabled(id: string, disabled: boolean): Promise<void> {
        await this.pool.query(
            disabled
                ? 'INSERT INTO public.disabled_solutions (solution_id) VALUES ($1) ON CONFLICT DO NOTHING'
                : 'DELETE FROM public.disabled_solutions WHERE solution_id = $1',
            [id]
        );
    }

    private async receipt(db: Pool | PoolClient, mutationId: string): Promise<MutationReceipt | null> {
        const result = await db.query<ReceiptRow>(
            'SELECT outcome, result_id, result_version FROM public.applied_mutations WHERE mutation_id = $1',
            [mutationId]
        );
        const row = result.rows[0];
        return row ? { outcome: row.outcome, resultId: row.result_id, resultVersion: row.result_version } : null;
    }

    private async insert(client: PoolClient, id: string, createdAt: string | null, fields: IdeaFields) {
        const inserted = await client.query<{ version: number }>(
            `INSERT INTO public.ideas
                 (id, title, body, tags, pinned, archived, solution, status, priority, created_at, updated_at, version)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, COALESCE($10::timestamptz, CURRENT_TIMESTAMP), $11, 1)
             ON CONFLICT (id) DO NOTHING RETURNING version`,
            [
                id,
                fields.title,
                fields.body,
                fields.tags,
                fields.pinned,
                fields.archived,
                fields.solution,
                fields.status,
                fields.priority,
                createdAt,
                fields.updatedAt,
            ]
        );
        if (inserted.rows[0]) return inserted.rows[0].version;
        const existing = await client.query<{ version: number }>('SELECT version FROM public.ideas WHERE id = $1', [
            id,
        ]);
        return existing.rows[0]?.version ?? 1;
    }

    private async write(client: PoolClient, mutation: Mutation): Promise<MutationReceipt> {
        if (mutation.kind === 'create') {
            const version = await this.insert(client, mutation.id, mutation.createdAt, mutation.fields);
            return { outcome: 'created', resultId: mutation.id, resultVersion: version };
        }
        if (mutation.kind === 'delete') {
            await client.query('DELETE FROM public.ideas WHERE id = $1', [mutation.id]);
            return { outcome: 'deleted', resultId: mutation.id, resultVersion: 0 };
        }
        const { fields } = mutation;
        // An update from a client that predates priority leaves the stored priority unchanged.
        const updated = await client.query<{ version: number }>(
            `UPDATE public.ideas
             SET title = $3, body = $4, tags = $5, pinned = $6, archived = $7, solution = $8, status = $9,
                 priority = COALESCE($11::text, priority), updated_at = $10, version = version + 1
             WHERE id = $1 AND version = $2 RETURNING version`,
            [
                mutation.id,
                mutation.baseVersion,
                fields.title,
                fields.body,
                fields.tags,
                fields.pinned,
                fields.archived,
                fields.solution,
                fields.status,
                fields.updatedAt,
                fields.priority ?? null,
            ]
        );
        if (updated.rows[0])
            return { outcome: 'updated', resultId: mutation.id, resultVersion: updated.rows[0].version };
        let priority = fields.priority;
        if (!priority) {
            const stored = await client.query<{ priority: IdeaFields['priority'] }>(
                'SELECT priority FROM public.ideas WHERE id = $1 FOR UPDATE',
                [mutation.id]
            );
            priority = stored.rows[0]?.priority ?? defaultPriority;
        }
        const version = await this.insert(client, mutation.copyId, null, {
            ...fields,
            priority,
            title: copyTitle(fields.title),
        });
        return { outcome: 'copied', resultId: mutation.copyId, resultVersion: version };
    }

    private async transaction(mutation: Mutation): Promise<MutationReceipt> {
        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');
            const prior = await this.receipt(client, mutation.mutationId);
            const receipt = prior ?? (await this.write(client, mutation));
            if (!prior) {
                await client.query(
                    `INSERT INTO public.applied_mutations (mutation_id, idea_id, outcome, result_id, result_version)
                     VALUES ($1, $2, $3, $4, $5)`,
                    [mutation.mutationId, mutation.id, receipt.outcome, receipt.resultId, receipt.resultVersion]
                );
            }
            await client.query('COMMIT');
            return receipt;
        } catch (error) {
            await client.query('ROLLBACK').catch(() => undefined);
            throw error;
        } finally {
            client.release();
        }
    }
}
