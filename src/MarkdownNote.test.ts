import { describe, expect, it } from 'vitest';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import type { Root } from 'mdast';
import { allowedMarkdownUrl, remarkNoteSections } from './MarkdownNote';

describe('allowedMarkdownUrl', () => {
    const image = '/api/images/3f2b8c1a-9d4e-4f6a-8b7c-1234567890ab.png';

    it('keeps stored local images for links and image sources', () => {
        expect(allowedMarkdownUrl(image, 'href')).toBe(image);
        expect(allowedMarkdownUrl(image, 'src')).toBe(image);
    });

    it('still blocks other relative and unsafe URLs', () => {
        expect(allowedMarkdownUrl('/api/images/..%2Fapp.ts', 'href')).toBe('');
        expect(allowedMarkdownUrl('javascript:alert(1)', 'href')).toBe('');
        expect(allowedMarkdownUrl('https://example.com/a.png', 'href')).toBe('https://example.com/a.png');
    });
});

describe('remarkNoteSections', () => {
    it('groups level-two sections and keeps link definitions at the root', async () => {
        const source = [
            'Intro text',
            '',
            '## First',
            'A [reference][target].',
            '',
            '## Second',
            '```md',
            '## Not a section',
            '```',
            '',
            '[target]: https://example.com',
        ].join('\n');
        const processor = unified().use(remarkParse).use(remarkNoteSections);
        const tree = (await processor.run(processor.parse(source))) as Root;
        const sections = tree.children.filter((node) => node.type === 'noteSection');

        expect(sections).toHaveLength(2);
        expect(tree.children.some((node) => node.type === 'paragraph')).toBe(true);
        expect(tree.children.some((node) => node.type === 'definition')).toBe(true);
        expect(sections[0]).toMatchObject({ type: 'noteSection', data: { hName: 'section' } });
        expect(sections[0].children[0]).toMatchObject({ type: 'heading', depth: 2 });
        expect(sections[1].children[0]).toMatchObject({ type: 'heading', depth: 2 });
        expect(sections[1].children[1]).toMatchObject({ type: 'code', value: '## Not a section' });
    });

    it('turns raw HTML into text nodes', async () => {
        const processor = unified().use(remarkParse).use(remarkNoteSections);
        const tree = (await processor.run(processor.parse('Before <script>alert(1)</script> after'))) as Root;

        expect(JSON.stringify(tree)).not.toContain('"type":"html"');
        expect(JSON.stringify(tree)).toContain('<script>');
        expect(JSON.stringify(tree)).toContain('alert(1)');
        expect(JSON.stringify(tree)).toContain('</script>');
    });
});
