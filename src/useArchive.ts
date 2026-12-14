import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { archiveKey, archiveMutationSchema, archiveResultSchema, archiveStateSchema } from '../shared/archive';
import type { ArchiveItemKind, ArchiveMutation, ArchiveResult } from '../shared/archive';
import { syncFetch } from './syncFetch';
import { uuid } from './uuid';

const STORAGE_KEY = 'the-workbench.archive-v1';
const savedSchema = z.object({
    server: archiveStateSchema.nullable(),
    /** A request whose outcome is unknown. It is resent unchanged so the server applies it at most once. */
    pending: archiveMutationSchema.nullable(),
});
type Saved = z.infer<typeof savedSchema>;

export interface ArchiveTarget {
    itemKind: ArchiveItemKind;
    itemId: string;
    expectedVersion: number;
}

function readState(): Saved {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        const result = stored ? savedSchema.safeParse(JSON.parse(stored)) : null;
        return result?.success ? result.data : { server: null, pending: null };
    } catch {
        return { server: null, pending: null };
    }
}

async function requestJson(response: Response): Promise<unknown> {
    if (!response.headers.get('content-type')?.includes('application/json'))
        throw new Error('The server did not return archive data as JSON.');
    return response.json();
}

export function useArchive() {
    const [state, setState] = useState(readState);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const stateRef = useRef(state);
    const generation = useRef(0);

    const commit = useCallback((next: Saved) => {
        stateRef.current = next;
        setState(next);
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
            // The server stays the source of truth; the cache only speeds up the next load.
        }
    }, []);

    const refresh = useCallback(async () => {
        if (!navigator.onLine) return;
        const run = ++generation.current;
        try {
            const response = await syncFetch('/api/archive');
            if (!response.ok) throw new Error(`Archived items could not be loaded (HTTP ${response.status}).`);
            const parsed = archiveStateSchema.safeParse(await requestJson(response));
            if (!parsed.success) throw new Error('The server returned invalid archive data.');
            // A write or newer refresh that started after this one owns the state.
            if (run !== generation.current) return;
            commit({ ...stateRef.current, server: parsed.data });
            setError(null);
        } catch (reason) {
            if (run === generation.current)
                setError(reason instanceof Error ? reason.message : 'Archived items could not be loaded.');
        }
    }, [commit]);

    const send = useCallback(
        async (mutation: ArchiveMutation): Promise<{ result: ArchiveResult | null; error: string | null }> => {
            if (!navigator.onLine) return { result: null, error: 'Archiving requires an internet connection.' };
            generation.current++;
            commit({ ...stateRef.current, pending: mutation });
            setBusy(true);
            try {
                const response = await syncFetch('/api/archive/mutations', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(mutation),
                });
                const body = await requestJson(response);
                if (!response.ok) {
                    const message =
                        typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
                            ? body.error
                            : `The archive change failed (HTTP ${response.status}).`;
                    // The server rejected the request outright, so nothing was applied.
                    if (response.status >= 400 && response.status < 500) commit({ ...stateRef.current, pending: null });
                    return { result: null, error: message };
                }
                const parsed = archiveResultSchema.safeParse(body);
                if (!parsed.success) throw new Error('The server returned an invalid archive result.');
                generation.current++;
                commit({ server: parsed.data.state, pending: null });
                setError(null);
                return { result: parsed.data, error: null };
            } catch (reason) {
                return {
                    result: null,
                    error:
                        reason instanceof Error
                            ? `${reason.message} Retry to finish the archive change.`
                            : 'The archive change did not finish. Retry to finish it.',
                };
            } finally {
                setBusy(false);
            }
        },
        [commit]
    );

    const setArchived = useCallback(
        (items: ArchiveTarget[], archived: boolean) => send({ mutationId: uuid(), archived, items }),
        [send]
    );

    const retryPending = useCallback(() => {
        const pending = stateRef.current.pending;
        return pending ? send(pending) : Promise.resolve({ result: null, error: null });
    }, [send]);

    const discardPending = useCallback(() => commit({ ...stateRef.current, pending: null }), [commit]);

    useEffect(() => {
        void refresh();
        const timer = window.setInterval(() => void refresh(), 30_000);
        const online = () => void refresh();
        const storage = (event: StorageEvent) => {
            if (event.key !== STORAGE_KEY) return;
            const next = readState();
            stateRef.current = next;
            setState(next);
        };
        window.addEventListener('online', online);
        window.addEventListener('storage', storage);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener('online', online);
            window.removeEventListener('storage', storage);
        };
    }, [refresh]);

    const archivedKeys = useMemo(
        () => new Set((state.server?.items ?? []).map((item) => archiveKey(item.itemKind, item.itemId))),
        [state.server]
    );

    return {
        ready: state.server !== null,
        archivedKeys,
        isArchived: useCallback(
            (kind: ArchiveItemKind, id: string) => archivedKeys.has(archiveKey(kind, id)),
            [archivedKeys]
        ),
        pending: state.pending,
        busy,
        error,
        refresh,
        setArchived,
        retryPending,
        discardPending,
    };
}
