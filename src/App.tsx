import { useCallback, useRef, useState } from 'react';
import { worstStatus } from './SyncBadge';
import { useCommentsSync } from './useCommentsSync';
import { useCompanies } from './useCompanies';
import { useFirstLoad } from './useFirstLoad';
import { useGlobalNotesSync } from './useGlobalNotesSync';
import { useIdeasSync } from './useIdeasSync';
import { useJournalSync } from './useJournalSync';
import { useRoute } from './useRoute';
import { useSolutions } from './useSolutions';
import { useTasksSync } from './useTasksSync';
import { WorkbenchShell } from './WorkbenchShell';

export function App() {
    const sync = useIdeasSync();
    const journal = useJournalSync();
    const globalNotes = useGlobalNotesSync();
    const comments = useCommentsSync();
    const tasks = useTasksSync();
    const companies = useCompanies(tasks.ready && journal.ready, tasks.waiting + journal.waiting);
    const solutionsState = useSolutions();
    const [cachedAtEntry] = useState(sync.ready);
    // A ref, so Back right after Discard sees the cleared guard before App re-renders.
    const protectedDraft = useRef(false);
    const setProtectedDraft = useCallback((value: boolean) => {
        protectedDraft.current = value;
    }, []);
    const canNavigate = useCallback(() => !protectedDraft.current, []);
    const [route, navigate] = useRoute(canNavigate);
    const ideasReady = sync.ready && (cachedAtEntry || solutionsState.ready);
    const pageStatus = route.startsWith('/archive/')
        ? route.endsWith('/solutions')
            ? sync.status
            : 'synced'
        : route === '/tasks'
          ? tasks.status
          : route === '/notes'
            ? worstStatus(journal.status, globalNotes.status, comments.status)
            : sync.status;
    useFirstLoad(
        route.startsWith('/archive/')
            ? true
            : route === '/tasks'
              ? tasks.ready
              : route === '/notes'
                ? journal.ready && globalNotes.ready
                : ideasReady,
        pageStatus === 'offline' || pageStatus === 'paused'
    );
    return (
        <WorkbenchShell
            route={route}
            navigate={navigate}
            sync={sync}
            journal={journal}
            globalNotes={globalNotes}
            comments={comments}
            tasks={tasks}
            companies={companies}
            solutionsState={solutionsState}
            onDraftProtectionChange={setProtectedDraft}
        />
    );
}
