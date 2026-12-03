import {
    chooseSpace,
    detailsField,
    expect,
    openNewEntry,
    openRail,
    rail,
    reader,
    saveEntry,
    test,
    titleField,
} from './fixtures';

test('Tab from a new task title focuses Details', async ({ page }) => {
    await page.goto('/notes');
    const dialog = await openNewEntry(page, { view: 'Tasks' });

    await titleField(dialog).press('Tab');

    await expect(detailsField(dialog)).toBeFocused();
});

test('nested task checklist items are smaller and spaced below their parent', async ({ page }) => {
    await page.goto('/notes');
    const dialog = await openNewEntry(page, { view: 'Tasks' });
    await titleField(dialog).fill('Nested checklist');
    await detailsField(dialog).fill('- [ ] Parent\n  - [ ] Child');
    await saveEntry(page);

    await page
        .locator('.wb-task-row')
        .filter({ hasText: 'Nested checklist' })
        .locator('.wb-task-select')
        .press('Enter');
    const items = reader(page).locator('.markdown-body li.task-list-item');
    await expect(items).toHaveCount(2);
    const parent = items.nth(0);
    const child = items.nth(1);
    const parentFontSize = Number.parseFloat(await parent.evaluate((item) => getComputedStyle(item).fontSize));
    const childFontSize = Number.parseFloat(await child.evaluate((item) => getComputedStyle(item).fontSize));
    const parentCircleLeft = await parent
        .locator(':scope > .markdown-task-checkbox')
        .evaluate((item) => item.getBoundingClientRect().left);
    const childCircleLeft = await child
        .locator(':scope > .markdown-task-checkbox')
        .evaluate((item) => item.getBoundingClientRect().left);

    expect(childFontSize).toBeLessThan(parentFontSize);
    expect(childCircleLeft).toBe(parentCircleLeft);
    await expect(parent.locator(':scope > .contains-task-list')).toHaveCSS('margin-top', '5px');
});

test('mobile topbar shows the active space icon while keeping the rail selector', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/notes');
    await chooseSpace(page, 'Home');
    const activeSpace = page.locator('.wb-topbar .wb-mobile-space');
    await expect(activeSpace).toHaveText('');
    await expect(activeSpace).toHaveAttribute('role', 'img');
    await expect(activeSpace).toHaveAttribute('aria-label', 'Active space: Home');

    await chooseSpace(page, 'Work');

    await expect(activeSpace).toHaveText('');
    await expect(activeSpace).toHaveAttribute('aria-label', 'Active space: Work');
    await openRail(page);
    await expect(rail(page).getByRole('button', { name: 'Space: Work' })).toBeVisible();
});
