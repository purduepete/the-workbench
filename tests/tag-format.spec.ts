import { addTags, chooseSpace, expect, openNewEntry, openView, saveEntry, test, titleField } from './fixtures';

for (const theme of ['midnight', 'light']) {
    test(`idea and note tags share formatting in ${theme}`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.addInitScript((theme) => localStorage.setItem('the-workbench.theme-preference', theme), theme);
        await page.goto('/notes');
        await chooseSpace(page, 'Personal');
        const idea = await openNewEntry(page, { view: 'Everything', kind: 'Solution' });
        await titleField(idea).fill(`Tag format ${theme} idea`);
        await addTags(idea, 'example');
        await saveEntry(page);
        const note = await openNewEntry(page, { view: 'Global Notes' });
        await titleField(note).fill(`Tag format ${theme} note`);
        await addTags(note, 'example');
        await saveEntry(page);
        await openView(page, 'Everything');

        const styles = [];
        for (const title of [`Tag format ${theme} idea`, `Tag format ${theme} note`]) {
            const tag = page
                .locator('.wb-list-row')
                .filter({ has: page.getByRole('button', { name: `Edit ${title}`, exact: true }) })
                .locator('.pill-meta', { hasText: 'example' });
            await expect(tag).toBeVisible();
            styles.push(
                await tag.evaluate((node) => {
                    const style = getComputedStyle(node);
                    return [
                        'fontSize',
                        'fontWeight',
                        'padding',
                        'border',
                        'borderRadius',
                        'color',
                        'backgroundColor',
                        'gap',
                        'height',
                    ].map((property) =>
                        style.getPropertyValue(property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`))
                    );
                })
            );
        }
        expect(styles[0]).toEqual(styles[1]);
    });
}
