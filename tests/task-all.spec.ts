import {
    chooseSpace,
    detailsField,
    expect,
    openNewEntry,
    openView,
    rail,
    test,
    titleField,
    workerOrigin,
} from './fixtures';
import type { Page } from './fixtures';
import type { ServerTask } from '../shared/tasks';

const taskRow = (page: Page, title: string) =>
    page.locator('.wb-task-row').filter({ has: page.getByText(title, { exact: true }) });

// The rail counts every task in a space, so tasks from an earlier theme run must not carry over.
test.beforeEach(async ({ request }) => {
    const response = await request.get('/api/tasks');
    const result = (await response.json()) as { tasks: ServerTask[] };
    for (const task of result.tasks.filter((value) => !value.deleted)) {
        const deleted = await request.post('/api/tasks/mutations', {
            headers: { Origin: workerOrigin() },
            data: { kind: 'delete', mutationId: crypto.randomUUID(), id: task.id, taskDate: task.taskDate },
        });
        expect(deleted.ok()).toBe(true);
    }
});

for (const theme of ['midnight', 'light']) {
    test(`Personal and Professional tasks stay in their own space and fit a phone in ${theme}`, async ({ page }) => {
        await page.addInitScript((theme) => {
            localStorage.setItem('the-workbench.theme-preference', theme);
        }, theme);
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto('/notes');
        for (const space of ['Professional', 'Personal'] as const) {
            const dialog = await openNewEntry(page, { space, view: 'Tasks' });
            await titleField(dialog).fill(`${space} space example ${theme}`);
            await detailsField(dialog).fill(
                Array.from({ length: 8 }, (_, index) => `Paragraph ${index + 1} with **formatted details**.`).join(
                    '\n\n'
                )
            );
            await dialog.getByRole('button', { name: 'Save', exact: true }).click();
            await expect(dialog).toBeHidden();
        }
        await expect(taskRow(page, `Personal space example ${theme}`)).toBeVisible();
        await expect(taskRow(page, `Professional space example ${theme}`)).toHaveCount(0);
        await expect(page.locator('.local-badge')).toHaveText('Synced');
        await page.reload();
        await expect(taskRow(page, `Personal space example ${theme}`)).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);

        await chooseSpace(page, 'Professional');
        await expect(taskRow(page, `Personal space example ${theme}`)).toHaveCount(0);
        await expect(taskRow(page, `Professional space example ${theme}`)).toBeVisible();
        await expect(rail(page).getByRole('button', { name: /^Tasks(\s|$)/ })).toContainText('1');

        await page.setViewportSize({ width: 1280, height: 900 });
        await chooseSpace(page, 'Personal');
        await expect(taskRow(page, `Professional space example ${theme}`)).toHaveCount(0);
        await openView(page, 'Tasks');
        await expect(taskRow(page, `Personal space example ${theme}`)).toBeVisible();
    });
}
