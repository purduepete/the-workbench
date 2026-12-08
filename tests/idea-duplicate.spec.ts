import {
    addTags,
    chooseOption,
    chooseSpace,
    closeDialog,
    detailsField,
    entryDialog,
    expect,
    openEntry,
    openEntryEditor,
    openNewEntry,
    reader,
    saveEntry,
    test,
    titleField,
} from './fixtures';
import type { Page } from './fixtures';

async function readerAction(page: Page, name: string) {
    await reader(page).getByRole('button', { name: 'More actions', exact: true }).click();
    await page.getByLabel('Reader actions').getByRole('button', { name, exact: true }).click();
}
async function expectReaderAction(page: Page, name: string) {
    const trigger = reader(page).getByRole('button', { name: 'More actions', exact: true });
    await trigger.click();
    await expect(page.getByLabel('Reader actions').getByRole('button', { name, exact: true })).toBeVisible();
    await trigger.click();
}

// On a phone an open reader covers the list and header, so close it before opening another row or the New button.
async function backToList(page: Page) {
    const back = reader(page).getByRole('button', { name: 'Back to list', exact: true });
    if (await back.isVisible()) await back.click();
}

for (const theme of ['midnight', 'light']) {
    test(`duplicate opens an independent solution draft in ${theme}`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.addInitScript((value) => localStorage.setItem('the-workbench.theme-preference', value), theme);
        await page.setViewportSize({ width: theme === 'light' ? 390 : 1280, height: 900 });
        await page.goto('/notes');
        // showRail checks the phone menu without waiting, so let the shell render first.
        await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible();
        await chooseSpace(page, 'Personal');
        const title = `Original ${theme}`;
        const body = '**Copy these details**\n\n- First item\n- Second item';
        const dialog = await openNewEntry(page, { view: 'Everything', kind: 'Solution' });
        await titleField(dialog).fill(title);
        await detailsField(dialog).fill(body);
        await addTags(dialog, 'copy', 'example');
        await chooseOption(dialog, 'Solution', 'Ferry Tracker');
        await chooseOption(dialog, 'Status', 'In progress');
        await saveEntry(page);

        await openEntry(page, title);
        await readerAction(page, 'Pin');
        await expectReaderAction(page, 'Unpin');
        await readerAction(page, 'Duplicate');
        const draft = entryDialog(page, 'New solution');
        await expect(draft).toBeVisible();
        await expect(titleField(draft)).toHaveValue(title);
        await expect(detailsField(draft)).toHaveValue(body);
        await expect(draft.getByRole('button', { name: 'Remove tag copy', exact: true })).toBeVisible();
        await expect(draft.getByRole('button', { name: 'Remove tag example', exact: true })).toBeVisible();
        await expect(draft.getByRole('button', { name: 'Solution: Ferry Tracker', exact: true })).toBeVisible();
        await expect(draft.getByRole('button', { name: 'Status: In progress', exact: true })).toBeVisible();
        await expect(draft.getByRole('button', { name: /^Delete/ })).toHaveCount(0);
        await closeDialog(draft);
        await expectReaderAction(page, 'Unpin');

        await readerAction(page, 'Duplicate');
        await expect(draft).toBeVisible();
        await titleField(draft).fill(`Copied ${theme}`);
        await saveEntry(page);
        await backToList(page);
        await openEntry(page, `Copied ${theme}`);
        await expectReaderAction(page, 'Pin');
        await backToList(page);
        await openEntry(page, title);
        await expectReaderAction(page, 'Unpin');

        await page.reload();
        const copyEditor = await openEntryEditor(page, `Copied ${theme}`);
        await expect(detailsField(copyEditor)).toHaveValue(body);
        await closeDialog(copyEditor);
        await backToList(page);
        const fresh = await openNewEntry(page, { view: 'Everything', kind: 'Solution' });
        await expect(titleField(fresh)).toHaveValue('');
        await closeDialog(fresh);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
}
