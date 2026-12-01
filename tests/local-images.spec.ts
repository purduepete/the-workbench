import { writeFileSync } from 'node:fs';
import {
    addImage,
    detailsField,
    expect,
    openEntry,
    openNewEntry,
    reader,
    saveEntry,
    test,
    titleField,
} from './fixtures';

// A 1 x 1 PNG, small enough to upload in every run.
const pixelPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64'
);

test('an uploaded image is stored locally and shows as a thumbnail in the reader', async ({ page }, testInfo) => {
    const file = testInfo.outputPath('pixel.png');
    writeFileSync(file, pixelPng);

    await page.goto('/notes');
    const dialog = await openNewEntry(page, { view: 'Daily Notes' });
    await titleField(dialog).fill('Whiteboard photo');
    await detailsField(dialog).fill('Sketch from the meeting.');
    await addImage(dialog, file);
    await expect(detailsField(dialog)).toHaveValue(/\(\/api\/images\/[0-9a-f-]{36}\.png\)/);
    await saveEntry(page);

    await openEntry(page, 'Whiteboard photo');
    const thumbnail = reader(page).locator('.local-image-thumbnail img');
    await expect(thumbnail).toBeVisible();
    await expect.poll(() => thumbnail.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
});

test('an image that would not fit in the note is refused before it is uploaded', async ({ page }, testInfo) => {
    const file = testInfo.outputPath('pixel.png');
    writeFileSync(file, pixelPng);
    let uploads = 0;
    page.on('request', (request) => {
        if (request.method() === 'POST' && request.url().endsWith('/api/images')) uploads += 1;
    });

    await page.goto('/notes');
    const dialog = await openNewEntry(page, { view: 'Daily Notes' });
    const body = detailsField(dialog);
    const limit = Number(await body.getAttribute('maxlength'));
    await body.evaluate((textarea: HTMLTextAreaElement, length) => {
        textarea.value = 'x'.repeat(length - 20);
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }, limit);
    await addImage(dialog, file);
    await expect(dialog.getByRole('alert')).toHaveText('Remove some text before adding an image.');
    expect(uploads).toBe(0);
});
