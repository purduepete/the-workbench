import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { companyAssignmentSchema, companyStateSchema } from '../shared/companies';
import type { CompanyAction, CompanyAssignmentMutation, CompanyCategory } from '../shared/companies';
import type { SyncStatus } from './useIdeasSync';
import { syncFetch } from './syncFetch';
import { uuid } from './uuid';

const STORAGE_KEY = 'the-workbench.company-sync-v1';
const pendingSchema = z.object({
    mutation: companyAssignmentSchema,
    conflict: z.string().nullable(),
});
const savedSchema = z.object({ server: companyStateSchema.nullable(), outbox: z.array(pendingSchema) });
type Saved = z.infer<typeof savedSchema>;

const empty = (): Saved => ({ server: null, outbox: [] });
const key = (kind: 'task' | 'journal', id: string) => `${kind}:${id}`;

function readState(): { state: Saved; error: string | null } {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (!stored) return { state: empty(), error: null };
        const result = savedSchema.safeParse(JSON.parse(stored));
        if (!result.success)
            return { state: empty(), error: 'Saved company changes could not be read. They remain on this device.' };
        return { state: result.data, error: null };
    } catch {
        return { state: empty(), error: 'Saved company changes could not be read. They remain on this device.' };
    }
}

async function requestJson(response: Response): Promise<unknown> {
    if (!response.headers.get('content-type')?.includes('application/json'))
        throw new Error('The server did not return company data as JSON.');
    return response.json();
}

export function useCompanies(recordsReady: boolean, recordsWaiting: number) {
    const [initial] = useState(readState);
    const [state, setState] = useState(initial.state);
    const [error, setError] = useState<string | null>(initial.error);
    const [refreshing, setRefreshing] = useState(false);
    const stateRef = useRef(state);
    const recordsRef = useRef({ ready: recordsReady, waiting: recordsWaiting });
    useLayoutEffect(() => {
        recordsRef.current = { ready: recordsReady, waiting: recordsWaiting };
    }, [recordsReady, recordsWaiting]);
    const storageBlocked = useRef(Boolean(initial.error));
    const running = useRef(false);
    const rerun = useRef(false);

    const commit = useCallback((next: Saved): string | null => {
        if (storageBlocked.current)
            return 'Saved company changes are unreadable. Resolve storage before editing companies.';
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
            stateRef.current = next;
            setState(next);
            return null;
        } catch {
            const message = 'Company changes could not be saved on this device.';
            setError(message);
            return message;
        }
    }, []);

    const refresh = useCallback(async () => {
        if (!navigator.onLine || storageBlocked.current) return;
        if (running.current) {
            rerun.current = true;
            return;
        }
        running.current = true;
        setRefreshing(true);
        try {
            do {
                rerun.current = false;
                const response = await syncFetch('/api/companies');
                if (!response.ok) throw new Error(`Companies could not be loaded (HTTP ${response.status}).`);
                const parsed = companyStateSchema.safeParse(await requestJson(response));
                if (!parsed.success) throw new Error('The server returned invalid company data.');
                const stored = commit({ ...stateRef.current, server: parsed.data });
                if (stored) throw new Error(stored);
                if (recordsRef.current.ready && recordsRef.current.waiting === 0) {
                    const blocked = new Set<string>();
                    for (const pending of [...stateRef.current.outbox]) {
                        if (!recordsRef.current.ready || recordsRef.current.waiting !== 0) break;
                        const itemKey = key(pending.mutation.itemKind, pending.mutation.itemId);
                        if (pending.conflict) {
                            blocked.add(itemKey);
                            continue;
                        }
                        if (blocked.has(itemKey)) continue;
                        if (
                            !parsed.data.assignments.some(
                                (item) =>
                                    item.itemKind === pending.mutation.itemKind &&
                                    item.itemId === pending.mutation.itemId
                            )
                        ) {
                            const saveError = commit({
                                ...stateRef.current,
                                outbox: stateRef.current.outbox.map((item) =>
                                    item.mutation.mutationId === pending.mutation.mutationId
                                        ? { ...item, conflict: 'The task or note is not available on the server.' }
                                        : item
                                ),
                            });
                            if (saveError) throw new Error(saveError);
                            blocked.add(itemKey);
                            continue;
                        }
                        const result = await syncFetch('/api/companies/assignments', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(pending.mutation),
                        });
                        if (result.status === 409) {
                            const body = await requestJson(result);
                            const message =
                                typeof body === 'object' &&
                                body !== null &&
                                'error' in body &&
                                typeof body.error === 'string'
                                    ? body.error
                                    : 'The company assignment needs review.';
                            const saveError = commit({
                                ...stateRef.current,
                                outbox: stateRef.current.outbox.map((item) =>
                                    item.mutation.mutationId === pending.mutation.mutationId
                                        ? { ...item, conflict: message }
                                        : item
                                ),
                            });
                            if (saveError) throw new Error(saveError);
                            blocked.add(itemKey);
                            rerun.current = true;
                            continue;
                        }
                        if (!result.ok)
                            throw new Error(`Company assignment could not be synced (HTTP ${result.status}).`);
                        const reply = await requestJson(result);
                        if (
                            typeof reply !== 'object' ||
                            reply === null ||
                            !('outcome' in reply) ||
                            (reply.outcome !== 'updated' && reply.outcome !== 'kept')
                        )
                            throw new Error('The server returned an invalid company assignment result.');
                        const saveError = commit({
                            ...stateRef.current,
                            outbox: stateRef.current.outbox.filter(
                                (item) => item.mutation.mutationId !== pending.mutation.mutationId
                            ),
                        });
                        if (saveError) throw new Error(saveError);
                        rerun.current = true;
                    }
                }
            } while (rerun.current);
            setError(null);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : 'Company sync failed. Changes remain on this device.');
        } finally {
            running.current = false;
            setRefreshing(false);
        }
    }, [commit]);

    useEffect(() => {
        void refresh();
        const timer = window.setInterval(() => void refresh(), 30_000);
        const online = () => void refresh();
        const storage = (event: StorageEvent) => {
            if (event.key !== STORAGE_KEY) return;
            const next = readState();
            if (next.error) {
                storageBlocked.current = true;
                setError(next.error);
                return;
            }
            stateRef.current = next.state;
            setState(next.state);
            void refresh();
        };
        window.addEventListener('online', online);
        window.addEventListener('storage', storage);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener('online', online);
            window.removeEventListener('storage', storage);
        };
    }, [refresh]);

    useEffect(() => {
        if (recordsReady && recordsWaiting === 0 && state.outbox.some((item) => !item.conflict)) void refresh();
    }, [recordsReady, recordsWaiting, refresh, state.outbox]);

    const assignments = useMemo(() => {
        const result = new Map(
            (state.server?.assignments ?? []).map((item) => [key(item.itemKind, item.itemId), item.companyId])
        );
        for (const item of state.outbox)
            result.set(key(item.mutation.itemKind, item.mutation.itemId), item.mutation.companyId);
        return result;
    }, [state]);

    const assign = useCallback(
        (itemKind: 'task' | 'journal', itemId: string, companyId: string | null, expectedCompanyId: string | null) => {
            if (!stateRef.current.server)
                return { error: 'Company information is not available on this device.', mutationId: null };
            const mutation: CompanyAssignmentMutation = {
                mutationId: uuid(),
                itemKind,
                itemId,
                companyId,
                expectedCompanyId,
            };
            const saveError = commit({
                ...stateRef.current,
                outbox: [...stateRef.current.outbox, { mutation, conflict: null }],
            });
            return { error: saveError, mutationId: saveError ? null : mutation.mutationId };
        },
        [commit]
    );

    const manage = async (action: CompanyAction): Promise<string | null> => {
        if (!navigator.onLine) return 'Managing companies requires an internet connection.';
        try {
            const response = await syncFetch('/api/companies/mutations', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(action),
            });
            const body = await requestJson(response);
            if (!response.ok)
                return typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
                    ? body.error
                    : `Company change failed (HTTP ${response.status}).`;
            await refresh();
            return null;
        } catch (reason) {
            return reason instanceof Error ? reason.message : 'Company change failed.';
        }
    };

    const conflicts = state.outbox.filter((item) => item.conflict);
    const waiting = state.outbox.length;
    const status: SyncStatus =
        !navigator.onLine && waiting
            ? 'offline'
            : (error || conflicts.length) && waiting
              ? 'paused'
              : refreshing && waiting
                ? 'syncing'
                : waiting
                  ? 'waiting'
                  : 'synced';

    return {
        server: state.server,
        assignments,
        conflicts,
        waiting,
        status,
        refreshing,
        error,
        refresh,
        assign,
        manage,
        companyFor: (itemKind: 'task' | 'journal', itemId: string) => assignments.get(key(itemKind, itemId)) ?? null,
        defaultFor: (category: CompanyCategory) => state.server?.defaults[category] ?? null,
        discardConflict: (mutationId: string) =>
            commit({
                ...stateRef.current,
                outbox: stateRef.current.outbox.filter((item) => item.mutation.mutationId !== mutationId),
            }),
        retryConflict: (mutationId: string) => {
            const pending = stateRef.current.outbox.find((item) => item.mutation.mutationId === mutationId);
            if (!pending || !pending.conflict) return 'This company conflict is no longer available.';
            const current = stateRef.current.server?.assignments.find(
                (item) => item.itemKind === pending.mutation.itemKind && item.itemId === pending.mutation.itemId
            );
            if (!current) return 'The task or note is not available on the server.';
            return commit({
                ...stateRef.current,
                outbox: stateRef.current.outbox.map((item) =>
                    item.mutation.mutationId === mutationId
                        ? {
                              mutation: { ...item.mutation, mutationId: uuid(), expectedCompanyId: current.companyId },
                              conflict: null,
                          }
                        : item
                ),
            });
        },
    };
}
