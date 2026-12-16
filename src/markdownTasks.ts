import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import type { Root, RootContent } from 'mdast';

// A task item's bullet, after any blockquote markers and indentation, followed by its [ ] or [x] box.
const taskMarker = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[( |x|X)\]/;
const skippedMarker = ' <!-- workbench:skipped -->';
const markdownParser = unified().use(remarkParse).use(remarkGfm);

export interface MarkdownTaskItem {
    start: number;
    end: number;
    text: string;
}

type MarkdownHeadingContext = {
    start: number;
    depth: number;
    markdown: string;
};

function taskHeadingContexts(body: string): Map<number, MarkdownHeadingContext[]> {
    const root = markdownParser.parse(body);
    const contexts = new Map<number, MarkdownHeadingContext[]>();

    const visit = (nodes: RootContent[], inherited: MarkdownHeadingContext[]) => {
        let headings = [...inherited];
        for (const node of nodes) {
            if (node.type === 'heading') {
                const start = node.position?.start.offset;
                const end = node.position?.end.offset;
                if (start === undefined || end === undefined)
                    throw new Error('Markdown heading has no source position.');
                const source = body.slice(start, end).split(/\r?\n/, 1)[0];
                const text = source
                    .replace(/^\s*(?:>[ \t]*)*/, '')
                    .trim()
                    .replace(/^#{1,6}[ \t]+/, '')
                    .replace(/[ \t]+#+[ \t]*$/, '');
                headings = headings.filter((heading) => heading.depth < node.depth);
                headings.push({ start, depth: node.depth, markdown: `${'#'.repeat(node.depth)} ${text}` });
                continue;
            }

            if (node.type === 'listItem' && typeof node.checked === 'boolean') {
                const offset = node.position?.start.offset;
                if (offset === undefined) throw new Error('Checklist item has no source position.');
                const start = body.lastIndexOf('\n', offset - 1) + 1;
                contexts.set(start, [...headings]);
            }

            if (node.type === 'blockquote' || node.type === 'list' || node.type === 'listItem') {
                visit(node.children, headings);
            }
        }
    };

    visit(root.children, []);
    return contexts;
}

export function markdownTaskItems(body: string): MarkdownTaskItem[] {
    const items: MarkdownTaskItem[] = [];
    const visit = (node: Root | RootContent) => {
        if (node.type === 'listItem' && typeof node.checked === 'boolean') {
            const offset = node.position?.start.offset;
            const end = node.position?.end.offset;
            if (offset === undefined || end === undefined) throw new Error('Checklist item has no source position.');
            const start = body.lastIndexOf('\n', offset - 1) + 1;
            const text = body.slice(start, end);
            const newlineLength = body.slice(end, end + 2) === '\r\n' ? 2 : body[end] === '\n' ? 1 : 0;
            items.push({ start, end: end + newlineLength, text });
        }
        if ('children' in node) node.children.forEach(visit);
    };
    visit(markdownParser.parse(body));
    return items;
}

export function splitMarkdownTasks(body: string, selected: MarkdownTaskItem[]) {
    const ordered = [...selected].sort((a, b) => a.start - b.start);
    if (ordered.some((item, index) => index > 0 && item.start < ordered[index - 1].end))
        throw new Error('Choose a parent checklist item or its nested items, not both.');
    let remaining = body;
    for (const item of [...ordered].reverse()) remaining = remaining.slice(0, item.start) + remaining.slice(item.end);
    const contexts = taskHeadingContexts(body);
    const lineEnding = body.includes('\r\n') ? '\r\n' : '\n';
    const movedParts: string[] = [];
    let previousContext = '';
    for (const { start, text } of ordered) {
        const headings = contexts.get(start) ?? [];
        const contextKey = headings.map((heading) => heading.start).join(',');
        if (contextKey !== previousContext) movedParts.push(...headings.map((heading) => heading.markdown));
        previousContext = contextKey;

        const prefix = /^([ \t]*(?:>[ \t]*)*)/.exec(text)?.[1] ?? '';
        movedParts.push(
            text
                .split('\n')
                .map((line) => (line.startsWith(prefix) ? line.slice(prefix.length) : line))
                .join('\n')
        );
    }
    const moved = movedParts.join(lineEnding);
    return { remaining, moved };
}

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

export type MarkdownTaskState = 'open' | 'complete' | 'skipped';

export function markdownTaskState(body: string, offset: number): MarkdownTaskState | null {
    if (offset < 0 || offset > body.length) return null;
    const lineStart = body.lastIndexOf('\n', offset - 1) + 1;
    const match = taskMarker.exec(body.slice(lineStart));
    if (!match) return null;
    if (body.startsWith(skippedMarker, lineStart + match[0].length)) return 'skipped';
    return match[2].toLowerCase() === 'x' ? 'complete' : 'open';
}

export function setMarkdownTaskState(body: string, offset: number, state: MarkdownTaskState): string | null {
    const lineStart = body.lastIndexOf('\n', offset - 1) + 1;
    if (offset < 0 || offset > body.length) return null;
    const match = taskMarker.exec(body.slice(lineStart));
    if (!match) return null;
    const end = lineStart + match[0].length;
    const suffix = body.startsWith(skippedMarker, end) ? end + skippedMarker.length : end;
    return (
        body.slice(0, lineStart) +
        match[1] +
        (state === 'complete' ? '[x]' : '[ ]') +
        (state === 'skipped' ? skippedMarker : '') +
        body.slice(suffix)
    );
}

export function countMarkdownTasks(body: string): { checked: number; total: number } {
    const counts = { checked: 0, total: 0 };
    const visit = (node: Root | RootContent) => {
        if (node.type === 'listItem' && typeof node.checked === 'boolean') {
            const offset = node.position?.start.offset;
            if (offset === undefined) throw new Error('Markdown checklist item has no source position.');
            const state = markdownTaskState(body, offset);
            if (state !== 'skipped') counts.total += 1;
            if (state === 'complete') counts.checked += 1;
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
        if (
            node.type === 'listItem' &&
            node.checked === false &&
            node.position?.start.offset !== undefined &&
            markdownTaskState(body, node.position.start.offset) !== 'skipped'
        ) {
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
            if (markdownTaskState(body, offset) !== 'skipped') offsets.push(offset);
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
