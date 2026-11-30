import { describe, expect, it } from 'vitest';
import { cleanPastedList, linkFromPaste } from './markdownPaste';

describe('Pasted lists', () => {
    it('turns bullets and tab indents into Markdown items', () => {
        expect(cleanPastedList('Plan:\r\n•\tFirst\r\n\t◦\tNested\r\n\t\t▪\tDeeper')).toBe(
            'Plan:\n- First\n    - Nested\n        - Deeper'
        );
    });

    it('uses the bullet shape for nesting when there is no indent', () => {
        expect(cleanPastedList('• One\n◦ Two\n▪ Three')).toBe('- One\n    - Two\n        - Three');
    });

    it('joins tab-separated numbers', () => {
        expect(cleanPastedList('1.\tStart\n\t2.\tNext')).toBe('1. Start\n    2. Next');
    });

    it('leaves text without pasted bullets alone', () => {
        expect(cleanPastedList('- already markdown\nplain')).toBeNull();
    });
});

describe('Pasted links', () => {
    it('links selected text to a pasted URL', () => {
        expect(linkFromPaste('the docs', ' https://example.com/a_(b) ')).toBe(
            '[the docs](https://example.com/a_%28b%29)'
        );
    });

    it('escapes backslashes and brackets in the selected text', () => {
        expect(linkFromPaste('C:\\dir\\', 'https://x.test/a')).toBe('[C:\\\\dir\\\\](https://x.test/a)');
        expect(linkFromPaste('[a]', 'https://x.test/a')).toBe('[\\[a\\]](https://x.test/a)');
    });

    it('keeps a normal paste without a single-line selection or a URL', () => {
        expect(linkFromPaste('', 'https://example.com')).toBeNull();
        expect(linkFromPaste('two\nlines', 'https://example.com')).toBeNull();
        expect(linkFromPaste('word', 'not a url')).toBeNull();
        expect(linkFromPaste('https://old.example', 'https://new.example')).toBeNull();
    });
});
