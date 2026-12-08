import {
    chooseOption,
    chooseSpace,
    detailsField,
    devices,
    expect,
    openView,
    reader,
    test,
    titleField,
} from './fixtures';

// iPhone 13 viewport and touch input, run in Edge (the suite's browser channel) rather than WebKit.
test.use({ ...devices['iPhone 13'], browserName: 'chromium', channel: 'msedge' });

const body = Array.from(
    { length: 8 },
    (_, index) => `Paragraph ${index + 1} with enough text to wrap on a phone.`
).join('\n\n');

for (const [name, view, space] of [
    ['notes', 'Daily Notes', 'Professional'],
    ['tasks', 'Tasks', 'Professional'],
    ['solutions', 'Pinned', 'Personal'],
] as const) {
    test(`${name} editor controls fit their rows at phone and larger widths`, async ({ page }) => {
        await page.goto('/notes');
        // The phone rail is found only after the app mounts, so wait before opening it.
        await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible();
        if (space === 'Personal') await chooseSpace(page, 'Personal');
        await openView(page, view);
        await page.getByRole('button', { name: 'New', exact: true }).tap();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        const toolbar = dialog.locator('.markdown-editor-toolbar');

        for (const width of [320, 390, 768, 1440]) {
            await page.setViewportSize({ width, height: 900 });
            const geometry = await toolbar.evaluate((node) => {
                const row = node.getBoundingClientRect();
                const mode = node.querySelector('.markdown-mode')!.getBoundingClientRect();
                const section = node.querySelector('.markdown-add-section')!.getBoundingClientRect();
                const addImage = node.querySelector('.markdown-add-image')!.getBoundingClientRect();
                const help = node.querySelector('.markdown-help-trigger')!.getBoundingClientRect();
                const middle = (box: DOMRect) => box.top + box.height / 2;
                return {
                    left: mode.left - row.left,
                    right: row.right - help.right,
                    wrapped: help.top > mode.bottom,
                    middles: [mode, section, addImage, help].map(middle),
                    gaps: [section.left - mode.right, addImage.left - section.right, help.left - addImage.right],
                };
            });
            // The compact toolbar has 6px side padding and 2px gaps between its action buttons (styles.css).
            expect(geometry.left).toBeCloseTo(6, 0);
            expect(geometry.right).toBeGreaterThanOrEqual(0);
            // Controls are centered on one row; touch sizes make the buttons taller than the mode control.
            expect(geometry.middles[1]).toBeCloseTo(geometry.middles[0], 0);
            expect(geometry.middles[2]).toBeCloseTo(geometry.middles[0], 0);
            // The mode control pushes the actions to the right (margin-right: auto), so only the action gaps are fixed.
            expect(geometry.gaps[0]).toBeGreaterThanOrEqual(0);
            expect(geometry.gaps[1]).toBeCloseTo(2, 0);
            if (geometry.wrapped) {
                // The toolbar wraps its help button onto a second line at narrow widths; it stays inside the row.
                expect(geometry.right).toBeGreaterThanOrEqual(0);
            } else {
                expect(geometry.middles[3]).toBeCloseTo(geometry.middles[0], 0);
                expect(geometry.gaps[2]).toBeCloseTo(2, 0);
            }
            // The compact editor always shows icon-only actions (styles.css, .entry-dialog .markdown-editor-compact .editor-action-full).
            expect(await toolbar.locator('.editor-action-full').first().isVisible()).toBe(false);
        }

        await page.setViewportSize({ width: 320, height: 900 });
        if (name === 'solutions') {
            await chooseOption(dialog, 'Solution', 'Solution Directory');
            await chooseOption(dialog, 'Status', 'In progress');
            await chooseOption(dialog, 'Priority', 'Medium');
            const properties = await dialog.locator('.entry-props').evaluate((node) => {
                const row = node.getBoundingClientRect();
                const controls = [...node.querySelectorAll(':scope > .entry-prop')].map((item) =>
                    item.getBoundingClientRect()
                );
                return {
                    count: controls.length,
                    fits: controls.every((item) => item.left >= row.left && item.right <= row.right),
                };
            });
            // Solution, Status, Priority and Tags (Tags stays mounted for every type).
            expect(properties.count).toBe(4);
            expect(properties.fits).toBe(true);
        }
    });
}

test('task details stay readable in the reader after editing on a phone', async ({ page }) => {
    await page.goto('/tasks');
    await page.getByRole('button', { name: 'New', exact: true }).tap();
    const dialog = page.getByRole('dialog');
    await titleField(dialog).fill('Phone task');
    await detailsField(dialog).fill(body);
    await dialog.getByRole('button', { name: 'Save', exact: true }).tap();
    await expect(dialog).toBeHidden();
    const taskSelect = page.getByRole('button', { name: 'View Phone task', exact: true });
    const taskSelectBox = await taskSelect.boundingBox();
    if (!taskSelectBox) throw new Error('Task selection area is not visible.');
    await taskSelect.tap({ position: { x: taskSelectBox.width - 2, y: taskSelectBox.height / 2 } });
    const entry = reader(page);
    await expect(entry.getByText('Paragraph 8 with enough text')).toBeVisible();
    await entry.getByRole('button', { name: 'Edit', exact: true }).tap();
    await dialog.getByRole('button', { name: 'Save', exact: true }).tap();
    await expect(dialog).toBeHidden();
    await expect(entry.getByText('Paragraph 8 with enough text')).toBeVisible();
});

test('reader font controls stay aligned with a wrapped title on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto('/tasks');
    await page.getByRole('button', { name: 'New', exact: true }).tap();
    const dialog = page.getByRole('dialog');
    const title = 'A long reader title that wraps across multiple lines on an iPhone';
    await titleField(dialog).fill(title);
    await dialog.getByRole('button', { name: 'Save', exact: true }).tap();
    await expect(dialog).toBeHidden();
    const select = page.getByRole('button', { name: `View ${title}`, exact: true });
    const box = await select.boundingBox();
    if (!box) throw new Error('Task selection area is not visible.');
    await select.tap({ position: { x: box.width - 2, y: box.height / 2 } });
    const entry = reader(page);
    const decrease = entry.getByRole('button', { name: 'Decrease reader font size' });
    const increase = entry.getByRole('button', { name: 'Increase reader font size' });
    for (const [button, count] of [
        [decrease, 2],
        [increase, 2],
        [increase, 10],
    ] as const) {
        for (let i = 0; i < count; i++) await button.tap();
        const geometry = await entry.locator('.wb-reader-title-row').evaluate((row) => {
            const heading = row.querySelector('h2')!;
            const headingBox = heading.getBoundingClientRect();
            const lineHeight = parseFloat(getComputedStyle(heading).lineHeight);
            const controls = row.querySelector('.wb-reader-font-actions')!.getBoundingClientRect();
            return {
                wrapped: headingBox.height > lineHeight,
                offset: headingBox.top + lineHeight / 2 - (controls.top + controls.height / 2),
                gap: controls.left - headingBox.right,
                overflow: controls.right - row.getBoundingClientRect().right,
            };
        });
        expect(geometry.wrapped).toBe(true);
        expect(geometry.offset).toBeCloseTo(0, 1);
        expect(geometry.gap).toBeGreaterThanOrEqual(0);
        expect(geometry.overflow).toBeLessThanOrEqual(0);
    }
    await entry.getByRole('button', { name: 'Reset reader font size' }).tap();
    await expect(entry.getByRole('heading', { name: title })).toHaveCSS('font-size', '22px');
});

test('solution details stay readable in the reader after editing on a phone', async ({ page }) => {
    await page.goto('/notes');
    await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible();
    await chooseSpace(page, 'Personal');
    await page.goto('/ideas');
    await page.getByRole('button', { name: 'New', exact: true }).tap();
    const dialog = page.getByRole('dialog');
    await titleField(dialog).fill('Phone idea');
    await detailsField(dialog).fill(body);
    await dialog.getByRole('button', { name: 'Save', exact: true }).tap();
    await expect(dialog).toBeHidden();
    const select = page.getByRole('button', { name: 'View Phone idea', exact: true });
    const box = await select.boundingBox();
    if (!box) throw new Error('Entry selection area is not visible.');
    await select.tap({ position: { x: box.width - 2, y: box.height / 2 } });
    const entry = reader(page);
    await expect(entry.getByText('Paragraph 8 with enough text')).toBeVisible();
    await entry.getByRole('button', { name: 'Edit', exact: true }).tap();
    await dialog.getByRole('button', { name: 'Save', exact: true }).tap();
    await expect(dialog).toBeHidden();
    await expect(entry.getByText('Paragraph 8 with enough text')).toBeVisible();
});
