export type OutlineItem = {
    text: string;
    /** Character offset of the start of the heading line. */
    offset: number;
    /** Lines that are only bold text sit under the Markdown headings. */
    sub: boolean;
};

/** Headings (`#` to `###`) and bold-only lines, skipping fenced code blocks. */
export function markdownOutline(value: string): OutlineItem[] {
    const items: OutlineItem[] = [];
    let offset = 0;
    let fenced = false;
    for (const line of value.split('\n')) {
        if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
        else if (!fenced) {
            const heading = /^#{1,3}\s+(.+?)\s*#*\s*$/.exec(line);
            const bold = /^\s*\*\*([^*]+?)\*\*:?\s*$/.exec(line);
            if (heading) items.push({ text: heading[1], offset, sub: false });
            else if (bold) items.push({ text: bold[1], offset, sub: true });
        }
        offset += line.length + 1;
    }
    return items;
}

/** The text a reader sees for Markdown heading source: links keep their label; emphasis and code marks go. */
export function plainHeadingText(markdown: string): string {
    return markdown
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\*+|`+|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
}

/** The item whose section contains the given position, or -1 before the first item. */
export function activeOutlineIndex(items: OutlineItem[], position: number) {
    let active = -1;
    for (const [index, item] of items.entries()) {
        if (item.offset > position) break;
        active = index;
    }
    return active;
}
