import {
    closeDialog,
    detailsField,
    entryDialog,
    expect,
    openNewEntry,
    reader,
    saveEntry,
    test,
    titleField,
} from './fixtures';
import type { Locator, Page } from './fixtures';

const taskRow = (page: Page, title: string) =>
    page.locator('.wb-task-row').filter({ has: page.getByText(title, { exact: true }) });
// Scoped to the top bar: an empty list also shows its own "Show N done" button.
const doneToggle = (page: Page) =>
    page.locator('.wb-topbar-right').getByRole('button', { name: /^(Show|Hide) (\d+ )?done$/ });
async function openTask(page: Page, title: string) {
    await taskRow(page, title).locator('.wb-task-select').press('Enter');
    await expect(reader(page)).toBeVisible();
}
async function editTask(page: Page, title: string): Promise<Locator> {
    await openTask(page, title);
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    const dialog = entryDialog(page, 'Edit task');
    await expect(dialog).toBeVisible();
    return dialog;
}

const body = [
    '# A formatted task',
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
    '[Unsafe link](javascript:alert(1))',
].join('\n');

for (const theme of ['midnight', 'light']) {
    test(`task Markdown saves, previews and renders in the reader in ${theme}`, async ({ page }) => {
        await page.addInitScript((theme) => localStorage.setItem('the-workbench.theme-preference', theme), theme);
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.goto('/tasks');
        const dialog = await openNewEntry(page, { view: 'Tasks' });
        const title = `Markdown task ${theme}`;
        await titleField(dialog).fill(title);
        await detailsField(dialog).fill(body);
        await expect(dialog.getByRole('button', { name: 'Markdown syntax help', exact: true })).toBeVisible();
        await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
        await expect(dialog.locator('.markdown-editor-preview strong')).toHaveText('Important detail');
        await expect(dialog.locator('.markdown-editor-preview ul li')).toHaveCount(2);
        await expect(dialog.locator('.markdown-editor-preview ol')).toHaveAttribute('start', '3');
        await saveEntry(page);
        await expect(taskRow(page, title)).toBeVisible();

        await expect(taskRow(page, title).locator('.wb-cell-preview')).toHaveCount(0);
        await openTask(page, title);
        const panel = reader(page);
        await expect(panel.locator('.markdown-body strong')).toHaveText('Important detail');
        await expect(panel.locator('.markdown-body ul li')).toHaveCount(2);
        await expect(panel.locator('.markdown-body ol')).toHaveAttribute('start', '3');
        await expect(panel.getByText('Paragraph 10 with extra context.')).toBeVisible();
        await expect(panel.getByRole('link', { name: 'Read the final reference' })).toHaveAttribute(
            'href',
            'https://example.com/reference'
        );
        await expect(panel.locator('script, a[href^="javascript:"]')).toHaveCount(0);

        await taskRow(page, title)
            .getByRole('button', { name: `Complete ${title}`, exact: true })
            .click();
        await expect(taskRow(page, title)).toHaveCount(0);
        await doneToggle(page).click();
        await expect(taskRow(page, title)).toHaveAttribute('data-completed', 'true');
        await expect(page.locator('.local-badge')).toHaveText('Synced');
        await page.reload();
        await expect(taskRow(page, title)).toHaveAttribute('data-completed', 'true');
        const edit = await editTask(page, title);
        await expect(detailsField(edit)).toHaveValue(body);
        await closeDialog(edit);
    });
}

test.describe('touch task details', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

    test('tap opens the full formatted task in the reader', async ({ page }) => {
        await page.goto('/tasks');
        const dialog = await openNewEntry(page, { view: 'Tasks' });
        const title = 'Touch Markdown task';
        await titleField(dialog).fill(title);
        await detailsField(dialog).fill(body);
        await saveEntry(page);
        const select = taskRow(page, title).locator('.wb-task-select');
        const box = await select.boundingBox();
        if (!box) throw new Error('Task selection area is not visible.');
        await select.tap({ position: { x: box.width - 2, y: box.height / 2 } });
        const panel = reader(page);
        await expect(panel).toBeVisible();
        await expect(panel.locator('.markdown-body strong')).toHaveText('Important detail');
        await expect(panel.getByRole('link', { name: 'Read the final reference' })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
});
