import { chooseSpace, closeDialog, expect, openNewEntry, openView, tagsField, test, titleField } from './fixtures';

test('only search fields and the editor title show placeholders', async ({ page }) => {
    await page.goto('/notes');
    for (const [space, view] of [
        ['Personal', 'Pinned'],
        ['Professional', 'Tasks'],
        ['Professional', 'Daily Notes'],
        ['Professional', 'Global'],
    ] as const) {
        await chooseSpace(page, space);
        await openView(page, view);
        await expect(page.getByRole('searchbox')).toHaveAttribute('placeholder', /Search/);
        const dialog = await openNewEntry(page);
        // The borderless title and the empty tag field name themselves with placeholders; nothing else does.
        await expect(dialog.locator('input[placeholder], textarea[placeholder]')).toHaveCount(2);
        await expect(titleField(dialog)).toHaveAttribute('placeholder', 'Untitled');
        // Tasks hide the Tags field (EntryDialog.tsx:806), so only notes and solutions show its placeholder.
        if (view !== 'Tasks') await expect(tagsField(dialog)).toHaveAttribute('placeholder', 'Add tags');
        await closeDialog(dialog);
    }
});
