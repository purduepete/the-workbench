import { describe, expect, it } from 'vitest';
import { isDraftCurrent } from './entryDraft';

describe('Entry drafts', () => {
    it('offers a draft written against the entry version still saved', () => {
        expect(isDraftCurrent('2026-11-30T10:00:00.000Z', '2026-11-30T10:00:00.000Z')).toBe(true);
    });

    it('treats a draft as stale once the entry was saved again', () => {
        expect(isDraftCurrent('2026-11-30T10:00:00.000Z', '2026-11-30T10:05:00.000Z')).toBe(false);
    });

    it('keeps drafts for new entries and drafts without a recorded version', () => {
        expect(isDraftCurrent(undefined, '2026-11-30T10:00:00.000Z')).toBe(true);
        expect(isDraftCurrent('2026-11-30T10:00:00.000Z', undefined)).toBe(true);
    });
});
