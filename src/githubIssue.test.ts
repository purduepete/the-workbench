import { afterEach, describe, expect, it, vi } from 'vitest';
import { createIssueBlocker, issueActivity } from './GithubIssue';
import type { Idea } from './types';

const idea: Idea = {
    id: 'a',
    title: 'Entry',
    body: '',
    tags: [],
    createdAt: '2026-10-29T18:00:00.000Z',
    updatedAt: '2026-10-29T18:00:00.000Z',
    pinned: false,
    archived: false,
    solution: 'ferry-tracker',
    status: 'open',
    priority: 'high',
};

afterEach(() => issueActivity.reset());

describe('issue activity', () => {
    it('keeps busy state and candidates outside the menu, per idea and per claim', () => {
        const listener = vi.fn();
        const stop = issueActivity.subscribe(listener);
        issueActivity.setBusy('a', true);
        issueActivity.setCandidates('claim-1', [{ number: 9, title: 'T', url: 'https://github.com/o/r/issues/9' }]);
        expect(issueActivity.get().busy.has('a')).toBe(true);
        expect(issueActivity.get().busy.has('b')).toBe(false);
        expect(issueActivity.get().candidates.get('claim-1')).toHaveLength(1);
        expect(issueActivity.get().candidates.get('claim-2')).toBeUndefined();
        issueActivity.setBusy('a', false);
        expect(issueActivity.get().busy.has('a')).toBe(false);
        expect(issueActivity.get().candidates.get('claim-1')).toHaveLength(1);
        expect(listener).toHaveBeenCalledTimes(3);
        stop();
    });
});

describe('createIssueBlocker', () => {
    const ready = { idea, repository: 'o/r', serverVersion: 1, pending: false, online: true, busy: false };

    it('names the first reason Create issue is unavailable', () => {
        expect(createIssueBlocker(ready)).toBeNull();
        expect(createIssueBlocker({ ...ready, idea: { ...idea, solution: null } })).toMatch(/solution/);
        expect(createIssueBlocker({ ...ready, repository: null })).toMatch(/repository/);
        expect(createIssueBlocker({ ...ready, pending: true })).toMatch(/sync/);
        expect(createIssueBlocker({ ...ready, serverVersion: undefined })).toMatch(/server/);
        expect(createIssueBlocker({ ...ready, online: false })).toMatch(/Offline/);
        expect(createIssueBlocker({ ...ready, busy: true })).toBeTruthy();
    });
});
