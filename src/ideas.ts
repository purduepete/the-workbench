import type { Idea, IdeaPriority, IdeaStatus, IdeaView } from './types';
import { statusForSolution } from '../shared/status';

const statusRank: Record<IdeaStatus, number> = { open: 0, 'in-progress': 1, done: 2, 'n/a': 3 };
const priorityRank: Record<IdeaPriority, number> = { high: 0, medium: 1, low: 2 };

/** Pinned first, then Open, In progress, Done and N/A, then High, Medium and Low, newest first. */
export function compareIdeas(a: Idea, b: Idea): number {
    return (
        Number(b.pinned) - Number(a.pinned) ||
        statusRank[statusForSolution(a.solution, a.status)] - statusRank[statusForSolution(b.solution, b.status)] ||
        (priorityRank[a.priority] ?? 0) - (priorityRank[b.priority] ?? 0) ||
        b.updatedAt.localeCompare(a.updatedAt) ||
        a.id.localeCompare(b.id)
    );
}

export const VIEW_STORAGE_KEY = 'the-workbench.view';

export function readIdeaView(): { view: IdeaView; error: string | null } {
    try {
        const saved = window.localStorage.getItem(VIEW_STORAGE_KEY);
        if (saved === 'pinned' || saved === 'archived' || saved === 'all') return { view: saved, error: null };
        return { view: 'all', error: null };
    } catch {
        return { view: 'all', error: 'Your selected view could not be restored from browser storage.' };
    }
}

export function writeIdeaView(view: IdeaView): string | null {
    try {
        window.localStorage.setItem(VIEW_STORAGE_KEY, view);
        return null;
    } catch {
        return 'Your view preference could not be saved. It will reset when you reopen this page.';
    }
}

/** 'all' shows every idea, 'none' only unlinked ideas, otherwise one solution id. */
export type SolutionFilter = 'all' | 'none' | (string & {});

export const SOLUTION_FILTER_STORAGE_KEY = 'the-workbench.solution-filter';

export function readSolutionFilter(): SolutionFilter {
    try {
        return window.localStorage.getItem(SOLUTION_FILTER_STORAGE_KEY)?.trim() || 'all';
    } catch {
        return 'all';
    }
}

export function writeSolutionFilter(filter: SolutionFilter): string | null {
    try {
        window.localStorage.setItem(SOLUTION_FILTER_STORAGE_KEY, filter);
        return null;
    } catch {
        return 'Your solution filter could not be saved. It will reset when you reopen this page.';
    }
}

export function filterIdeas(
    ideas: Idea[],
    view: IdeaView,
    query: string,
    selectedTag: string | null,
    solution: SolutionFilter = 'all'
): Idea[] {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return ideas
        .filter((idea) => {
            if (view === 'archived' ? !idea.archived : idea.archived) return false;
            if (view === 'pinned' && !idea.pinned) return false;
            if (solution !== 'all' && idea.solution !== (solution === 'none' ? null : solution)) return false;
            if (selectedTag && !idea.tags.some((tag) => tag.toLocaleLowerCase() === selectedTag.toLocaleLowerCase())) {
                return false;
            }
            if (!normalizedQuery) return true;
            return [idea.title, idea.body, ...idea.tags, idea.solution ?? ''].some((value) =>
                value.toLocaleLowerCase().includes(normalizedQuery)
            );
        })
        .sort(compareIdeas);
}

export function formatIdeaTimestamp(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Date unavailable';
    const pad = (part: number) => String(part).padStart(2, '0');
    return `${pad(date.getMonth() + 1)}/${pad(date.getDate())}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function parseTags(value: string, max = 12): string[] {
    const seen = new Set<string>();
    return value
        .split(',')
        .map((tag) => tag.trim())
        .filter((tag) => {
            const key = tag.toLocaleLowerCase();
            if (!tag || seen.has(key)) return false;
            seen.add(key);
            return true;
        })
        .slice(0, max);
}

/** The message for tags the server would reject, or null. Pass the parsed tags uncapped to count them all. */
export function tagProblem(tags: string[], limits: { maxTags: number; maxTagLength: number }): string | null {
    if (tags.some((tag) => tag.length > limits.maxTagLength))
        return `Tags can be up to ${limits.maxTagLength} characters.`;
    if (tags.length > limits.maxTags) return `Use up to ${limits.maxTags} tags.`;
    return null;
}
