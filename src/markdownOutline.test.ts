import { describe, expect, it } from 'vitest';
import { activeOutlineIndex, markdownOutline, plainHeadingText } from './markdownOutline';

describe('Markdown outline', () => {
    it('reads heading text as the page shows it', () => {
        expect(plainHeadingText('**Bold** `code` [docs](https://x.test)')).toBe('Bold code docs');
        expect(plainHeadingText('snake_case_name and _soft_')).toBe('snake_case_name and soft');
    });

    it('lists headings and bold-only lines with their offsets, skipping code blocks', () => {
        const text = '## Plan\n**Driver**\n- **not** a heading\n```\n## code\n```\n# Done #';
        expect(markdownOutline(text)).toEqual([
            { text: 'Plan', offset: 0, sub: false },
            { text: 'Driver', offset: 8, sub: true },
            { text: 'Done', offset: 55, sub: false },
        ]);
    });

    it('finds the section containing a position', () => {
        const items = markdownOutline('intro\n## A\ntext\n## B');
        expect(activeOutlineIndex(items, 2)).toBe(-1);
        expect(activeOutlineIndex(items, 13)).toBe(0);
        expect(activeOutlineIndex(items, 17)).toBe(1);
    });
});
