import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ServerTask, TaskCategory, TaskMutation } from '../shared/tasks';
import {
    acknowledgeTask,
    isServerTask,
    isTaskMutationResponse,
    localTasks,
    markTaskAttempted,
    queueTaskMutation,
    readTasksState,
    syncedVersions,
    TASKS_STORAGE_KEY,
    writeTasksState,
} from './tasksSync';
import type { TasksState } from './tasksSync';
import type { SyncStatus } from './useIdeasSync';
import { syncFetch } from './syncFetch';
import { uuid } from './uuid';

export function useTasksSync() {
    const [initial] = useState(readTasksState);
    const [state, setState] = useState(initial.state);
    const [notice, setNotice] = useState(initial.error);
    // Connection and server failures; shown as sync status rather than a banner.
    const [syncError, setSyncError] = useState<string | null>(null);
    const [phase, setPhase] = useState<'idle' | 'syncing' | 'offline' | 'paused'>(() =>
        navigator.onLine ? 'idle' : 'offline'
    );
    const [ready, setReady] = useState(() => {
        try {
            return !initial.error && window.localStorage.getItem(TASKS_STORAGE_KEY) !== null;
        } catch {
            return false;
        }
    });
    const readyRef = useRef(ready);
    const stateRef = useRef(state);
    const running = useRef(false);
    const again = useRef(false);
    const retryNeeded = useRef(false);
    const commit = useCallback((next: TasksState) => {
        stateRef.current = next;
        setState(next);
        const error = writeTasksState(next);
        if (error) setNotice(error);
        return error;
    }, []);

    const sync = useCallback(async () => {
        if (!navigator.onLine) {
            retryNeeded.current = true;
            return;
        }
        if (running.current) {
            again.current = true;
            return;
        }
        running.current = true;
        setPhase('syncing');
        try {
            do {
                again.current = false;
                while (stateRef.current.outbox.length) {
                    const change = stateRef.current.outbox[0];
                    const storageError = commit(markTaskAttempted(stateRef.current, change.mutationId));
                    if (storageError) throw new Error(storageError);
                    const { attempted: _attempted, ...mutation } = change;
                    const response = await syncFetch('/api/tasks/mutations', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(mutation),
                    });
                    if (!response.ok)
                        throw new Error(
                            `Task change could not be synced (HTTP ${response.status}). Your change remains on this device.`
                        );
                    if (!response.headers.get('content-type')?.includes('application/json'))
                        throw new Error('Task sync did not return JSON.');
                    const result: unknown = await response.json();
                    if (!isTaskMutationResponse(result)) throw new Error('Task sync returned an invalid task list.');
                    commit(acknowledgeTask(stateRef.current, change.mutationId, result));
                    if (result.outcome === 'kept')
                        setNotice(
                            change.kind === 'split'
                                ? 'The original task changed. The move was not applied; review the saved recovery below.'
                                : 'This task was moved or removed on another device. The list was refreshed and your action was not applied.'
                        );
                }
                const response = await syncFetch('/api/tasks?includeDeleted=true');
                if (!response.ok) throw new Error(`Tasks could not be loaded (HTTP ${response.status}).`);
                if (!response.headers.get('content-type')?.includes('application/json'))
                    throw new Error('The server did not return tasks as JSON.');
                const result: unknown = await response.json();
                if (
                    typeof result !== 'object' ||
                    result === null ||
                    !('tasks' in result) ||
                    !Array.isArray(result.tasks) ||
                    !result.tasks.every(isServerTask)
                )
                    throw new Error('The server returned an invalid task list.');
                commit({ ...stateRef.current, server: result.tasks });
                readyRef.current = true;
                setReady(true);
            } while (again.current || stateRef.current.outbox.length);
            setPhase('idle');
            setSyncError(null);
            retryNeeded.current = false;
        } catch (error) {
            retryNeeded.current = true;
            setPhase(navigator.onLine ? 'paused' : 'offline');
            setSyncError(
                error instanceof Error ? error.message : 'Task sync failed. Your changes remain on this device.'
            );
        } finally {
            running.current = false;
        }
    }, [commit]);

    useEffect(() => {
        void sync();
        const retry = () => void sync();
        const offline = () => setPhase('offline');
        const visible = () => {
            if (document.visibilityState === 'visible') retry();
        };
        const storage = (event: StorageEvent) => {
            if (event.key !== TASKS_STORAGE_KEY) return;
            const next = readTasksState();
            if (next.error) {
                setNotice(next.error);
                return;
            }
            stateRef.current = next.state;
            setState(next.state);
            readyRef.current = true;
            setReady(true);
            retry();
        };
        const timer = window.setInterval(() => {
            if (!readyRef.current || stateRef.current.outbox.length || retryNeeded.current) retry();
        }, 30_000);
        window.addEventListener('online', retry);
        window.addEventListener('offline', offline);
        window.addEventListener('storage', storage);
        document.addEventListener('visibilitychange', visible);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener('online', retry);
            window.removeEventListener('offline', offline);
            window.removeEventListener('storage', storage);
            document.removeEventListener('visibilitychange', visible);
        };
    }, [sync]);

    const change = useCallback(
        (mutation: TaskMutation) => {
            const error = commit(queueTaskMutation(stateRef.current, mutation));
            if (!error) {
                readyRef.current = true;
                setReady(true);
                void sync();
            }
            return error;
        },
        [commit, sync]
    );
    const waiting = state.outbox.length;
    const status: SyncStatus =
        phase === 'offline'
            ? 'offline'
            : phase === 'paused'
              ? 'paused'
              : phase === 'syncing' && waiting > 0
                ? 'syncing'
                : waiting > 0
                  ? 'waiting'
                  : 'synced';
    const tasks = useMemo(() => localTasks(state), [state]);
    const versions = useMemo(() => syncedVersions(state), [state]);
    return {
        tasks,
        versions,
        ready,
        waiting,
        status,
        notice,
        syncError,
        conflicts: state.conflicts ?? [],
        discardConflict: (mutationId: string) =>
            commit({
                ...stateRef.current,
                conflicts: (stateRef.current.conflicts ?? []).filter((item) => item.mutationId !== mutationId),
            }),
        refreshing: phase === 'syncing',
        refresh: sync,
        clearNotice: () => setNotice(null),
        save: (value: { id: string; taskDate: string | null; category: TaskCategory; title: string; body: string }) => {
            const existing = localTasks(stateRef.current).find((task) => task.id === value.id);
            return change({
                kind: 'save',
                mutationId: uuid(),
                ...value,
                ...(existing && existing.taskDate !== value.taskDate ? { previousTaskDate: existing.taskDate } : {}),
                updatedAt: new Date().toISOString(),
            });
        },
        split: (value: {
            id: string;
            taskDate: string;
            category: TaskCategory;
            title: string;
            body: string;
            sourceId: string;
            sourceTaskDate: string | null;
            sourceNewTaskDate: string | null;
            sourceOriginalTitle: string;
            sourceTitle: string;
            sourceBody: string;
            sourceEditedBody: string;
            remainingBody: string;
        }) => change({ kind: 'split', mutationId: uuid(), ...value, updatedAt: new Date().toISOString() }),
        complete: (task: ServerTask, completed: boolean) =>
            change({
                kind: 'complete',
                mutationId: uuid(),
                id: task.id,
                taskDate: task.taskDate,
                completed,
                updatedAt: new Date().toISOString(),
            }),
        remove: (task: ServerTask) =>
            change({ kind: 'delete', mutationId: uuid(), id: task.id, taskDate: task.taskDate }),
        reorder: (taskDate: string | null, category: TaskCategory, orderedIds: string[]) =>
            change({ kind: 'reorder', mutationId: uuid(), taskDate, category, orderedIds }),
    };
}
