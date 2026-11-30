import { describe, expect, it } from 'vitest';
import { continueMarkdownList, indentMarkdown, markdownIndentDepth } from './markdownIndent';

describe('Markdown indentation', () => {
    it('inserts spaces at the caret', () => {
        expect(indentMarkdown('ab', 1, 1, false)).toEqual({ value: 'a    b', start: 5, end: 5 });
    });

    it('indents selected lines without changing the next line at a newline boundary', () => {
        expect(indentMarkdown('one\ntwo\nthree', 0, 8, false)).toEqual({
            value: '    one\n    two\nthree',
            start: 4,
            end: 16,
        });
    });

    it('outdents partial spaces and legacy tabs while preserving selection', () => {
        expect(indentMarkdown('  one\n\ttwo', 0, 10, true)).toEqual({
            value: 'one\ntwo',
            start: 0,
            end: 7,
        });
        expect(indentMarkdown('    one', 2, 2, true)).toEqual({ value: 'one', start: 0, end: 0 });
    });

    it('indents the whole list item from anywhere on its line', () => {
        expect(indentMarkdown('- [ ] step', 8, 8, false)).toEqual({ value: '    - [ ] step', start: 12, end: 12 });
    });

    it('leaves unindented text unchanged', () => {
        expect(indentMarkdown('one', 2, 2, true)).toEqual({ value: 'one', start: 2, end: 2 });
    });

    it('counts indentation on the current line with tab stops', () => {
        expect(markdownIndentDepth('one\n    two', 8)).toBe(1);
        expect(markdownIndentDepth(' \t    two', 8)).toBe(2);
        expect(markdownIndentDepth('   two', 4)).toBe(0);
    });
});

describe('Markdown list continuation', () => {
    it('starts the next bullet with the same indent, and an unchecked step after a step', () => {
        expect(continueMarkdownList('    - one', 9, 9)).toEqual({ from: 9, to: 9, insert: '\n    - ', cursor: 16 });
        expect(continueMarkdownList('- [x] done', 10, 10)?.insert).toBe('\n- [ ] ');
    });

    it('numbers the next ordered item', () => {
        expect(continueMarkdownList('9. nine', 7, 7)?.insert).toBe('\n10. ');
    });

    it('clears an empty item to end the list', () => {
        expect(continueMarkdownList('- one\n- [ ] ', 12, 12)).toEqual({ from: 6, to: 12, insert: '', cursor: 6 });
    });

    it('keeps the default newline outside list text', () => {
        expect(continueMarkdownList('plain', 5, 5)).toBeNull();
        expect(continueMarkdownList('- one', 1, 1)).toBeNull();
        expect(continueMarkdownList('- one', 2, 5)).toBeNull();
    });
});
