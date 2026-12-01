import { useState, useSyncExternalStore } from 'react';
import { ExternalLink, Github, Link2, Trash2 } from 'lucide-react';
import type { GithubIssueLink, ServerIdea } from '../shared/contracts';
import type { Idea } from './types';

interface IssueCandidate {
    number: number;
    title: string;
    url: string;
}

interface IssueResponse {
    error?: string;
    idea?: ServerIdea | null;
    githubIssue?: GithubIssueLink | null;
    candidates?: IssueCandidate[];
}

const REQUEST_MS = 30_000;

interface IssueActivity {
    busy: ReadonlySet<string>;
    candidates: ReadonlyMap<string, IssueCandidate[]>;
}

// Kept outside the menu, which unmounts when closed, so a request in flight still blocks the actions on reopening.
let activity: IssueActivity = { busy: new Set(), candidates: new Map() };
const listeners = new Set<() => void>();
const publish = (next: IssueActivity) => {
    activity = next;
    listeners.forEach((listener) => listener());
};

export const issueActivity = {
    get: () => activity,
    subscribe(listener: () => void) {
        listeners.add(listener);
        return () => void listeners.delete(listener);
    },
    setBusy(ideaId: string, busy: boolean) {
        const next = new Set(activity.busy);
        if (busy) next.add(ideaId);
        else next.delete(ideaId);
        publish({ ...activity, busy: next });
    },
    setCandidates(claimId: string, candidates: IssueCandidate[]) {
        publish({ ...activity, candidates: new Map(activity.candidates).set(claimId, candidates) });
    },
    reset() {
        publish({ busy: new Set(), candidates: new Map() });
    },
};

/** Why Create issue is unavailable, or null when it can run. Existing links are handled before this. */
export function createIssueBlocker(input: {
    idea: Idea;
    repository: string | null | undefined;
    serverVersion: number | undefined;
    pending: boolean;
    online: boolean;
    busy: boolean;
}): string | null {
    if (!input.idea.solution) return 'Choose a solution first.';
    if (!input.repository) return 'This solution has no GitHub repository.';
    if (input.pending) return 'Waiting for this entry to sync.';
    if (input.serverVersion === undefined) return 'This entry is not on the server yet.';
    if (!input.online) return 'Offline.';
    if (input.busy) return 'Working…';
    return null;
}

interface GithubIssueActionsProps {
    idea: Idea;
    repository: string | null | undefined;
    serverVersion: number | undefined;
    pending: boolean;
    mergeIdea: (idea: ServerIdea) => void;
    refresh: () => Promise<void>;
    onError: (message: string) => void;
    onDone: () => void;
}

/** Reader menu items for the GitHub issue filed from a solution entry. */
export function GithubIssueActions({
    idea,
    repository,
    serverVersion,
    pending,
    mergeIdea,
    refresh,
    onError,
    onDone,
}: GithubIssueActionsProps) {
    const { busy: busyIds, candidates: candidatesByClaim } = useSyncExternalStore(
        issueActivity.subscribe,
        issueActivity.get
    );
    const busy = busyIds.has(idea.id);
    const [number, setNumber] = useState('');
    const [confirmingClear, setConfirmingClear] = useState(false);
    const link = idea.githubIssue ?? null;
    const candidates = (link?.claimId && candidatesByClaim.get(link.claimId)) || [];

    const post = async (path: string, body: unknown): Promise<{ status: number; data: IssueResponse } | null> => {
        try {
            const response = await fetch(`/api/ideas/${encodeURIComponent(idea.id)}/github-issue${path}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(REQUEST_MS),
            });
            const data = (await response.json().catch(() => ({}))) as IssueResponse;
            if (data.idea) mergeIdea(data.idea);
            const claimId = data.githubIssue?.claimId;
            if (data.candidates && claimId) issueActivity.setCandidates(claimId, data.candidates);
            return { status: response.status, data };
        } catch {
            return null;
        }
    };

    const create = async () => {
        // Opened inside the click so the browser allows it; the address is set once the issue exists.
        const tab = window.open('', '_blank');
        if (tab) tab.opener = null;
        issueActivity.setBusy(idea.id, true);
        const result = await post('', { baseVersion: serverVersion ?? 1, repository: repository ?? '' });
        issueActivity.setBusy(idea.id, false);
        const url = result?.data.githubIssue?.state === 'linked' ? result.data.githubIssue.url : undefined;
        if (url && (result?.status === 200 || result?.status === 409)) {
            if (tab) tab.location.href = url;
            onDone();
            return;
        }
        tab?.close();
        if (!result) {
            onError('GitHub did not answer in time. Check the issue status before trying again.');
            void refresh();
        } else {
            onError(result.data.error ?? 'The issue could not be created.');
            if (result.data.githubIssue?.state !== 'uncertain') onDone();
        }
    };

    // Checks an existing claim without ever filing an issue, so it cannot duplicate one another tab cleared.
    const check = async () => {
        issueActivity.setBusy(idea.id, true);
        const result = await post('/status', {});
        issueActivity.setBusy(idea.id, false);
        const url = result?.data.githubIssue?.state === 'linked' ? result.data.githubIssue.url : undefined;
        if (url) {
            window.open(url, '_blank', 'noopener');
            onDone();
            return;
        }
        if (!result) onError('GitHub did not answer in time. Try again.');
        else if (result.data.githubIssue?.state === 'uncertain') return;
        else {
            if (result.data.error) onError(result.data.error);
            if (!result.data.githubIssue) onDone();
        }
    };

    const resolve = async (path: '/link' | '/clear', body: unknown) => {
        issueActivity.setBusy(idea.id, true);
        const result = await post(path, body);
        issueActivity.setBusy(idea.id, false);
        if (!result) {
            onError('GitHub did not answer in time. Try again.');
            return;
        }
        if (result.status >= 400) onError(result.data.error ?? 'The issue state could not be updated.');
        else onDone();
    };

    if (link?.state === 'linked' && link.url) {
        return (
            <a href={link.url} target="_blank" rel="noopener noreferrer" onClick={onDone}>
                <Github size={15} /> Open issue #{link.number}
            </a>
        );
    }

    if (link?.state === 'uncertain' && link.claimId) {
        const claimId = link.claimId;
        const parsed = Number(number);
        return (
            <div className="wb-issue-uncertain">
                <p>
                    GitHub never confirmed an issue for this entry in <strong>{link.repository}</strong>.
                </p>
                <a href={`https://github.com/${link.repository}/issues`} target="_blank" rel="noopener noreferrer">
                    <ExternalLink size={15} /> Open repository issues
                </a>
                {candidates.length > 0 && (
                    <ul>
                        {candidates.map((candidate) => (
                            <li key={candidate.number}>
                                <a href={candidate.url} target="_blank" rel="noopener noreferrer">
                                    #{candidate.number} {candidate.title}
                                </a>
                            </li>
                        ))}
                    </ul>
                )}
                <label>
                    Issue number
                    <input
                        inputMode="numeric"
                        value={number}
                        onChange={(event) => setNumber(event.target.value.replace(/\D/g, ''))}
                    />
                </label>
                <button
                    type="button"
                    disabled={busy || !navigator.onLine || !Number.isInteger(parsed) || parsed < 1}
                    onClick={() => void resolve('/link', { claimId, number: parsed })}
                >
                    <Link2 size={15} /> Link issue #{number || '…'}
                </button>
                <button
                    type="button"
                    disabled={busy || !navigator.onLine}
                    onClick={() => {
                        if (!confirmingClear) {
                            setConfirmingClear(true);
                            return;
                        }
                        void resolve('/clear', { claimId });
                    }}
                >
                    <Trash2 size={15} /> {confirmingClear ? 'Confirm clear' : 'Clear issue state'}
                </button>
            </div>
        );
    }

    if (link?.state === 'creating') {
        return (
            <>
                <button
                    type="button"
                    disabled={busy || !navigator.onLine}
                    onClick={() => void check()}
                    data-tooltip={link.repository}
                    data-tooltip-pos="left"
                >
                    <Github size={15} /> Check issue status
                </button>
                <span className="wb-menu-note">An issue may still be on its way to {link.repository}.</span>
            </>
        );
    }

    const blocker = createIssueBlocker({
        idea,
        repository,
        serverVersion,
        pending,
        online: navigator.onLine,
        busy,
    });
    return (
        <>
            <button
                type="button"
                disabled={blocker !== null}
                onClick={() => void create()}
                data-tooltip={repository ?? undefined}
                data-tooltip-pos="left"
            >
                <Github size={15} /> Create issue
            </button>
            {blocker && <span className="wb-menu-note">{blocker}</span>}
        </>
    );
}

/** The "Issue #N" link in the reader's meta line. */
export function IssueMetaLink({ link }: { link: GithubIssueLink | null | undefined }) {
    if (link?.state !== 'linked' || !link.url) return null;
    return (
        <>
            <span>·</span>
            <a className="wb-reader-issue" href={link.url} target="_blank" rel="noopener noreferrer">
                Issue #{link.number}
            </a>
        </>
    );
}
