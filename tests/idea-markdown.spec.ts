import {
    chooseSpace,
    detailsField,
    expect,
    openEntry,
    openEntryEditor,
    openNewEntry,
    reader,
    saveEntry,
    test,
    titleField,
    closeDialog,
} from './fixtures';

const body = [
    '# A formatted idea',
    '',
    '**Important detail** and *a thought*.',
    '',
    '- First item',
    '- Second item',
    '',
    '3. Third step',
    '4. Fourth step',
    '',
    ...Array.from({ length: 10 }, (_, index) => `Paragraph ${index + 1} with extra context.\n`),
    '[Read the final reference](https://example.com/reference)',
    '',
    '<script>alert("unsafe")</script>',
].join('\n');

for (const theme of ['midnight', 'light']) {
    test(`solution Markdown saves, previews and renders in the reader in ${theme}`, async ({ page }) => {
        await page.addInitScript((theme) => localStorage.setItem('the-workbench.theme-preference', theme), theme);
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.goto('/notes');
        await chooseSpace(page, 'Personal');
        const title = `Markdown idea ${theme}`;
        const dialog = await openNewEntry(page, { view: 'Everything', kind: 'Solution' });
        await titleField(dialog).fill(title);
        await detailsField(dialog).fill(body);
        await expect(dialog.getByRole('button', { name: 'Markdown syntax help', exact: true })).toBeVisible();
        await dialog
            .getByRole('group', { name: 'Details mode', exact: true })
            .getByRole('button', { name: 'Preview', exact: true })
            .click();
        await expect(dialog.locator('.markdown-editor-preview strong')).toHaveText('Important detail');
        await expect(dialog.locator('.markdown-editor-preview ul li')).toHaveCount(2);
        await expect(dialog.locator('.markdown-editor-preview ol')).toHaveAttribute('start', '3');
        await saveEntry(page);

        await openEntry(page, title);
        const details = reader(page);
        await expect(details.locator('strong').first()).toHaveText('Important detail');
        await expect(details.locator('ul li')).toHaveCount(2);
        await expect(details.locator('ol')).toHaveAttribute('start', '3');
        await expect(details.getByRole('link', { name: 'Read the final reference' })).toHaveAttribute(
            'href',
            'https://example.com/reference'
        );
        await expect(details.locator('script')).toHaveCount(0);

        const editor = await openEntryEditor(page, title);
        await expect(detailsField(editor)).toHaveValue(body);
        await closeDialog(editor);
        await page.setViewportSize({ width: 390, height: 844 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
}
