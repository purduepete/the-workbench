const INDENT = '    ';
const bulletGlyphs = '•◦▪▫●○■□‣⁃∙·–—';
const pastedBullet = new RegExp(`^([\\t ]*)([${bulletGlyphs}]|o(?=\\t))[\\t ]+(.*)$`);
const pastedNumber = /^([\t ]*)(\d+[.)])\t+(.*)$/;
// Without indentation, some apps mark nesting only by the bullet shape.
const glyphLevel: Record<string, number> = { '◦': 1, '○': 1, o: 1, '▪': 2, '▫': 2, '■': 2, '□': 2 };

const indentLevel = (whitespace: string) => {
    let columns = 0;
    for (const char of whitespace) columns += char === '\t' ? 4 - (columns % 4) : 1;
    return Math.round(columns / 4);
};

/**
 * Converts lists pasted from Outlook, OneNote or web pages (`•`/`◦` bullets, tab-separated numbers, tab indents)
 * into Markdown list items. Returns null when the text has no such lines, so the paste stays as typed.
 */
export function cleanPastedList(text: string): string | null {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    let changed = false;
    const cleaned = lines.map((line) => {
        const bullet = pastedBullet.exec(line);
        if (bullet) {
            changed = true;
            const level = indentLevel(bullet[1]) || glyphLevel[bullet[2]] || 0;
            return `${INDENT.repeat(level)}- ${bullet[3].trim()}`;
        }
        const number = pastedNumber.exec(line);
        if (number) {
            changed = true;
            return `${INDENT.repeat(indentLevel(number[1]))}${number[2]} ${number[3].trim()}`;
        }
        return line;
    });
    return changed ? cleaned.join('\n') : null;
}

/** A Markdown link when a single URL is pasted over selected text on one line; otherwise null. */
export function linkFromPaste(selected: string, pasted: string): string | null {
    const url = pasted.trim();
    if (!selected.trim() || selected.includes('\n') || !/^https?:\/\/\S+$/i.test(url)) return null;
    if (/^https?:\/\//i.test(selected.trim())) return null;
    return `[${selected.replace(/[\\[\]]/g, '\\$&')}](${url.replace(/\(/g, '%28').replace(/\)/g, '%29')})`;
}
