import {
    chooseSpace,
    detailsField,
    expect,
    openEntry,
    openNewEntry,
    reader,
    saveEntry,
    test,
    titleField,
} from './fixtures';
import type { Page } from './fixtures';

const body = ['Shopping', '', '- [ ] Buy milk', '- [x] Call Sam'].join('\n');

const taskRow = (page: Page, title: string) =>
    page.locator('.wb-task-row').filter({ has: page.locator('strong', { hasText: new RegExp(`^${title}$`) }) });

test('ticking a solution checklist item saves it, survives reload and stays read-only in preview', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/notes');
    await chooseSpace(page, 'Personal');
    const dialog = await openNewEntry(page, { view: 'Everything', kind: 'Solution' });
    await titleField(dialog).fill('Checklist idea');
    await detailsField(dialog).fill(body);
    await dialog
        .getByRole('group', { name: 'Details mode', exact: true })
        .getByRole('button', { name: 'Preview', exact: true })
        .click();
    await expect(dialog.getByRole('checkbox', { name: 'Buy milk', exact: true })).toBeDisabled();
    await saveEntry(page);

    await openEntry(page, 'Checklist idea');
    const milk = reader(page).getByRole('checkbox', { name: 'Buy milk', exact: true });
    const sam = reader(page).getByRole('checkbox', { name: 'Call Sam', exact: true });
    await expect(milk).not.toBeChecked();
    await expect(sam).toBeChecked();
    await expect(reader(page).locator('.task-list-item[data-checked="true"] .markdown-task-text')).toHaveCSS(
        'text-decoration-line',
        'line-through'
    );
    await milk.click();
    await expect(milk).toBeChecked();
    await sam.click();
    await expect(sam).not.toBeChecked();

    await expect
        .poll(async () => {
            const response = await page.request.get('/api/ideas');
            const { ideas } = (await response.json()) as { ideas: { title: string; body: string }[] };
            return ideas.find((idea) => idea.title === 'Checklist idea')?.body;
        })
        .toBe(['Shopping', '', '- [x] Buy milk', '- [ ] Call Sam'].join('\n'));
    await page.reload();
    await openEntry(page, 'Checklist idea');
    await expect(reader(page).getByRole('checkbox', { name: 'Buy milk', exact: true })).toBeChecked();
});

test('ticking a task checklist item saves the task details', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/notes');
    const dialog = await openNewEntry(page, { view: 'Tasks' });
    await titleField(dialog).fill('Checklist task');
    await detailsField(dialog).fill(body);
    await saveEntry(page);
    const row = taskRow(page, 'Checklist task');
    await row.locator('.wb-task-select').press('Enter');
    const milk = reader(page).getByRole('checkbox', { name: 'Buy milk', exact: true });
    await milk.click();
    await expect(milk).toBeChecked();
    // Ticking the last open step completes the task, and completed tasks are hidden by default.
    await expect(reader(page).locator('.wb-task-status')).toHaveText('Done');
    await expect(row).toBeHidden();

    await page.reload();
    await page
        .getByRole('button', { name: /^Show \d+ done$/ })
        .first()
        .click();
    await taskRow(page, 'Checklist task').locator('.wb-task-select').press('Enter');
    await expect(reader(page).getByRole('checkbox', { name: 'Buy milk', exact: true })).toBeChecked();
});

test('clicking task checkboxes in the reader keeps the task open, and completing it marks it done', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/notes');
    const dialog = await openNewEntry(page, { view: 'Tasks' });
    await titleField(dialog).fill('Long checklist task');
    const items = ['Gutters', 'Furnace filter', 'Smoke alarms', 'Paint fence', 'Rake leaves'];
    await detailsField(dialog).fill(items.map((item) => `- [ ] ${item}`).join('\n'));
    await saveEntry(page);
    const row = taskRow(page, 'Long checklist task');
    await row.locator('.wb-task-select').press('Enter');
    await expect(reader(page).getByRole('heading', { name: 'Long checklist task', exact: true })).toBeVisible();

    await reader(page).getByRole('checkbox', { name: 'Gutters', exact: true }).click();
    await expect(reader(page).getByRole('checkbox', { name: 'Gutters', exact: true })).toBeChecked();
    await expect(reader(page).getByRole('heading', { name: 'Long checklist task', exact: true })).toBeVisible();

    await row.getByRole('button', { name: 'Complete Long checklist task', exact: true }).click();
    await expect(reader(page).locator('.wb-task-status')).toHaveText('Done');
    await expect(reader(page).getByRole('heading', { name: 'Long checklist task', exact: true })).toBeVisible();
});

test('skipped steps stay struck out and excluded from progress after reload', async ({ page }) => {
    await page.goto('/notes');
    const dialog = await openNewEntry(page, { view: 'Tasks' });
    await titleField(dialog).fill('Skip checklist task');
    await detailsField(dialog).fill('- [ ] First\n- [x] Second\n- [ ] Third');
    await saveEntry(page);
    await openEntry(page, 'Skip checklist task');
    const first = reader(page).getByRole('checkbox', { name: 'First', exact: true });
    await first.click();
    await first.click();
    await expect(first).toHaveJSProperty('indeterminate', true);
    await expect(first.locator('..').locator('.markdown-task-text')).toHaveCSS('text-decoration-line', 'line-through');
    await expect(reader(page).locator('.wb-task-steps-count')).toHaveText('1 of 2');
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    await page.reload();
    await openEntry(page, 'Skip checklist task');
    await expect(reader(page).getByRole('checkbox', { name: 'First', exact: true })).toHaveJSProperty(
        'indeterminate',
        true
    );
    await reader(page).getByRole('checkbox', { name: 'First', exact: true }).click();
    await expect(reader(page).locator('.wb-task-steps-count')).toHaveText('1 of 3');
});
