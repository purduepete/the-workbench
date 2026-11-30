import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Text fields keep their focus ring for mouse users, so only these selectors may skip the guard.
const allowed = new Set(['input:focus-visible', 'textarea:focus-visible']);
const reset = '.pointer-input :focus-visible:not(input, textarea)';

describe('Focus rings', () => {
    it('hide after mouse or touch input in every stylesheet rule', () => {
        const dir = join(process.cwd(), 'src');
        const unguarded: string[] = [];
        for (const file of readdirSync(dir).filter((name) => name.endsWith('.css'))) {
            const css = readFileSync(join(dir, file), 'utf8')
                .replace(/\/\*[\s\S]*?\*\//g, '')
                .replaceAll(reset, '');
            for (const match of css.matchAll(/[^\s,{}()]*:focus-visible(?!:not\(\.pointer-input \*\))/g)) {
                if (!allowed.has(match[0])) unguarded.push(`${file}: ${match[0]}`);
            }
        }
        expect(unguarded).toEqual([]);
    });
});
