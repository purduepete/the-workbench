import {
    addTags,
    closeDialog,
    closeRail,
    detailsField,
    entryDialog,
    expect,
    openEntry,
    openEntryEditor,
    openManageSolutions,
    openNewEntry,
    openRail,
    openView,
    reader,
    rail,
    saveEntry,
    test,
    tagsField,
    titleField,
} from './fixtures';
import type { Page } from './fixtures';

/** Solutions exist only in Personal, so each test starts in Personal. */
const startInHome = (page: Page) => page.addInitScript(() => localStorage.setItem('the-workbench.shell-space', 'home'));

/** Up to 900px wide the rail is off-canvas behind the navigation button. */
async function openManage(page: Page) {
    await openRail(page);
    await openManageSolutions(page);
}

test('rail sections hide when collapsed and Type column resizing persists', async ({ page }) => {
    await startInHome(page);
    await page.goto('/notes');
    const navigation = rail(page);
    const solutions = navigation.locator('.wb-solutions-parent');
    await expect(solutions.locator('svg').first()).toBeVisible();
    await expect(navigation.getByRole('button', { name: /^No date(\s|$)/ })).toHaveCount(0);
    await navigation.getByRole('button', { name: 'Collapse navigation', exact: true }).click();
    await expect(solutions).toBeHidden();
    await expect(navigation.getByRole('button', { name: 'Archived', exact: true })).toBeHidden();
    await navigation.getByRole('button', { name: 'Expand navigation', exact: true }).click();
    await expect(solutions).toBeVisible();
    if ((await solutions.getAttribute('aria-expanded')) !== 'true') await solutions.click();
    await expect(
        navigation.locator('.wb-solutions-children').getByRole('button', { name: /^Pinned(\s|$)/ })
    ).toBeVisible();
    const handle = page.getByRole('separator', { name: 'Resize type column', exact: true });
    const typeWidth = () => handle.evaluate((element) => element.parentElement!.getBoundingClientRect().width);
    const original = await typeWidth();
    await handle.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(typeWidth).toBeCloseTo(original + 8, 0);
    await page.reload();
    await expect.poll(typeWidth).toBeCloseTo(original + 8, 0);
    await handle.dblclick();
    await expect.poll(typeWidth).toBeCloseTo(original, 0);
    await expect(page.getByRole('separator', { name: 'Resize tags column', exact: true })).toHaveCount(0);
});

for (const theme of ['midnight', 'light']) {
    test(`site icon has no surrounding border in ${theme}`, async ({ page }) => {
        await startInHome(page);
        await page.addInitScript((value) => localStorage.setItem('the-workbench.theme-preference', value), theme);
        for (const width of [390, 1280]) {
            await page.setViewportSize({ width, height: 900 });
            await page.goto('/ideas');
            await openRail(page);
            const mark = rail(page).locator('.wb-brand');
            const icon = mark.locator('img');
            await expect(icon).toBeVisible();
            for (const element of [mark, icon]) {
                for (const side of ['top', 'right', 'bottom', 'left']) {
                    await expect(element).toHaveCSS(`border-${side}-width`, '0px');
                }
            }
            await expect(mark).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        }
    });

    for (const fails of [false, true]) {
        test(`header actions restore fill and color after ${fails ? 'failure' : 'success'} in ${theme}`, async ({
            page,
        }) => {
            await startInHome(page);
            await page.addInitScript((value) => localStorage.setItem('the-workbench.theme-preference', value), theme);
            await page.goto('/ideas');
            await expect(page.locator('.local-badge')).toHaveText('Synced');
            const refresh = rail(page).getByRole('button', { name: 'Refresh all', exact: true });
            const themeButton = page.getByRole('button', { name: /^Theme:/ });
            // Sample colors only after the theme's color transitions settle.
            const settled = () =>
                page.evaluate(() =>
                    Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)))
                );
            await settled();
            const idleColor = await refresh.evaluate((element) => getComputedStyle(element).color);
            const activeColor = await page.locator('html').evaluate((element) => getComputedStyle(element).color);
            // Hover adds a fill by design, so read idle styles with the pointer away from both buttons.
            await page.mouse.move(0, 0);
            for (const button of [refresh, themeButton]) {
                await expect(button).toHaveCSS('border-top-width', '0px');
                await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
                await expect(button).toHaveCSS('color', idleColor);
            }
            await themeButton.click();
            await expect(themeButton).toHaveAttribute('aria-expanded', 'true');
            await expect(themeButton).toHaveCSS('color', activeColor);
            const activeFill = await themeButton.evaluate((element) => getComputedStyle(element).backgroundColor);
            expect(activeFill).not.toBe('rgba(0, 0, 0, 0)');
            await themeButton.click();
            await expect(themeButton).toHaveAttribute('aria-expanded', 'false');
            await page.mouse.move(0, 0);
            await expect(themeButton).toHaveCSS('color', idleColor);
            await expect(themeButton).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

            let releaseSolutions: (() => void) | undefined;
            const solutionsReady = new Promise<void>((resolve) => {
                releaseSolutions = resolve;
            });
            await page.route('**/api/solutions', async (route) => {
                await solutionsReady;
                await route.continue();
            });
            await page.route('**/api/ideas', async (route) => {
                await route.fulfill({
                    status: fails ? 503 : 200,
                    contentType: 'application/json',
                    body: fails ? '{"error":"unavailable"}' : '{"ideas":[]}',
                });
            });
            await refresh.click();
            await expect(refresh).toHaveAttribute('data-refreshing', 'true');
            await expect(refresh).toBeDisabled();
            await expect(refresh).toHaveCSS('color', activeColor);
            await expect(refresh).toHaveCSS('background-color', activeFill);
            await expect(refresh).toHaveCSS('border-top-width', '0px');
            if (!releaseSolutions) throw new Error('Solution refresh gate is missing.');
            releaseSolutions();
            await expect(refresh).not.toHaveAttribute('data-refreshing');
            await expect(refresh).toBeEnabled();
            await page.mouse.move(0, 0);
            await expect(refresh).toHaveCSS('color', idleColor);
            await expect(refresh).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        });
    }

    test(`dialog close controls and solution top spacing in ${theme}`, async ({ page }) => {
        await startInHome(page);
        await page.addInitScript((value) => localStorage.setItem('the-workbench.theme-preference', value), theme);
        for (const width of [390, 1280]) {
            await page.setViewportSize({ width, height: 900 });
            await page.goto('/ideas');
            await expect(page.locator('.local-badge')).toHaveText('Synced');

            const dialog = await openNewEntry(page, { view: 'Pinned' });
            await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
            const form = dialog.locator('form.entry-form');
            const heading = form.locator('.entry-header');
            const title = titleField(dialog);
            const tags = tagsField(dialog);
            await expect(heading).toHaveCSS('margin-top', '0px');
            const formBox = await form.boundingBox();
            const headingBox = await heading.boundingBox();
            const titleBox = await title.boundingBox();
            const tagsBox = await tags.boundingBox();
            if (!formBox || !headingBox || !titleBox || !tagsBox) throw new Error('Solution form fields are missing.');
            const paddingTop = await dialog
                .locator('.entry-main')
                .evaluate((element) => parseFloat(getComputedStyle(element).paddingTop));
            // The header starts at the editor's top padding, with the title and tags below it in order.
            expect(headingBox.y - formBox.y).toBeCloseTo(paddingTop, 0);
            expect(titleBox.y).toBeGreaterThanOrEqual(headingBox.y + headingBox.height - 1);
            expect(tagsBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
            await closeDialog(dialog);
            await expect(dialog).toHaveCount(0);

            await openManage(page);
            const manage = page.getByRole('dialog', { name: 'Manage solutions' });
            await expect(manage.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
            await expect(manage.getByRole('button', { name: 'Done', exact: true })).toHaveCount(0);
            await closeDialog(manage);
            await closeRail(page);
            await expect(manage).toHaveCount(0);
        }
    });
}

test('positions desktop dialogs near the top and keeps their controls usable', async ({ page }) => {
    // Opens a dialog at each of four sizes; allow for a loaded machine.
    test.setTimeout(90_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await startInHome(page);
    await page.goto('/ideas');
    const title = 'Desktop dialog positioning';
    const created = await openNewEntry(page, { view: 'Everything', kind: 'Solution' });
    await titleField(created).fill(title);
    await saveEntry(page);

    for (const viewport of [
        { width: 900, height: 600 },
        { width: 1280, height: 720 },
        { width: 1440, height: 900 },
        { width: 1920, height: 1080 },
    ]) {
        await page.setViewportSize(viewport);
        for (const name of ['New solution', 'Edit solution', 'Manage solutions']) {
            // At phone widths an open reader covers the topbar; opening an entry reopens it, so close it each time.
            const back = reader(page).getByRole('button', { name: 'Back to list', exact: true });
            if (await back.isVisible()) await back.click();
            if (name === 'Manage solutions') await openManage(page);
            else if (name === 'Edit solution') await openEntryEditor(page, title);
            else await openNewEntry(page, { view: 'Everything', kind: 'Solution' });
            const dialog = page.getByRole('dialog', { name, exact: true });
            const box = await dialog.boundingBox();
            if (!box) throw new Error(`${name} dialog is missing.`);
            // Editors pin 16px from the top (--dialog-top in styles.css); Manage solutions uses the clamped offset.
            const top = name === 'Manage solutions' ? Math.min(40, Math.max(16, viewport.height * 0.04)) : 16;
            expect(box.y).toBeCloseTo(top, 0);
            expect(box.y + box.height).toBeLessThanOrEqual(viewport.height - 15);

            if (name === 'New solution') {
                const trigger = dialog.getByRole('button', { name: /^Solution:/ });
                await trigger.click();
                const listbox = page.getByRole('listbox', { name: 'Solution' });
                const panelBox = await listbox.boundingBox();
                const triggerBox = await trigger.boundingBox();
                if (!panelBox || !triggerBox) throw new Error('Solution dropdown is missing.');
                expect(panelBox.x).toBeCloseTo(triggerBox.x, 0);
                const below = Math.abs(panelBox.y - (triggerBox.y + triggerBox.height + 4)) < 1;
                const above = Math.abs(panelBox.y + panelBox.height - (triggerBox.y - 4)) < 1;
                expect(below || above).toBe(true);
                await listbox.getByRole('option', { name: 'Ferry Tracker' }).click();
                await expect(trigger).toContainText('Ferry Tracker');
            }
            await closeDialog(dialog);
            if (name === 'Manage solutions') await closeRail(page);
        }
    }
});

test('expands new and existing solution editors on desktop without hiding controls', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await startInHome(page);
    await page.goto('/ideas');
    const title = 'Desktop editor size';
    const created = await openNewEntry(page, { view: 'Everything', kind: 'Solution' });
    await titleField(created).fill(title);
    await detailsField(created).fill('Existing details');
    await saveEntry(page);

    for (const viewport of [
        { width: 1280, height: 720 },
        { width: 1280, height: 900 },
        { width: 1920, height: 1080 },
    ]) {
        await page.setViewportSize(viewport);
        for (const name of ['New solution', 'Edit solution']) {
            const dialog =
                name === 'Edit solution'
                    ? await openEntryEditor(page, title)
                    : await openNewEntry(page, { view: 'Everything', kind: 'Solution' });
            const details = detailsField(dialog);
            const save = dialog.getByRole('button', { name: 'Save', exact: true });
            const dialogBox = await dialog.boundingBox();
            const detailsBox = await details.boundingBox();
            const saveBox = await save.boundingBox();
            if (!dialogBox || !detailsBox || !saveBox) throw new Error('Solution editor controls are missing.');
            // The editor fills the viewport with a 16px margin top and bottom (styles.css, desktop editor size).
            expect(dialogBox.height).toBeCloseTo(viewport.height - 32, 0);
            expect(detailsBox.height).toBeGreaterThan(200);
            expect(saveBox.y).toBeGreaterThanOrEqual(dialogBox.y);
            expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(dialogBox.y + dialogBox.height);
            const overflow = await dialog.evaluate((element) => element.scrollHeight - element.clientHeight);
            expect(overflow).toBeLessThanOrEqual(1);
            if (name === 'Edit solution') await expect(details).toHaveValue('Existing details');
            await closeDialog(dialog);
        }
    }
});

test('keeps a tall desktop dialog scrollable inside the viewport', async ({ page }) => {
    await startInHome(page);
    await page.setViewportSize({ width: 1280, height: 480 });
    await page.goto('/ideas');
    const dialog = await openNewEntry(page, { view: 'Everything', kind: 'Solution' });
    await detailsField(dialog).evaluate((element) => {
        if (!(element instanceof HTMLTextAreaElement)) throw new Error('Details field is missing.');
        element.style.height = '800px';
    });
    // The editor's main column scrolls; the dialog itself is clipped.
    const dimensions = await dialog.locator('.entry-main').evaluate((element) => ({
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
    }));
    expect(dimensions.scrollHeight).toBeGreaterThan(dimensions.clientHeight);
    const save = dialog.getByRole('button', { name: 'Save', exact: true });
    await save.scrollIntoViewIfNeeded();
    const dialogBox = await dialog.boundingBox();
    const saveBox = await save.boundingBox();
    if (!dialogBox || !saveBox) throw new Error('Dialog or Save button is missing.');
    expect(dialogBox.y).toBeCloseTo(16, 0);
    expect(dialogBox.y + dialogBox.height).toBeLessThanOrEqual(480 - 15);
    expect(saveBox.y).toBeGreaterThanOrEqual(dialogBox.y);
    expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(dialogBox.y + dialogBox.height);
});

test.describe('touch dialog placement', () => {
    test.use({ hasTouch: true, isMobile: true });

    const editors = [
        { view: 'Pinned', open: 'New solution' },
        { view: 'Daily Notes', open: 'New note' },
        { view: 'Global Notes', open: 'New note' },
        { view: 'Tasks', open: 'New task' },
    ];
    for (const viewport of [
        { width: 810, height: 1080 },
        { width: 1080, height: 810 },
        { width: 1194, height: 834 },
        { width: 390, height: 844 },
    ]) {
        test(`editors fit ${viewport.width}x${viewport.height} without scrolling and give details the remaining height`, async ({
            page,
        }) => {
            // Each viewport opens every editor once; a loaded machine needs more than the default budget.
            test.setTimeout(90_000);
            await startInHome(page);
            await page.setViewportSize(viewport);
            for (const editor of editors) {
                await page.goto('/ideas');
                await openView(page, editor.view);
                await page.getByRole('button', { name: 'New', exact: true }).tap();
                const dialog = entryDialog(page, editor.open);
                await expect(dialog).toBeVisible();
                const details = await detailsField(dialog).boundingBox();
                if (!details) throw new Error(`${editor.open} details field is missing.`);
                expect(details.height).toBeGreaterThanOrEqual(150);
                // The opened dialog takes focus without drawing a focus ring around the whole modal.
                expect(await dialog.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe('none');
                if (viewport.width > 390)
                    expect(
                        await dialog.evaluate((element) => element.scrollHeight - element.clientHeight)
                    ).toBeLessThanOrEqual(1);
                await dialog.getByRole('button', { name: 'Close', exact: true }).tap();
            }
        });
    }

    test('keeps phone and tablet dialogs centered', async ({ page }) => {
        await startInHome(page);
        for (const viewport of [
            { width: 390, height: 844 },
            { width: 1280, height: 900 },
        ]) {
            await page.setViewportSize(viewport);
            await page.goto('/ideas');
            expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
            const dialog = await openNewEntry(page, { view: 'Pinned' });
            const newBox = await dialog.boundingBox();
            if (!newBox) throw new Error('New solution dialog is missing.');
            expect(newBox.y).toBeCloseTo((viewport.height - newBox.height) / 2, 0);
            await closeDialog(dialog);

            await openManage(page);
            const manage = page.getByRole('dialog', { name: 'Manage solutions' });
            const box = await manage.boundingBox();
            if (!box) throw new Error('Manage solutions dialog is missing.');
            expect(box.y).toBeCloseTo((viewport.height - box.height) / 2, 0);
            await closeDialog(manage);
            await closeRail(page);
        }
    });
});

for (const device of [
    { name: 'desktop', platform: 'Win32', userAgent: 'Mozilla/5.0 Windows NT 10.0', maxTouchPoints: 0, touch: false },
    {
        name: 'iPhone',
        platform: 'iPhone',
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)',
        maxTouchPoints: 5,
        touch: true,
    },
    { name: 'iPad', platform: 'iPad', userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0)', maxTouchPoints: 5, touch: true },
    {
        name: 'desktop-UA iPad',
        platform: 'MacIntel',
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)',
        maxTouchPoints: 5,
        touch: true,
    },
]) {
    test(`modal opening focus stays keyboard-free on ${device.name}`, async ({ page }) => {
        await startInHome(page);
        await page.addInitScript(({ platform, userAgent, maxTouchPoints }) => {
            Object.defineProperty(navigator, 'platform', { value: platform });
            Object.defineProperty(navigator, 'userAgent', { value: userAgent });
            Object.defineProperty(navigator, 'maxTouchPoints', { value: maxTouchPoints });
        }, device);
        await page.goto('/ideas');
        await page.evaluate(() => {
            document.addEventListener('focusin', (event) => {
                if (
                    event.target instanceof Element &&
                    event.target.matches('dialog input, dialog textarea, dialog [contenteditable]')
                ) {
                    document.documentElement.dataset.ideaInputFocused = 'true';
                }
            });
        });
        const dialog = await openNewEntry(page, { view: 'Pinned' });
        const title = titleField(dialog);
        await expect(device.touch ? dialog : title).toBeFocused();
        if (device.touch) {
            await expect(page.locator('html')).not.toHaveAttribute('data-idea-input-focused', 'true');
            const toggle = dialog.getByRole('button', { name: /^(Show|Hide) properties$/ });
            if (device.name === 'iPhone') await expect(toggle).toBeHidden();
            for (let press = 0; press < (device.name === 'iPhone' ? 3 : 4); press += 1)
                await page.keyboard.press('Tab');
            await expect(title).toBeFocused();
        }
        await title.click();
        await expect(title).toBeFocused();
        // Row lookups match by substring, so no device title may contain another's.
        const ideaTitle = `Modal focus ${device.name} solution`;
        await title.fill(ideaTitle);
        await saveEntry(page);

        await openView(page, 'Everything');
        await openEntry(page, ideaTitle);
        const edit = reader(page).getByRole('button', { name: 'Edit', exact: true });
        await page.evaluate(() => {
            delete document.documentElement.dataset.ideaInputFocused;
        });
        await edit.click();
        const editDialog = entryDialog(page, 'Edit solution');
        await expect(device.touch ? editDialog : titleField(editDialog)).toBeFocused();
        if (device.touch) await expect(page.locator('html')).not.toHaveAttribute('data-idea-input-focused', 'true');
        await expect(editDialog.locator('.entry-header')).toHaveCSS('margin-top', '0px');
        await expect(titleField(editDialog)).toHaveValue(ideaTitle);
        // An unchanged saved solution closes on Escape without asking to discard.
        await page.keyboard.press('Escape');
        await expect(editDialog).toHaveCount(0);
        await expect(edit).toBeFocused();
    });
}

test('shows no empty state until the first sync succeeds on retry', async ({ page }) => {
    await startInHome(page);
    await page.addInitScript(() => {
        localStorage.removeItem('the-workbench.sync');
        localStorage.removeItem('the-workbench.ideas');
    });
    let attempts = 0;
    await page.route('**/api/ideas', async (route) => {
        attempts += 1;
        if (attempts === 1) {
            await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"unavailable"}' });
            return;
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ideas":[]}' });
    });

    await page.goto('/ideas');
    await expect(page.locator('.local-badge')).toHaveAttribute('data-sync-status', 'paused');
    await expect(page.getByText('No entries in Solutions.')).toHaveCount(0);

    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    await expect(page.getByText('No entries in Solutions.')).toBeVisible();
    expect(attempts).toBe(2);
});

test('capture, search, pin, edit and archive a solution', async ({ page }) => {
    await startInHome(page);
    await page.goto('/ideas');
    const dialog = await openNewEntry(page, { view: 'Pinned' });
    await titleField(dialog).fill('Sketch a reading nook');
    await detailsField(dialog).fill('Use the corner by the window and add a lamp.');
    await addTags(dialog, 'home', 'reading');
    await saveEntry(page);

    await page.reload();
    await openEntry(page, 'Sketch a reading nook');
    await expect(reader(page).getByText('Use the corner by the window and add a lamp.')).toBeVisible();
    await reader(page).getByRole('button', { name: 'More actions', exact: true }).click();
    await page.getByLabel('Reader actions').getByRole('button', { name: 'Pin', exact: true }).click();
    await expect(rail(page).getByRole('button', { name: /^Pinned(\s|$)/ })).toContainText('1');

    await rail(page).getByRole('button', { name: 'home', exact: true }).click();
    await expect(rail(page).getByRole('button', { name: 'home', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.locator('.wb-active-tag').click();
    await expect(rail(page).getByRole('button', { name: 'home', exact: true })).toHaveAttribute(
        'aria-pressed',
        'false'
    );
    await page.getByRole('searchbox', { name: /^Search / }).fill('reading');
    await expect(page.getByRole('button', { name: 'Edit Sketch a reading nook', exact: true })).toBeVisible();
    await page.getByRole('searchbox', { name: /^Search / }).fill('missing phrase');
    await expect(page.getByText('No entries match this search.')).toBeVisible();
    await page.getByRole('searchbox', { name: /^Search / }).fill('');

    await openEntryEditor(page, 'Sketch a reading nook');
    await titleField(page.getByRole('dialog')).fill('Reading nook plan');
    await saveEntry(page);
    await expect(reader(page).getByRole('heading', { name: 'Reading nook plan', exact: true })).toBeVisible();

    await openView(page, 'Everything');
    await openEntry(page, 'Reading nook plan');
    await reader(page).getByRole('button', { name: 'More actions', exact: true }).click();
    await page.getByLabel('Reader actions').getByRole('button', { name: 'Archive', exact: true }).click();
    const archive = rail(page).getByRole('button', { name: 'Archived', exact: true });
    // Archived toggles its category list and remembers that state, so expand it only when collapsed.
    if ((await archive.getAttribute('aria-expanded')) !== 'true') await archive.click();
    await expect(archive).toHaveAttribute('aria-expanded', 'true');
    const solutions = rail(page)
        .getByLabel('Archive categories')
        .getByRole('button', { name: /^Solutions(\s|$)/ });
    await solutions.click();
    await expect(solutions).toHaveAttribute('aria-current', 'page');
    await page.reload();
    await expect(solutions).toBeVisible();
    // Archived groups may already be expanded when the calendar filter is active.
    const unassigned = page.locator('.wb-list').getByRole('button', { name: /^Unassigned(\s|$)/ });
    if ((await unassigned.getAttribute('aria-expanded')) === 'false') await unassigned.click();
    await openEntry(page, 'Reading nook plan');
    await expect(reader(page).getByRole('heading', { name: 'Reading nook plan', exact: true })).toBeVisible();
    await reader(page).getByRole('button', { name: 'More actions', exact: true }).click();
    await page.getByLabel('Reader actions').getByRole('button', { name: 'Restore', exact: true }).click();
    await openView(page, 'Everything');
    await expect(page.getByRole('button', { name: 'Edit Reading nook plan', exact: true })).toBeVisible();
});

test('Archive categories are listed in the rail and its expanded state persists', async ({ page }) => {
    await page.goto('/archive/solutions');
    const search = page.getByRole('searchbox');
    await search.fill('No archived solution matches this search');
    await expect(page.getByText('No entries match this search.')).toBeVisible();
    await search.clear();
    const archive = rail(page).getByRole('button', { name: 'Archived', exact: true });
    await expect(archive).toHaveAttribute('aria-expanded', 'false');
    await archive.click();
    const categories = rail(page).getByLabel('Archive categories');
    const notes = categories.getByRole('button', { name: 'Notes', exact: true });
    const tasks = categories.getByRole('button', { name: 'Tasks', exact: true });
    const solutions = categories.getByRole('button', { name: 'Solutions', exact: true });
    await expect(notes).toBeVisible();
    await expect(tasks).toBeVisible();
    await expect(solutions).toBeVisible();
    await notes.click();
    await expect(page).toHaveURL(/\/archive\/notes$/);
    await expect(page.getByText('No archived notes.')).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(/\/archive\/notes$/);
    await expect(notes).toBeVisible();
    await archive.click();
    await expect(notes).toBeHidden();
    await page.reload();
    await expect(archive).toHaveAttribute('aria-expanded', 'false');
});

test('switches themes and keeps the page inside a phone viewport', async ({ page }) => {
    await startInHome(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/ideas');
    await openRail(page);
    await expect(page.locator('.stats')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Capture an idea' })).toHaveCount(0);
    await expect(rail(page).locator('.wb-brand span')).toHaveText('The Workbench');
    await expect(rail(page).locator('.wb-brand img')).toBeVisible();
    await expect(page.getByText(/Keep ideas, half-formed plans/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Theme: Midnight' }).click();
    await page.getByRole('radio', { name: 'Light' }).click();
    await expect(page.locator('html')).toHaveClass(/light/);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#ffffff');
    await expect(rail(page).locator('.wb-brand img')).toHaveAttribute('src', '/favicon-light.svg');
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/favicon-light.svg');
    await page.getByRole('radio', { name: 'System' }).click();
    await expect(page.locator('html')).toHaveClass(/light/);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveClass(/theme-midnight/);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#020617');
    await expect(rail(page).locator('.wb-brand img')).toHaveAttribute('src', '/favicon.svg');
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/favicon.svg');
    await page.reload();
    await openRail(page);
    await expect(page.getByRole('button', { name: 'Theme: System' })).toBeVisible();
    const dimensions = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
});

test('keeps the desktop workspace compact', async ({ page }) => {
    await startInHome(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/ideas');
    await expect(page.locator('.wb-topbar')).toBeVisible();
    const measurements = await page.evaluate(() => {
        const workspace = document.querySelector('.wb-workspace');
        const topbar = document.querySelector('.wb-topbar');
        if (!workspace || !topbar) throw new Error('Workspace layout elements are missing.');
        const workspaceTopPadding = parseFloat(getComputedStyle(workspace).paddingTop);
        return {
            workspaceTopPadding,
            // The header sits right below the workspace padding, with the list below it.
            toolbarOffset:
                topbar.getBoundingClientRect().top - workspace.getBoundingClientRect().top - workspaceTopPadding,
            toolbarHeight: topbar.getBoundingClientRect().height,
        };
    });
    await expect(page.locator('.intro')).toHaveCount(0);
    expect(measurements.workspaceTopPadding).toBeLessThanOrEqual(24);
    expect(measurements.toolbarOffset).toBeLessThanOrEqual(16);
    expect(measurements.toolbarHeight).toBeLessThanOrEqual(60);
});

test('supports keyboard selection and dismissal in the theme menu', async ({ page }) => {
    await startInHome(page);
    await page.goto('/ideas');
    const trigger = page.locator('.theme-wrap > button');
    await trigger.click();
    const midnight = page.getByRole('radio', { name: 'Midnight' });
    await expect(midnight).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('radio', { name: 'System' })).toBeFocused();
    await page.keyboard.press('Home');
    const light = page.getByRole('radio', { name: 'Light' });
    await expect(light).toBeFocused();
    await expect(light).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await trigger.click();
    await expect(page.getByRole('dialog', { name: 'Appearance settings' })).toBeVisible();
    await trigger.click();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await page.getByRole('button', { name: 'Theme: Light' }).click();
    // A click on empty page space outside the menu dismisses it.
    await page.locator('main').click({ position: { x: 4, y: 4 } });
    await expect(page.getByRole('button', { name: 'Theme: Light' })).toHaveAttribute('aria-expanded', 'false');
});

test('keeps header and list edges aligned across desktop widths and reserves the scrollbar gutter', async ({
    page,
}) => {
    await startInHome(page);
    for (const width of [1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 400 });
        await page.goto('/ideas');
        // Measure after the shell renders its list header.
        await expect(page.locator('.wb-column-header')).toBeVisible();
        const layout = await page.evaluate(() => {
            const topbar = document.querySelector('.wb-topbar');
            const header = document.querySelector('.wb-column-header');
            const title = document.querySelector('.wb-view-title');
            const firstColumn = header?.firstElementChild;
            const list = document.querySelector('.wb-list');
            if (!topbar || !header || !title || !firstColumn || !list)
                throw new Error('Page layout elements are missing.');
            const topbarRect = topbar.getBoundingClientRect();
            const headerRect = header.getBoundingClientRect();
            return {
                layoutWidth: document.documentElement.getBoundingClientRect().width,
                clientWidth: document.documentElement.clientWidth,
                scrollWidth: document.documentElement.scrollWidth,
                topbarLeft: topbarRect.left,
                topbarRight: topbarRect.right,
                headerLeft: headerRect.left,
                headerRight: headerRect.right,
                titleLeft: title.getBoundingClientRect().left,
                columnLeft: firstColumn.getBoundingClientRect().left,
                listOverflowY: getComputedStyle(list).overflowY,
            };
        });
        expect(layout.topbarLeft).toBeCloseTo(layout.headerLeft, 0);
        expect(layout.topbarRight).toBeCloseTo(layout.headerRight, 0);
        expect(layout.titleLeft).toBeCloseTo(layout.columnLeft, 0);
        expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);
        // The list scrolls inside the workspace, so the page itself does not scroll.
        expect(layout.listOverflowY).toBe('auto');

        await page.addStyleTag({ content: '.wb-workspace{display:none!important}' });
        const noScrollLayoutWidth = await page.evaluate(() => document.documentElement.getBoundingClientRect().width);
        expect(noScrollLayoutWidth).toBe(layout.layoutWidth);
    }
});
