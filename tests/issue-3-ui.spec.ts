import { detailsField, expect, openNewEntry, openRail, rail, reader, saveEntry, test, titleField } from './fixtures';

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
    expect(childCircleLeft - parentCircleLeft).toBe(30);
    await expect(parent.locator(':scope > .contains-task-list')).toHaveCSS('margin-top', '5px');
});

test.describe('mobile topbar', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test('switches spaces from the topbar and hides the duplicate rail selector', async ({ page }) => {
        await page.goto('/notes');
        const activeSpace = page.locator('.wb-topbar .wb-mobile-space');
        await activeSpace.click();
        await page.getByRole('option', { name: 'Personal', exact: true }).click();
        await expect(activeSpace).toHaveAccessibleName('Space: Personal');
        const [menuIcon, spaceIcon, viewTitle] = await Promise.all([
            page.locator('.wb-mobile-menu svg').boundingBox(),
            activeSpace.locator('svg').first().boundingBox(),
            page.locator('.wb-view-title').boundingBox(),
        ]);
        if (!menuIcon || !spaceIcon || !viewTitle) throw new Error('Mobile topbar elements are missing.');
        const menuToSpaceGap = spaceIcon.x - (menuIcon.x + menuIcon.width);
        const spaceToTitleGap = viewTitle.x - (spaceIcon.x + spaceIcon.width);
        expect(Math.abs(menuToSpaceGap - spaceToTitleGap)).toBeLessThan(1);

        await activeSpace.click();
        await page.getByRole('option', { name: 'Professional', exact: true }).click();
        await expect(activeSpace).toHaveAccessibleName('Space: Professional');
        await openRail(page);
        await expect(rail(page).getByRole('button', { name: /^Space:/ })).toHaveCount(0);
    });
});
