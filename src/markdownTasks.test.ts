import { describe, expect, it } from 'vitest';
import {
    countMarkdownTasks,
    firstUncheckedMarkdownTask,
    markdownTaskItems,
    markdownTaskState,
    setAllMarkdownTasks,
    setMarkdownTask,
    setMarkdownTaskState,
    splitMarkdownTasks,
} from './markdownTasks';

describe('setMarkdownTask', () => {
    const body = [
        'Intro',
        '',
        '- [ ] Buy milk',
        '- [x] Call Sam',
        '  - [ ] Nested step',
        '1. [ ] Numbered',
        '> - [ ] Quoted',
    ].join('\n');
    const offsetOf = (text: string) => body.indexOf(text);

    it('ticks and clears only the chosen item', () => {
        const ticked = setMarkdownTask(body, offsetOf('- [ ] Buy'), true);
        expect(ticked?.split('\n')[2]).toBe('- [x] Buy milk');
        expect(ticked?.split('\n').filter((_line, index) => index !== 2)).toEqual(
            body.split('\n').filter((_line, index) => index !== 2)
        );
        expect(setMarkdownTask(body, offsetOf('- [x] Call'), false)?.split('\n')[3]).toBe('- [ ] Call Sam');
    });

    describe('skipped checklist steps', () => {
        it('cycles a step without changing the others and excludes skipped steps from progress', () => {
            const body = '- [ ] First\n- [ ] Second';
            const complete = setMarkdownTaskState(body, 0, 'complete')!;
            const skipped = setMarkdownTaskState(complete, 0, 'skipped')!;
            expect(markdownTaskState(skipped, 0)).toBe('skipped');
            expect(countMarkdownTasks(skipped)).toEqual({ checked: 0, total: 1 });
            expect(firstUncheckedMarkdownTask(skipped)).toBe('Second');
            expect(setAllMarkdownTasks(skipped, true)).toBe('- [ ] <!-- workbench:skipped --> First\n- [x] Second');
            expect(setMarkdownTaskState(skipped, 0, 'open')).toBe(body);
        });

        it('handles nested and quoted skipped steps without counting them', () => {
            const body = '> - [x] Parent\n>   - [ ] Child';
            const skipped = setMarkdownTaskState(body, body.indexOf('Child'), 'skipped')!;
            expect(countMarkdownTasks(skipped)).toEqual({ checked: 1, total: 1 });
            expect(setMarkdownTaskState(skipped, skipped.indexOf('Child'), 'open')).toBe(body);
        });
    });

    describe('splitMarkdownTasks', () => {
        it('moves a checked step with details and preserves the other steps', () => {
            const body = '- [ ] First\r\n- [x] Second\r\n  Extra details\r\n- [ ] Third';
            const items = markdownTaskItems(body);
            const result = splitMarkdownTasks(body, [items[1]]);
            expect(result.moved).toBe('- [x] Second\r\n  Extra details');
            expect(result.remaining).toBe('- [ ] First\r\n- [ ] Third');
        });

        it('copies the heading path for selected steps and leaves the source heading', () => {
            const body = '## Personal\n### Workflows\n- [ ] Keep\n- [x] Move';
            const items = markdownTaskItems(body);
            const result = splitMarkdownTasks(body, [items[1]]);
            expect(result.moved).toBe('## Personal\n### Workflows\n- [x] Move');
            expect(result.remaining).toBe('## Personal\n### Workflows\n- [ ] Keep\n');
        });

        it('writes one heading for selected steps in the same section', () => {
            const body = '## Personal\n- [ ] First\n- [ ] Second';
            const result = splitMarkdownTasks(body, markdownTaskItems(body));
            expect(result.moved.match(/^## Personal$/gm)).toHaveLength(1);
            expect(result.moved).toContain('- [ ] First');
            expect(result.moved).toContain('- [ ] Second');
            expect(result.remaining).toBe('## Personal\n');
        });

        it('keeps separate sections with duplicate titles distinct', () => {
            const body = '## Steps\n- [ ] First\n## Steps\n- [ ] Second';
            const result = splitMarkdownTasks(body, markdownTaskItems(body));
            expect(result.moved.match(/^## Steps$/gm)).toHaveLength(2);
            expect(result.moved.indexOf('- [ ] First')).toBeLessThan(result.moved.indexOf('- [ ] Second'));
        });

        it('ignores heading-like text inside a code fence', () => {
            const body = '```\n## Example\n```\n## Actual\n- [ ] Move';
            const result = splitMarkdownTasks(body, markdownTaskItems(body));
            expect(result.moved).toBe('## Actual\n- [ ] Move');
        });

        it('normalizes setext and quoted headings when moving steps', () => {
            const setext = 'Phase\n-----\n- [ ] Move';
            expect(splitMarkdownTasks(setext, markdownTaskItems(setext)).moved).toBe('## Phase\n- [ ] Move');

            const quoted = '> ## Quoted\n> - [ ] Move';
            expect(splitMarkdownTasks(quoted, markdownTaskItems(quoted)).moved).toBe('## Quoted\n- [ ] Move');
        });

        it('keeps headings inside a selected step without duplicating them', () => {
            const body = '## Plan\n- [ ] Parent\n  ### Detail\n  - [ ] Child';
            const items = markdownTaskItems(body);
            const moved = splitMarkdownTasks(body, [items[0]]).moved;
            expect(moved.match(/^\s*### Detail$/gm)).toHaveLength(1);
        });

        it('rejects selecting both a parent and its nested step', () => {
            const body = '- [ ] Parent\n  - [x] Child';
            expect(() => splitMarkdownTasks(body, markdownTaskItems(body))).toThrow();
        });
    });

    it('handles nested, numbered and quoted items from any offset on the line', () => {
        expect(setMarkdownTask(body, offsetOf('- [ ] Nested'), true)?.split('\n')[4]).toBe('  - [x] Nested step');
        expect(setMarkdownTask(body, offsetOf('Numbered'), true)?.split('\n')[5]).toBe('1. [x] Numbered');
        expect(setMarkdownTask(body, offsetOf('> - [ ]'), true)?.split('\n')[6]).toBe('> - [x] Quoted');
    });

    it('returns null when the line is not a task item', () => {
        expect(setMarkdownTask(body, 0, true)).toBeNull();
        expect(setMarkdownTask(body, body.length + 1, true)).toBeNull();
        expect(setMarkdownTask('- plain item', 0, true)).toBeNull();
    });
});
