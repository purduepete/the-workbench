import { closeDialog, expect, openNewEntry, openView, test } from './fixtures';
import type { Space, View } from './fixtures';

/** The unified editor opens from each kind of list: solutions (Personal only), tasks, daily notes and global notes. */
const editors: { name: string; view: View; space?: Space }[] = [
    { name: 'solution', view: 'Pinned', space: 'Personal' },
    { name: 'task', view: 'Tasks' },
    { name: 'daily note', view: 'Daily Notes' },
    { name: 'global note', view: 'Global Notes' },
];

test('desktop editors fill the window with a 16px margin, cap their width and resize from the bottom edge', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const editor of editors) {
        await page.goto('/notes');
        const dialog = await openNewEntry(page, editor);
        const normal = await dialog.boundingBox();
        if (!normal) throw new Error(`${editor.name} editor is missing.`);
        const viewport = await page.evaluate(() => ({
            width: document.documentElement.clientWidth,
            height: window.innerHeight,
        }));
        // The page keeps a stable scrollbar gutter (up to 16px) on the right; the editor fills the rest.
        expect(normal.width).toBeGreaterThanOrEqual(viewport.width - 32 - 16);
        expect(normal.width).toBeLessThanOrEqual(viewport.width - 32);
        expect(normal.height).toBeCloseTo(viewport.height - 32, 0);
        expect(normal.y).toBeCloseTo(16, 0);

        // On a very wide screen the editor stops at 1750px and stays centered.
        await page.setViewportSize({ width: 2400, height: 900 });
        const wide = await dialog.boundingBox();
        const wideWidth = await page.evaluate(() => document.documentElement.clientWidth);
        if (!wide) throw new Error(`${editor.name} editor is missing.`);
        expect(wide.width).toBeCloseTo(1750, 0);
        expect(Math.abs(wide.x + wide.width / 2 - wideWidth / 2)).toBeLessThanOrEqual(9);
        await page.setViewportSize({ width: 1440, height: 900 });

        const handle = dialog.getByRole('separator', { name: 'Resize editor height', exact: true });
        await handle.focus();
        await handle.press('Home');
        await expect(handle).toHaveAttribute('aria-valuenow', '360');
        await expect.poll(async () => (await dialog.boundingBox())?.height).toBeCloseTo(360, 0);
        await handle.press('End');
        await expect(handle).not.toHaveAttribute('aria-valuenow');
        await expect.poll(async () => (await dialog.boundingBox())?.height).toBeCloseTo(viewport.height - 32, 0);
        await closeDialog(dialog);
    }
});

test.describe('phone editors', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

    test('fill the screen without a height handle and keep the close button', async ({ page }) => {
        await page.goto('/notes');
        // The phone rail is found only after the app mounts, so wait before opening it.
        await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible();
        await openView(page, 'Daily Notes');
        await page.getByRole('button', { name: 'New', exact: true }).tap();
        const dialog = page.getByRole('dialog');
        await expect(dialog.getByRole('separator', { name: 'Resize editor height', exact: true })).toBeHidden();
        await dialog.getByRole('button', { name: 'Close', exact: true }).tap();
        await expect(dialog).toHaveCount(0);
    });
});
