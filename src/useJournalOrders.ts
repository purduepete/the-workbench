import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { journalDayOrderSchema, journalOrderMutationSchema, journalOrderResponseSchema } from '../shared/contracts';
import type { JournalDayOrder, JournalOrderMutation } from '../shared/contracts';
import type { SyncStatus } from './useIdeasSync';
import { syncFetch } from './syncFetch';
import { uuid } from './uuid';

const STORAGE_KEY = 'the-workbench.journal-orders';
type PendingOrder = JournalOrderMutation & { attempted: boolean };
type OrderState = { orders: JournalDayOrder[]; outbox: PendingOrder[] };
const emptyState = (): OrderState => ({ orders: [], outbox: [] });
const keyOf = (order: Pick<JournalDayOrder, 'entryDate' | 'category'>) => `${order.entryDate}:${order.category}`;

function readState(): { state: OrderState; error: string | null } {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (!saved) return { state: emptyState(), error: null };
        const value: unknown = JSON.parse(saved);
        if (!value || typeof value !== 'object' || !('orders' in value) || !('outbox' in value))
            throw new Error('Invalid saved note order.');
        const { orders, outbox } = value;
        if (
            !Array.isArray(orders) ||
            !Array.isArray(outbox) ||
            !orders.every((item) => journalDayOrderSchema.safeParse(item).success) ||
            !outbox.every((item) => {
                if (!item || typeof item !== 'object' || typeof item.attempted !== 'boolean') return false;
                const { attempted: _attempted, ...mutation } = item;
                return journalOrderMutationSchema.safeParse(mutation).success;
            })
        )
            throw new Error('Invalid saved note order.');
        return { state: { orders, outbox }, error: null };
    } catch {
        return { state: emptyState(), error: 'Saved note order could not be read. Check browser storage.' };
    }
}

export function useJournalOrders(notesReady: boolean) {
    const [initial] = useState(readState);
    const [state, setState] = useState(initial.state);
    const [error, setError] = useState<string | null>(initial.error);
    const [available, setAvailable] = useState(false);
    const [syncing, setSyncing] = useState(false);
    const stateRef = useRef(state);
    const running = useRef(false);
    const again = useRef(false);

    const commit = useCallback((next: OrderState): boolean => {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
            stateRef.current = next;
            setState(next);
            return true;
        } catch {
            setError('Note order could not be saved in this browser.');
            return false;
        }
    }, []);

    const sync = useCallback(async () => {
        if (initial.error || !notesReady || !navigator.onLine) return;
        if (running.current) {
            again.current = true;
            return;
        }
        running.current = true;
        setSyncing(true);
        let kept = false;
        try {
            do {
                again.current = false;
                while (stateRef.current.outbox.length) {
                    const pending = stateRef.current.outbox[0];
                    if (
                        !commit({
                            ...stateRef.current,
                            outbox: stateRef.current.outbox.map((item) =>
                                item.mutationId === pending.mutationId ? { ...item, attempted: true } : item
                            ),
                        })
                    )
                        return;
                    const { attempted: _attempted, ...mutation } = pending;
                    const response = await syncFetch('/api/journal/orders', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(mutation),
                    });
                    if (!response.ok) throw new Error(`Saving note order failed (HTTP ${response.status}).`);
                    const result = journalOrderResponseSchema.parse(await response.json());
                    const next = stateRef.current;
                    if (
                        !commit({
                            orders: [
                                ...next.orders.filter((order) => keyOf(order) !== keyOf(result.order)),
                                result.order,
                            ],
                            outbox: next.outbox.filter((item) => item.mutationId !== mutation.mutationId),
                        })
                    )
                        return;
                    if (result.outcome === 'kept') kept = true;
                }
                const response = await syncFetch('/api/journal/orders');
                if (!response.ok) throw new Error(`Loading note order failed (HTTP ${response.status}).`);
                const result = z
                    .object({ orders: z.array(journalDayOrderSchema) })
                    .strict()
                    .parse(await response.json());
                if (!commit({ ...stateRef.current, orders: result.orders })) return;
                setAvailable(true);
            } while (again.current || stateRef.current.outbox.length);
            setError(kept ? 'A note changed while reordering. Refresh and try again.' : null);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : 'Note order could not be synchronized.');
        } finally {
            running.current = false;
            setSyncing(false);
        }
    }, [commit, initial.error, notesReady]);

    useEffect(() => {
        void sync();
        const retry = () => void sync();
        const storage = (event: StorageEvent) => {
            if (event.key !== STORAGE_KEY) return;
            const next = readState();
            if (next.error) {
                setError(next.error);
                return;
            }
            stateRef.current = next.state;
            setState(next.state);
            if (next.state.outbox.length) retry();
        };
        const timer = window.setInterval(retry, 30_000);
        window.addEventListener('online', retry);
        window.addEventListener('storage', storage);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener('online', retry);
            window.removeEventListener('storage', storage);
        };
    }, [sync]);

    const orders = useMemo(() => {
        const byDay = new Map(state.orders.map((order) => [keyOf(order), order]));
        for (const order of state.outbox) byDay.set(keyOf(order), order);
        return byDay;
    }, [state]);

    const reorder = useCallback(
        (entryDate: string, category: 'home' | 'work', orderedIds: string[]) => {
            const mutation: PendingOrder = { mutationId: uuid(), entryDate, category, orderedIds, attempted: false };
            const current = stateRef.current;
            const outbox = current.outbox.filter((item) => item.attempted || keyOf(item) !== keyOf(mutation));
            if (commit({ ...current, outbox: [...outbox, mutation] })) {
                setError(null);
                void sync();
            }
        },
        [commit, sync]
    );

    const status: SyncStatus =
        !navigator.onLine && state.outbox.length
            ? 'offline'
            : error && state.outbox.length
              ? 'paused'
              : syncing && state.outbox.length
                ? 'syncing'
                : state.outbox.length
                  ? 'waiting'
                  : 'synced';
    return {
        orders,
        reorder,
        error,
        available,
        status,
        waiting: state.outbox.length,
        refresh: sync,
        clearError: () => setError(null),
    };
}
