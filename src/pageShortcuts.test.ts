import { afterEach, describe, expect, it, vi } from 'vitest';
import { shortcutRowDirection, shortcutView } from './pageShortcuts';
import { readSolutionFilter, SOLUTION_FILTER_STORAGE_KEY, writeSolutionFilter } from './ideas';
import { NOTE_FILTER_STORAGE_KEY, readNoteFilter, writeNoteFilter } from './journal';

const key = (value: string, extra: Partial<Parameters<typeof shortcutView>[0]> = {}) => ({
    key: value,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    repeat: false,
    defaultPrevented: false,
    target: { closest: () => null } as unknown as EventTarget,
    ...extra,
});
const noDialog = { querySelector: () => null } as unknown as Document;

describe('page shortcuts', () => {
    it('opens the requested view with E, S, N and T in either case', () => {
        expect(shortcutView(key('e'), noDialog)).toBe('everything');
        expect(shortcutView(key('E'), noDialog)).toBe('everything');
        expect(shortcutView(key('s'), noDialog)).toBe('ideas');
        expect(shortcutView(key('i'), noDialog)).toBeNull();
        expect(shortcutView(key('N'), noDialog)).toBe('daily');
        expect(shortcutView(key('t'), noDialog)).toBe('tasks');
        expect(shortcutView(key('x'), noDialog)).toBeNull();
    });

    it('ignores modifiers, repeats and handled keys', () => {
        for (const extra of [
            { ctrlKey: true },
            { metaKey: true },
            { altKey: true },
            { repeat: true },
            { defaultPrevented: true },
        ]) {
            expect(shortcutView(key('n', extra), noDialog)).toBeNull();
        }
    });

    it('ignores typing in fields and keys pressed while a dialog is open', () => {
        const field = {
            closest: (selector: string) => (selector.includes('textarea') ? {} : null),
        } as unknown as EventTarget;
        expect(shortcutView(key('t', { target: field }), noDialog)).toBeNull();
        const withDialog = { querySelector: () => ({}) } as unknown as Document;
        expect(shortcutView(key('t'), withDialog)).toBeNull();
    });

    it('moves rows with arrow keys, including held keys, without capturing editing or modified keys', () => {
        expect(shortcutRowDirection(key('ArrowUp'), noDialog)).toBe(-1);
        expect(shortcutRowDirection(key('ArrowDown', { repeat: true }), noDialog)).toBe(1);
        expect(shortcutRowDirection(key('ArrowLeft'), noDialog)).toBeNull();
        for (const extra of [
            { shiftKey: true },
            { ctrlKey: true },
            { altKey: true },
            { metaKey: true },
            { defaultPrevented: true },
            { target: { closest: () => ({}) } as unknown as EventTarget },
        ]) {
            expect(shortcutRowDirection(key('ArrowDown', extra), noDialog)).toBeNull();
        }
        const withDialog = { querySelector: () => ({}) } as unknown as Document;
        expect(shortcutRowDirection(key('ArrowDown'), withDialog)).toBeNull();
    });
});

describe('saved filters', () => {
    afterEach(() => vi.unstubAllGlobals());

    const storage = (values: Record<string, string> = {}) => {
        vi.stubGlobal('window', {
            localStorage: {
                getItem: (name: string) => values[name] ?? null,
                setItem: (name: string, value: string) => {
                    values[name] = value;
                },
            },
        });
        return values;
    };

    it('remembers the notes filter and falls back to Professional for unknown or retired values', () => {
        const values = storage();
        expect(readNoteFilter()).toBe('work');
        expect(writeNoteFilter('global')).toBeNull();
        expect(values[NOTE_FILTER_STORAGE_KEY]).toBe('global');
        expect(readNoteFilter()).toBe('global');
        for (const retired of ['all', 'unclassified', 'garbage']) {
            values[NOTE_FILTER_STORAGE_KEY] = retired;
            expect(readNoteFilter()).toBe('work');
        }
    });

    it('remembers the ideas solution filter', () => {
        const values = storage();
        expect(readSolutionFilter()).toBe('all');
        expect(writeSolutionFilter('ferry-tracker')).toBeNull();
        expect(values[SOLUTION_FILTER_STORAGE_KEY]).toBe('ferry-tracker');
        expect(readSolutionFilter()).toBe('ferry-tracker');
    });

    it('keeps working when browser storage is unavailable', () => {
        vi.stubGlobal('window', {
            localStorage: {
                getItem: () => {
                    throw new Error('blocked');
                },
                setItem: () => {
                    throw new Error('blocked');
                },
            },
        });
        expect(readNoteFilter()).toBe('work');
        expect(readSolutionFilter()).toBe('all');
        expect(writeNoteFilter('home')).toContain('could not be saved');
        expect(writeSolutionFilter('none')).toContain('could not be saved');
    });
});
