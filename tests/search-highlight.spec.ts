import { chooseSpace, detailsField, expect, openNewEntry, saveEntry, test, titleField } from './fixtures';
import type { Page } from './fixtures';

// Ranges in the list only; the reader highlights its own body separately.
const highlighted = (page: Page) =>
    page.evaluate(() =>
        [...(CSS.highlights.get('search-match') ?? [])]
            .filter((range) => range.startContainer.parentElement?.closest('.wb-list'))
            .map((range) => range.toString())
    );

test('search highlights matching text in solutions, notes and tasks and clears with the search', async ({ page }) => {
    const word = `Zephyr${crypto.randomUUID().slice(0, 6)}`;

    await page.goto('/notes');
    await chooseSpace(page, 'Personal');
    const idea = await openNewEntry(page, { view: 'Everything', kind: 'Solution' });
    await titleField(idea).fill(`${word} idea`);
    await detailsField(idea).fill(`Has **${word.toLowerCase()}** in bold.`);
    await saveEntry(page);
    await page.getByRole('button', { name: 'Previews', exact: true }).click();
    const search = page.getByRole('searchbox');
    await search.fill(word.toLowerCase());
    await expect.poll(() => highlighted(page)).toEqual([word, word.toLowerCase()]);
    await search.fill('');
    await expect.poll(() => highlighted(page)).toEqual([]);

    const note = await openNewEntry(page, { view: 'Global Notes' });
    await titleField(note).fill(`Note about ${word}`);
    await saveEntry(page);
    await page.getByRole('searchbox').fill(word);
    await expect.poll(() => highlighted(page)).toContain(word);

    const task = await openNewEntry(page, { view: 'Tasks' });
    await titleField(task).fill(`Task ${word}`);
    await saveEntry(page);
    await page.getByRole('searchbox').fill(word);
    await expect.poll(() => highlighted(page)).toEqual([word]);
});
