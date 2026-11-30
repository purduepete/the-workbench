import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import type { Root, RootContent } from 'mdast';

// A task item's bullet, after any blockquote markers and indentation, followed by its [ ] or [x] box.
const taskMarker = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[( |x|X)\]/;
const markdownParser = unified().use(remarkParse).use(remarkGfm);

/**
 * Sets the checkbox of the Markdown task item that starts on the line containing `offset`.
 * Returns the new body, or null when that line is not a task item (the body changed underneath).
 */
export function setMarkdownTask(body: string, offset: number, checked: boolean): string | null {
    if (offset < 0 || offset > body.length) return null;
    const lineStart = body.lastIndexOf('\n', offset - 1) + 1;
    const match = taskMarker.exec(body.slice(lineStart));
    if (!match) return null;
    const box = lineStart + match[1].length + 1;
    return body.slice(0, box) + (checked ? 'x' : ' ') + body.slice(box + 1);
}

export function countMarkdownTasks(body: string): { checked: number; total: number } {
    const counts = { checked: 0, total: 0 };
    const visit = (node: Root | RootContent) => {
        if (node.type === 'listItem' && typeof node.checked === 'boolean') {
            counts.total += 1;
            if (node.checked) counts.checked += 1;
        }
        if ('children' in node) node.children.forEach(visit);
    };
    visit(markdownParser.parse(body));
    return counts;
}

export function firstUncheckedMarkdownTask(body: string): string {
    let result: string | undefined;
    const visit = (node: Root | RootContent) => {
        if (result !== undefined) return;
        if (node.type === 'listItem' && node.checked === false) {
            const paragraph = node.children.find((child) => child.type === 'paragraph');
            const start = paragraph?.position?.start.offset;
            const end = paragraph?.position?.end.offset;
            if (start !== undefined && end !== undefined) result = body.slice(start, end);
        }
        if ('children' in node) node.children.forEach(visit);
    };
    visit(markdownParser.parse(body));
    return result ?? '';
}

export function setAllMarkdownTasks(body: string, checked: boolean): string {
    const offsets: number[] = [];
    const visit = (node: Root | RootContent) => {
        if (node.type === 'listItem' && typeof node.checked === 'boolean' && node.checked !== checked) {
            const offset = node.position?.start.offset;
            if (offset === undefined) throw new Error('Markdown checklist item has no source position.');
            offsets.push(offset);
        }
        if ('children' in node) node.children.forEach(visit);
    };
    visit(markdownParser.parse(body));
    return offsets.reduceRight((result, offset) => {
        const next = setMarkdownTask(result, offset, checked);
        if (next === null) throw new Error('Markdown checklist item could not be updated.');
        return next;
    }, body);
}
