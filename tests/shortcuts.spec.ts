import { chooseSpace, expect, openEntry, openNewEntry, openView, rail, reader, test } from './fixtures';

test('the home page is Notes', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/notes$/);
    await expect(rail(page).getByRole('button', { name: /^Everything(\s|$)/ })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible();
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
    await openView(page, 'No date');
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
