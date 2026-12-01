import { chooseSpace, expect, openNewEntry, rail, test } from './fixtures';

test('the home page is Notes', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/notes$/);
    await expect(rail(page).getByRole('button', { name: /^Everything(\s|$)/ })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible();
});

test('S, N and T switch pages, but not while typing or in a dialog', async ({ page }) => {
    await page.goto('/notes');
    await chooseSpace(page, 'Home');
    await page.goto('/ideas');
    await expect(page.locator('.wb-view-title')).toHaveText('Solutions');
    await page.keyboard.press('n');
    await expect(page).toHaveURL(/\/notes$/);
    await page.keyboard.press('t');
    await expect(page).toHaveURL(/\/tasks$/);
    await page.keyboard.press('s');
    await expect(page).toHaveURL(/\/ideas$/);

    const search = page.getByRole('searchbox');
    await search.fill('');
    await search.press('t');
    await expect(search).toHaveValue('t');
    await expect(page).toHaveURL(/\/ideas$/);

    const dialog = await openNewEntry(page);
    await dialog.focus();
    await page.keyboard.press('n');
    await expect(page).toHaveURL(/\/ideas$/);
});

test('the space and the done-task filter are remembered after a reload', async ({ page }) => {
    await page.goto('/tasks');
    await chooseSpace(page, 'Home');
    await page.getByRole('button', { name: /^(Show( \d+)? done|Hide done)$/ }).click();
    await expect(page.getByRole('button', { name: 'Hide done', exact: true })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('button', { name: 'Hide done', exact: true })).toBeVisible();
    await expect(rail(page).getByRole('button', { name: /^Space: / })).toHaveAccessibleName('Space: Home');
});
