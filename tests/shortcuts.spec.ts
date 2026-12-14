import { chooseSpace, expect, openEntry, openNewEntry, rail, reader, test } from './fixtures';

test('the home page is Notes', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/notes$/);
    await expect(rail(page).getByRole('button', { name: /^Everything(\s|$)/ })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible();
});

test('desktop navigation collapses to accessible icons and restores its width', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/notes');
    const navigation = rail(page);
    const width = await navigation.evaluate((element) => element.getBoundingClientRect().width);
    await navigation.getByRole('button', { name: 'Collapse navigation' }).click();
    await expect(navigation.getByRole('button', { name: /^Tasks(\s|$)/ })).toBeVisible();
    await expect(navigation.getByRole('button', { name: /^Space:/ })).toBeHidden();
    const expand = navigation.getByRole('button', { name: 'Expand navigation' });
    await expand.hover();
    const tooltip = page.locator('.wb-collapsed-rail-tooltip');
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toHaveText('Expand navigation');
    const bounds = await tooltip.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
    });
    const railRight = await navigation.evaluate((element) => element.getBoundingClientRect().right);
    expect(bounds.top).toBeGreaterThanOrEqual(0);
    expect(bounds.bottom).toBeLessThanOrEqual(900);
    expect(bounds.left).toBeGreaterThan(railRight);
    expect(bounds.right).toBeLessThanOrEqual(1280);
    await page.mouse.move(800, 700);
    await expand.focus();
    await expect(tooltip).toBeVisible();
    await navigation.getByRole('button', { name: 'Expand navigation' }).click();
    await expect(tooltip).toBeHidden();
    await expect(navigation.getByRole('button', { name: /^Space:/ })).toBeVisible();
    await expect(navigation).toHaveJSProperty('offsetWidth', width);
});

test('E, S, N and T select views, but not while typing or in a dialog', async ({ page }) => {
    await page.goto('/notes');
    await chooseSpace(page, 'Personal');
    await page.goto('/ideas');
    await expect(page.locator('.wb-view-title')).toHaveText('Solutions');
    await page.keyboard.press('n');
    await expect(page).toHaveURL(/\/notes$/);
    await expect(page.locator('.wb-view-title')).toHaveText('Daily Notes');
    await page.keyboard.press('e');
    await expect(page.locator('.wb-view-title')).toHaveText('Everything');
    await page.keyboard.press('n');
    await expect(page.locator('.wb-view-title')).toHaveText('Daily Notes');
    await page.keyboard.press('t');
    await expect(page).toHaveURL(/\/tasks$/);
    await page.keyboard.press('s');
    await expect(page).toHaveURL(/\/ideas$/);

    const search = page.getByRole('searchbox');
    await search.fill('');
    await search.press('t');
    await expect(search).toHaveValue('t');
    await search.press('e');
    await expect(search).toHaveValue('te');
    await expect(page).toHaveURL(/\/ideas$/);

    const dialog = await openNewEntry(page);
    await dialog.focus();
    await page.keyboard.press('n');
    await expect(page).toHaveURL(/\/ideas$/);
    await page.keyboard.press('e');
    await expect(page.locator('.wb-view-title')).toHaveText('Solutions');
});

test('the space and the done-task filter are remembered after a reload', async ({ page }) => {
    await page.goto('/tasks');
    await chooseSpace(page, 'Personal');
    await page
        .getByRole('button', { name: /^(Show( \d+)? done|Hide done)$/ })
        .filter({ visible: true })
        .click();
    await expect(page.getByRole('button', { name: 'Hide done', exact: true }).filter({ visible: true })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('button', { name: 'Hide done', exact: true }).filter({ visible: true })).toBeVisible();
    await expect(rail(page).getByRole('button', { name: /^Space: / })).toHaveAccessibleName('Space: Personal');
});

test('arrows select visible rows and update the reader without wrapping or interrupting editing', async ({ page }) => {
    await page.goto('/tasks');
    await chooseSpace(page, 'Personal');
    const prefix = `Arrow ${crypto.randomUUID().slice(0, 8)}`;
    for (let index = 0; index < 3; index++) {
        const response = await page.request.post('/api/tasks/mutations', {
            headers: { Origin: new URL(page.url()).origin },
            data: {
                kind: 'save',
                mutationId: crypto.randomUUID(),
                id: crypto.randomUUID(),
                taskDate: null,
                category: 'home',
                title: `${prefix} ${index}`,
                body: '',
                updatedAt: new Date().toISOString(),
            },
        });
        expect(response.ok()).toBe(true);
    }
    await page.reload();
    await page
        .getByRole('region', { name: 'No date', exact: true })
        .getByRole('button', { name: /^No date/ })
        .click();
    const search = page.getByRole('searchbox');
    await search.fill(prefix);
    const rows = page.locator('.wb-task-row');
    await expect(rows).toHaveCount(3);
    const titles = await rows.locator('.wb-list-edit-title').allTextContents();
    await rows.nth(0).locator('.wb-task-select').focus();
    await page.keyboard.press('Enter');
    await expect(rows.nth(0)).toHaveAttribute('data-selected');
    await page.keyboard.press('ArrowUp');
    await expect(rows.nth(0)).toHaveAttribute('data-selected');
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(1)).toHaveAttribute('data-selected');
    await expect(reader(page).getByRole('heading', { name: titles[1], exact: true })).toBeVisible();
    const appearance = () =>
        rows.nth(1).evaluate((row) => {
            const style = getComputedStyle(row);
            return { background: style.backgroundColor, lines: style.boxShadow };
        });
    const keyboardAppearance = await appearance();
    await openEntry(page, titles[0]);
    await openEntry(page, titles[1]);
    expect(await appearance()).toEqual(keyboardAppearance);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(2)).toHaveAttribute('data-selected');
    await page.keyboard.press('ArrowUp');
    await expect(rows.nth(1)).toHaveAttribute('data-selected');
    await search.focus();
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(1)).toHaveAttribute('data-selected');
    const dialog = await openNewEntry(page);
    await dialog.focus();
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(1)).toHaveAttribute('data-selected');
});
