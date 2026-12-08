import {
    chooseOption,
    closeDialog,
    closeRail,
    expect,
    openEntry,
    openEntryEditor,
    openManageSolutions,
    openNewEntry,
    openRail,
    openView,
    reader,
    rail,
    saveEntry,
    test,
    titleField,
} from './fixtures';
import type { Page } from './fixtures';

/** Solutions exist only in Personal, so each test starts in Personal. */
const startInHome = (page: Page) => page.addInitScript(() => localStorage.setItem('the-workbench.shell-space', 'home'));

/** Up to 900px wide the rail is off-canvas behind the navigation button. */
async function openManage(page: Page) {
    await openRail(page);
    await openManageSolutions(page);
}

for (const theme of ['midnight', 'light']) {
    test(`shows Status only when an idea has a solution in ${theme}`, async ({ page }) => {
        await startInHome(page);
        await page.addInitScript((value) => localStorage.setItem('the-workbench.theme-preference', value), theme);
        await page.goto('/ideas');
        await expect(page.locator('.local-badge')).toHaveText('Synced');
        const dialog = await openNewEntry(page);
        const status = dialog.getByRole('button', { name: /^Status: / });
        await expect(status).toHaveCount(0);

        await chooseOption(dialog, 'Solution', 'Ferry Tracker');
        await expect(status).toHaveAccessibleName('Status: Open');
        await chooseOption(dialog, 'Status', 'Done');
        await expect(status).toHaveAccessibleName('Status: Done');
        await chooseOption(dialog, 'Solution', 'No solution');
        await expect(status).toHaveCount(0);

        const title = `Unlinked idea ${theme}`;
        await titleField(dialog).fill(title);
        const saved = page.waitForResponse('**/api/mutations');
        await saveEntry(page);
        expect((await (await saved).json()).idea).toMatchObject({ title, solution: null, status: 'n/a' });
        await expect(page.getByRole('button', { name: `Edit ${title}`, exact: true })).toBeVisible();
        await openEntry(page, title);
        await expect(reader(page).locator('.wb-task-field', { hasText: 'Status' })).toContainText('N/A');

        await page.reload();
        const editor = await openEntryEditor(page, title);
        await expect(editor.getByRole('button', { name: /^Status: / })).toHaveCount(0);
        await chooseOption(editor, 'Solution', 'Ferry Tracker');
        await expect(editor.getByRole('button', { name: /^Status: / })).toHaveAccessibleName('Status: Open');
        await closeDialog(editor);
    });
}

test('links a solution with the keyboard, filters by it, and reads it from the API', async ({ page }) => {
    await startInHome(page);
    await page.goto('/ideas');
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    expect(await page.locator('select, datalist').count()).toBe(0);

    const dialog = await openNewEntry(page);
    await titleField(dialog).fill('Tide-aware arrival alerts');

    // Keyboard: open, move to the second solution in name order (Ferry Tracker, Solution Directory, Work Log), choose.
    const trigger = dialog.getByRole('button', { name: 'Solution: No solution' });
    await trigger.focus();
    await page.keyboard.press('ArrowDown');
    const listbox = page.getByRole('listbox', { name: 'Solution' });
    await expect(listbox).toBeVisible();
    const placed = { panel: await listbox.boundingBox(), trigger: await trigger.boundingBox() };
    const { panel: p, trigger: t } = placed;
    // Opens above or below the trigger, never on top of it.
    expect(p && t && (p.y >= t.y + t.height || p.y + p.height <= t.y)).toBe(true);
    await expect(listbox.getByRole('option')).toHaveText([
        'No solution',
        'Ferry Tracker',
        'Solution Directory',
        'Work Log',
    ]);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(listbox).toBeHidden();
    await expect(dialog.getByRole('button', { name: 'Solution: Ferry Tracker' })).toBeFocused();

    // Escape closes only the listbox and leaves the dialog open.
    await page.keyboard.press('Enter');
    await expect(listbox).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(listbox).toBeHidden();
    await expect(dialog).toBeVisible();

    await chooseOption(dialog, 'Status', 'In progress');
    await expect(dialog.getByRole('button', { name: 'Status: In progress' })).toBeVisible();
    const saved = page.waitForResponse('**/api/mutations');
    await saveEntry(page);
    await saved;

    const row = page.locator('.wb-list-row').filter({
        has: page.getByRole('button', { name: 'Edit Tide-aware arrival alerts', exact: true }),
    });
    await expect(row.locator('.pill-meta.idea')).toHaveText('Ferry Tracker');
    await openEntry(page, 'Tide-aware arrival alerts');
    await expect(reader(page).locator('.wb-task-field', { hasText: 'Status' })).toContainText('In progress');

    const fromApi = await page.request.get('/api/ideas?solution=ferry-tracker&status=in-progress');
    const { ideas } = (await fromApi.json()) as { ideas: { title: string }[] };
    expect(ideas.map((idea) => idea.title)).toContain('Tide-aware arrival alerts');

    // Mouse: an unlinked solution, then filter from the rail's solution groups.
    const second = await openNewEntry(page);
    await titleField(second).fill('Unlinked shower thought');
    await saveEntry(page);

    await openView(page, 'Unassigned');
    await expect(page.getByRole('button', { name: 'Edit Unlinked shower thought', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit Tide-aware arrival alerts', exact: true })).toBeHidden();

    await openView(page, 'Ferry Tracker');
    await expect(page.locator('.wb-view-title')).toHaveText('Ferry Tracker');
    await expect(rail(page).getByRole('button', { name: /^Ferry Tracker(\s|$)/ })).toHaveAttribute(
        'aria-current',
        'page'
    );
    await expect(page.getByRole('button', { name: 'Edit Tide-aware arrival alerts', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit Unlinked shower thought', exact: true })).toBeHidden();

    // A new solution started while filtered defaults to that solution.
    const fromFerry = await openNewEntry(page);
    await expect(fromFerry.getByRole('button', { name: 'Solution: Ferry Tracker' })).toBeVisible();
    await closeDialog(fromFerry);
});

for (const theme of ['midnight', 'light']) {
    test(`disables a solution for every device in ${theme}`, async ({ page, baseURL }) => {
        await startInHome(page);
        await page.addInitScript((value) => localStorage.setItem('the-workbench.theme-preference', value), theme);
        await page.goto('/ideas');
        await expect(page.locator('.local-badge')).toHaveText('Synced');

        // A solution linked before it is disabled keeps its link.
        const title = `Linked before disable ${theme}`;
        const dialog = await openNewEntry(page);
        await titleField(dialog).fill(title);
        await dialog.getByRole('button', { name: 'Solution: No solution' }).click();
        await page.getByRole('option', { name: 'Work Log' }).click();
        await saveEntry(page);

        try {
            await openManage(page);
            const manage = page.getByRole('dialog', { name: 'Manage solutions' });
            const workLog = manage.getByRole('checkbox', { name: 'Work Log' });
            await expect(workLog).toBeChecked();
            // Checkboxes use the theme accent rather than the browser default.
            expect(await workLog.evaluate((node) => getComputedStyle(node).accentColor)).not.toBe('auto');
            const saved = page.waitForResponse('**/api/solution-settings');
            await workLog.uncheck();
            expect((await saved).ok()).toBe(true);
            await expect(manage.getByText('2 of 3 enabled')).toBeVisible();
            await closeDialog(manage);
            await closeRail(page);
            await expect(manage).toBeHidden();

            // The picker drops the disabled solution.
            const picker = await openNewEntry(page);
            await picker.getByRole('button', { name: 'Solution: No solution' }).click();
            await expect(page.getByRole('listbox', { name: 'Solution' }).getByRole('option')).toHaveText([
                'No solution',
                'Ferry Tracker',
                'Solution Directory',
            ]);
            await page.keyboard.press('Escape');
            await closeDialog(picker);

            // The existing link stays: the rail keeps its group and the editor shows it by name.
            await expect(rail(page).getByRole('button', { name: /^Work Log(\s|$)/ })).toBeVisible();
            await openView(page, 'Work Log');
            const editor = await openEntryEditor(page, title);
            await expect(editor.getByRole('button', { name: 'Solution: Work Log' })).toBeVisible();
            await closeDialog(editor);

            // The setting comes from the server, so a fresh browser sees it too.
            const other = await page.context().browser()!.newPage();
            await other.addInitScript(() => localStorage.setItem('the-workbench.shell-space', 'home'));
            await other.goto(`${baseURL}/ideas`);
            await openManageSolutions(other);
            await expect(other.getByRole('checkbox', { name: 'Work Log' })).not.toBeChecked();
            await other.close();
        } finally {
            await page.request.post('/api/solution-settings', {
                data: { id: 'work-log', disabled: false },
                headers: { Origin: baseURL! },
            });
        }
    });
}

test('fits a phone screen with the solution picker and dialog fields', async ({ page }) => {
    await startInHome(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/ideas');
    await openManage(page);
    await expect(page.getByRole('checkbox', { name: 'Ferry Tracker' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await closeDialog(page.getByRole('dialog', { name: 'Manage solutions' }));
    await closeRail(page);

    const dialog = await openNewEntry(page);
    await dialog.getByRole('button', { name: /^Solution:/ }).click();
    const panel = page.getByRole('listbox', { name: 'Solution' });
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
    const trigger = await dialog.getByRole('button', { name: /^Solution:/ }).boundingBox();
    // The panel opens beside the trigger, never on top of it.
    expect(box && trigger && (box.y >= trigger.y + trigger.height || box.y + box.height <= trigger.y)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
});
