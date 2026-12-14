import {
    addTags,
    chooseSpace,
    clearDateFilter,
    closeDialog,
    detailsField,
    entryDialog,
    expect,
    monthHeaderPattern,
    openEntry,
    openEntryEditor,
    openNewEntry,
    openView,
    reader,
    saveEntry,
    test,
    titleField,
} from './fixtures';
import type { Locator, Page } from './fixtures';
import { formatEntryDate, localDateKey } from '../src/journal';

/** Opens the notes page and waits for its header, so the phone rail helpers never race the first render. */
async function gotoNotes(page: Page) {
    await page.goto('/notes');
    await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible();
}

test('undated task icon aligns with the global icon', async ({ page }) => {
    await gotoNotes(page);
    await chooseSpace(page, 'Personal');
    const suffix = crypto.randomUUID().slice(0, 8);
    const updatedAt = new Date().toISOString();
    const headers = { Origin: new URL(page.url()).origin };
    const global = await page.request.post('/api/global-notes/mutations', {
        headers,
        data: {
            kind: 'save',
            mutationId: crypto.randomUUID(),
            id: crypto.randomUUID(),
            baseVersion: 0,
            title: `Global ${suffix}`,
            body: '',
            tags: [],
            updatedAt,
            editedLabel: '01/01/2026 12:00',
        },
    });
    expect(global.ok()).toBe(true);
    const task = await page.request.post('/api/tasks/mutations', {
        headers,
        data: {
            kind: 'save',
            mutationId: crypto.randomUUID(),
            id: crypto.randomUUID(),
            taskDate: null,
            category: 'home',
            title: `Undated ${suffix}`,
            body: '',
            updatedAt,
        },
    });
    expect(task.ok()).toBe(true);
    await page.reload();
    await page
        .getByRole('region', { name: 'No date', exact: true })
        .getByRole('button', { name: /^No date/ })
        .click();
    const row = (title: string) => page.locator('.wb-list-row').filter({ hasText: title });
    const globalIcon = row(`Global ${suffix}`).locator('svg[aria-label="Global"]');
    const undatedIcon = row(`Undated ${suffix}`).locator('svg[aria-label="No date"]');
    await expect(globalIcon).toBeVisible();
    await expect(undatedIcon).toHaveClass(/lucide-calendar-off/);
    await expect(undatedIcon).toBeVisible();
    const globalBox = await globalIcon.boundingBox();
    const undatedBox = await undatedIcon.boundingBox();
    expect(undatedBox?.x).toBe(globalBox?.x);
});

test('calendar filters an inclusive range and preserves global notes', async ({ page }) => {
    await gotoNotes(page);
    await chooseSpace(page, 'Personal');
    const now = new Date();
    const dates = [-1, 0, 1].map((offset) => {
        const date = new Date(now);
        date.setDate(date.getDate() + offset);
        return localDateKey(date);
    });
    const suffix = crypto.randomUUID().slice(0, 8);
    const titles = dates.map((_, index) => `Calendar ${suffix} ${index}`);
    for (const [index, entryDate] of dates.entries()) {
        const response = await page.request.post('/api/journal/mutations', {
            headers: { Origin: new URL(page.url()).origin },
            data: {
                kind: 'save',
                mutationId: crypto.randomUUID(),
                id: crypto.randomUUID(),
                entryDate,
                baseVersion: 0,
                title: titles[index],
                body: titles[index],
                tags: [],
                category: 'home',
                updatedAt: now.toISOString(),
                editedLabel: '01/01/2026 12:00',
            },
        });
        expect(response.ok()).toBe(true);
    }
    const globalTitle = `Calendar global ${suffix}`;
    const globalResponse = await page.request.post('/api/global-notes/mutations', {
        headers: { Origin: new URL(page.url()).origin },
        data: {
            kind: 'save',
            mutationId: crypto.randomUUID(),
            id: crypto.randomUUID(),
            baseVersion: 0,
            title: globalTitle,
            body: globalTitle,
            tags: [],
            updatedAt: now.toISOString(),
            editedLabel: '01/01/2026 12:00',
        },
    });
    expect(globalResponse.ok()).toBe(true);
    await page.reload();
    const railCalendar = page.getByRole('region', { name: 'Filter by date' });
    const day = (date: string) => railCalendar.locator(`[data-day="${date}"]`);
    const entry = (title: string) => page.getByRole('button', { name: `Edit ${title}`, exact: true });

    await expect(day(dates[1])).toHaveAttribute('aria-pressed', 'true');
    await expect(day(dates[0])).toHaveAttribute('aria-label', /, [1-9]\d* entr(?:y|ies)$/);
    await expect(entry(titles[0])).toHaveCount(0);
    await expect(entry(titles[1])).toBeVisible();
    await expect(entry(titles[2])).toHaveCount(0);
    await expect(entry(globalTitle)).toBeVisible();

    await day(dates[0]).click();
    await day(dates[2]).click({ modifiers: ['Shift'] });
    for (const date of dates) await expect(day(date)).toHaveAttribute('aria-pressed', 'true');
    for (const title of titles) await expect(entry(title)).toBeVisible();
    await expect(railCalendar.locator('.wb-calendar-summary')).toContainText('3 days');
    await expect(entry(globalTitle)).toBeVisible();
    await railCalendar.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(railCalendar.locator('.wb-calendar-summary')).toHaveCount(0);
});

test('reader font size scales, persists, resets and stops at its limits', async ({ page }) => {
    await page.goto('/tasks');
    const dialog = await openNewEntry(page);
    await titleField(dialog).fill('Reader font size task');
    await detailsField(dialog).fill('Reader font size body');
    await saveEntry(page);
    await openEntry(page, 'Reader font size task');
    const entry = reader(page);
    const title = entry.getByRole('heading', { name: 'Reader font size task' });
    const body = entry.getByText('Reader font size body');
    const decrease = entry.getByRole('button', { name: 'Decrease reader font size' });
    const increase = entry.getByRole('button', { name: 'Increase reader font size' });
    const reset = entry.getByRole('button', { name: 'Reset reader font size' });

    await expect(title).toHaveCSS('font-size', '22px');
    await expect(body).toHaveCSS('font-size', '14.5px');
    await increase.click();
    await expect(title).toHaveCSS('font-size', '24.2px');
    await expect(body).toHaveCSS('font-size', '15.95px');
    await page.reload();
    await openEntry(page, 'Reader font size task');
    await expect(title).toHaveCSS('font-size', '24.2px');
    await reset.click();
    await expect(title).toHaveCSS('font-size', '22px');
    await expect(reset).toBeDisabled();
    await decrease.click();
    await decrease.click();
    await expect(decrease).toBeDisabled();
    await expect(title).toHaveCSS('font-size', '17.6px');
    for (let i = 0; i < 12; i++) await increase.click();
    await expect(increase).toBeDisabled();
    await expect(title).toHaveCSS('font-size', '44px');
});

test('same-day note order syncs to another browser and title opens the editor', async ({ page, browser }) => {
    await page.goto('/notes');
    await chooseSpace(page, 'Professional');
    const date = localDateKey();
    const suffix = crypto.randomUUID().slice(0, 8);
    const ids: string[] = [crypto.randomUUID(), crypto.randomUUID()];
    const titles = [`Order first ${suffix}`, `Order second ${suffix}`];
    for (const [index, id] of ids.entries()) {
        const response = await page.request.post('/api/journal/mutations', {
            headers: { Origin: new URL(page.url()).origin },
            data: {
                kind: 'save',
                mutationId: crypto.randomUUID(),
                id,
                entryDate: date,
                baseVersion: 0,
                title: titles[index],
                body: titles[index],
                tags: [],
                category: 'work',
                updatedAt: `2090-01-01T00:00:0${index}.000Z`,
                editedLabel: '01/01/2090 00:00',
            },
        });
        expect(response.ok()).toBe(true);
    }
    await page.reload();
    await page.getByRole('button', { name: 'Filter by company: Microsoft', exact: true }).click();
    await page.getByRole('option', { name: 'All companies', exact: true }).click();
    const handle = page.getByRole('button', { name: `Move ${titles[1]}`, exact: true });
    await handle.focus();
    await page.keyboard.press('Space');
    await expect(handle).toHaveAttribute('aria-pressed', 'true');
    // Let dnd-kit measure the sortable rows before sending the next key.
    await page.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    );
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('status').filter({ hasText: ids[0] })).toBeVisible();
    await page.keyboard.press('Space');
    await expect
        .poll(async () => {
            const data = (await (await page.request.get('/api/journal/orders')).json()) as {
                orders: { entryDate: string; category: string; orderedIds: string[] }[];
            };
            const order = data.orders.find((item) => item.entryDate === date && item.category === 'work');
            return order?.orderedIds.filter((id) => ids.includes(id));
        })
        .toEqual(ids);

    const other = await browser.newContext();
    try {
        const secondPage = await other.newPage();
        await secondPage.goto(page.url());
        await chooseSpace(secondPage, 'Professional');
        await expect
            .poll(() =>
                secondPage
                    .locator('.wb-list-edit-title')
                    .evaluateAll(
                        (buttons, names) =>
                            buttons.map((button) => button.textContent).filter((text) => names.includes(text ?? '')),
                        titles
                    )
            )
            .toEqual(titles);
        const title = secondPage.getByRole('button', { name: `Edit ${titles[0]}`, exact: true });
        await title.hover();
        await expect(title).toHaveCSS('text-decoration-line', 'none');
        await title.click();
        await expect(titleField(entryDialog(secondPage, 'Edit note'))).toHaveValue(titles[0]);
    } finally {
        await other.close();
    }
});

test('Everything orders the same date by type before update time', async ({ page }) => {
    await gotoNotes(page);
    const date = localDateKey();
    const localTime = (hour: number) => {
        const time = new Date();
        time.setHours(hour, 0, 0, 0);
        return time.toISOString();
    };
    const suffix = crypto.randomUUID().slice(0, 8);
    const titles = [`Note ${suffix}`, `Task ${suffix}`, `Solution ${suffix}`];
    const changes = [
        {
            path: '/api/journal/mutations',
            data: {
                kind: 'save',
                mutationId: crypto.randomUUID(),
                id: crypto.randomUUID(),
                entryDate: date,
                baseVersion: 0,
                title: titles[0],
                body: 'Note body',
                tags: [],
                category: 'home',
                updatedAt: localTime(8),
                editedLabel: '01/01/2026 08:00',
            },
        },
        {
            path: '/api/tasks/mutations',
            data: {
                kind: 'save',
                mutationId: crypto.randomUUID(),
                id: crypto.randomUUID(),
                taskDate: date,
                category: 'home',
                title: titles[1],
                body: '',
                updatedAt: localTime(12),
            },
        },
        {
            path: '/api/mutations',
            data: {
                kind: 'create',
                mutationId: crypto.randomUUID(),
                id: crypto.randomUUID(),
                createdAt: localTime(20),
                fields: {
                    title: titles[2],
                    body: '',
                    tags: [],
                    pinned: false,
                    archived: false,
                    solution: null,
                    status: 'open',
                    updatedAt: localTime(20),
                },
            },
        },
    ];
    for (const change of changes) {
        const response = await page.request.post(change.path, {
            headers: { Origin: new URL(page.url()).origin },
            data: change.data,
        });
        expect(response.ok()).toBe(true);
    }
    await page.reload();
    await chooseSpace(page, 'Personal');
    await openView(page, 'Everything');
    await expect
        .poll(() =>
            page
                .locator('.wb-list-edit-title')
                .evaluateAll(
                    (buttons, names) =>
                        buttons.map((button) => button.textContent).filter((text) => names.includes(text ?? '')),
                    titles
                )
        )
        .toEqual(titles);
    for (const change of changes) {
        const data =
            change.path === '/api/journal/mutations'
                ? {
                      kind: 'delete',
                      mutationId: crypto.randomUUID(),
                      id: change.data.id,
                      entryDate: date,
                      baseVersion: 1,
                  }
                : change.path === '/api/tasks/mutations'
                  ? { kind: 'delete', mutationId: crypto.randomUUID(), id: change.data.id, taskDate: date }
                  : { kind: 'delete', mutationId: crypto.randomUUID(), id: change.data.id };
        const response = await page.request.post(change.path, {
            headers: { Origin: new URL(page.url()).origin },
            data,
        });
        expect(response.ok()).toBe(true);
    }
});

test('month sections open and close independently', async ({ page }) => {
    await gotoNotes(page);
    const now = new Date();
    const months = [
        new Date(now.getFullYear(), now.getMonth() - 1, 15, 12),
        new Date(now.getFullYear(), now.getMonth() - 2, 15, 12),
    ];
    const dates = months.map(localDateKey);
    const ids = dates.map(() => crypto.randomUUID());
    for (const [index, date] of dates.entries()) {
        const response = await page.request.post('/api/journal/mutations', {
            headers: { Origin: new URL(page.url()).origin },
            data: {
                kind: 'save',
                mutationId: crypto.randomUUID(),
                id: ids[index],
                entryDate: date,
                baseVersion: 0,
                title: `Month ${date}`,
                body: 'Month note',
                tags: [],
                category: 'home',
                updatedAt: new Date().toISOString(),
                editedLabel: '01/01/2026 12:00',
            },
        });
        expect(response.ok()).toBe(true);
    }
    await page.reload();
    await chooseSpace(page, 'Personal');
    await openView(page, 'Daily Notes');
    await clearDateFilter(page);
    const current = page.getByRole('button', { name: monthHeaderPattern(months[0]) });
    const previous = page.getByRole('button', { name: monthHeaderPattern(months[1]) });
    if ((await current.getAttribute('aria-expanded')) !== 'true') await current.click();
    if ((await previous.getAttribute('aria-expanded')) !== 'true') await previous.click();
    await expect(current).toHaveAttribute('aria-expanded', 'true');
    await expect(previous).toHaveAttribute('aria-expanded', 'true');
    await current.click();
    await expect(current).toHaveAttribute('aria-expanded', 'false');
    await expect(previous).toHaveAttribute('aria-expanded', 'true');
    for (const [index, entryDate] of dates.entries()) {
        const response = await page.request.post('/api/journal/mutations', {
            headers: { Origin: new URL(page.url()).origin },
            data: { kind: 'delete', mutationId: crypto.randomUUID(), id: ids[index], entryDate, baseVersion: 1 },
        });
        expect(response.ok()).toBe(true);
    }
});

async function expectMarkerPainted(item: Locator) {
    await item.scrollIntoViewIfNeeded();
    const box = await item.boundingBox();
    if (!box) throw new Error('List item is not visible.');
    const font = await item.evaluate((element) => {
        const style = getComputedStyle(element);
        return { size: parseFloat(style.fontSize), line: parseFloat(style.lineHeight) };
    });
    const x = Math.max(0, Math.floor(box.x - 1.5 * font.size));
    const width = Math.floor(box.x) - x - 1;
    if (width <= 0 || !Number.isFinite(font.line)) throw new Error('List marker has no visible area.');
    const screenshot = await item.page().screenshot({
        animations: 'disabled',
        clip: { x, y: Math.max(0, Math.floor(box.y)), width, height: Math.ceil(Math.min(box.height, font.line)) },
    });
    const visiblePixels = await item.page().evaluate(async (encoded) => {
        const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
        const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas is unavailable.');
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        let count = 0;
        for (let i = 4; i < pixels.length; i += 4) {
            const difference = Math.max(
                Math.abs(pixels[i] - pixels[0]),
                Math.abs(pixels[i + 1] - pixels[1]),
                Math.abs(pixels[i + 2] - pixels[2])
            );
            if (difference > 50) count++;
        }
        return count;
    }, screenshot.toString('base64'));
    expect(visiblePixels).toBeGreaterThan(1);
}

// Top-level bullets and numbers keep their markers. Nested note lists follow the reader's design: no markers, with a
// vertical rule on the left that shows the depth.
async function expectMarkdownListMarkers(container: Locator) {
    const list = container.locator('ul').first();
    const outer = list.locator(':scope > li').first();
    const nestedList = outer.locator('ul').first();
    const deepList = nestedList.locator(':scope > li').first().locator('ul').first();
    const numbered = container.locator('ol').first();
    await expect(numbered).toHaveAttribute('start', '3');

    for (const [item, style] of [
        [outer, 'disc'],
        [numbered.locator(':scope > li').first(), 'decimal'],
    ] as const) {
        await expect(item).toHaveCSS('display', 'list-item');
        await expect(item).toHaveCSS('list-style-type', style);
        const marker = await item.evaluate((element) => ({
            content: getComputedStyle(element, '::marker').content,
            color: getComputedStyle(element, '::marker').color,
            textColor: getComputedStyle(element).color,
        }));
        expect(marker.content).toBe('normal');
        expect(marker.color).toBe(marker.textColor);
    }
    await expectMarkerPainted(outer);
    await expectMarkerPainted(numbered.locator(':scope > li').first());
    for (const nested of [nestedList, deepList]) {
        await expect(nested).toHaveCSS('list-style-type', 'none');
        await expect(nested).toHaveCSS('border-left-width', '1px');
        await expect(nested.locator(':scope > li').first()).toBeVisible();
    }
}

test('new Personal and Professional notes show a Date field, and Global notes have none', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/notes');
    for (const space of ['Professional', 'Personal'] as const) {
        const dialog = await openNewEntry(page, { space, view: 'Daily Notes' });
        await expect(dialog.getByRole('heading', { name: 'New note', exact: true })).toBeVisible();
        await expect(dialog.locator('.entry-context')).toContainText(space);
        await expect(dialog.getByRole('button', { name: /^Date: \d{2}\/\d{2}\/\d{4}$/ })).toBeVisible();
        await closeDialog(dialog);
    }
    const dialog = await openNewEntry(page, { view: 'Global Notes' });
    await expect(dialog.getByRole('heading', { name: 'New note', exact: true })).toBeVisible();
    await expect(dialog.locator('.entry-context')).toContainText('Global');
    await expect(dialog.getByRole('button', { name: /^Date: / })).toHaveCount(0);
    await closeDialog(dialog);
});
test('empty pages omit the long instructional copy', async ({ page }) => {
    const copy = [
        'Start with a quick note. Add the context now, and sort it out later.',
        'Write one entry a day. Notes are grouped by week, newest first.',
        'Add a task for today or choose a day from the calendar.',
    ];
    for (const route of ['/ideas', '/notes', '/tasks']) {
        await page.goto(route);
        for (const text of copy) await expect(page.getByText(text, { exact: true })).toHaveCount(0);
        await expect(page.locator('.empty-state button')).toHaveCount(0);
    }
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
    test(`note editors keep the expected opening focus on ${device.name}`, async ({ page }) => {
        await page.addInitScript(({ platform, userAgent, maxTouchPoints }) => {
            Object.defineProperty(navigator, 'platform', { value: platform });
            Object.defineProperty(navigator, 'userAgent', { value: userAgent });
            Object.defineProperty(navigator, 'maxTouchPoints', { value: maxTouchPoints });
        }, device);
        await page.goto('/notes');
        await page.evaluate(() => {
            document.addEventListener('focusin', (event) => {
                if (
                    event.target instanceof Element &&
                    event.target.matches('dialog input, dialog textarea, dialog [contenteditable]')
                ) {
                    document.documentElement.dataset.noteInputFocused = 'true';
                }
            });
        });

        await page.evaluate(() => {
            delete document.documentElement.dataset.noteInputFocused;
        });
        const opener = page.getByRole('button', { name: 'New', exact: true });
        await opener.click();
        const dialog = entryDialog(page, 'New note');
        await expect(device.touch ? dialog : detailsField(dialog)).toBeFocused();
        if (device.touch) await expect(page.locator('html')).not.toHaveAttribute('data-note-input-focused', 'true');
        await closeDialog(dialog);
        await expect(opener).toBeFocused();
    });
}

for (const theme of ['midnight', 'light']) {
    test(`notes page saves today's entry and keeps it after reload in ${theme}`, async ({ page }) => {
        await page.addInitScript((value) => localStorage.setItem('the-workbench.theme-preference', value), theme);
        await page.setViewportSize({ width: 390, height: 844 });
        await gotoNotes(page);

        const body = `Walked the dog in ${theme}`;
        const dialog = await openNewEntry(page, { view: 'Daily Notes' });
        await detailsField(dialog).fill(body);
        await addTags(dialog, 'health', 'Family');
        await saveEntry(page);
        await expect(page.getByRole('button', { name: `Edit ${body}`, exact: true })).toBeVisible();
        await expect(page.locator('.local-badge')).toHaveText('Synced');

        await page.reload();
        await expect(page.getByRole('button', { name: `Edit ${body}`, exact: true })).toBeVisible();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(0);
    });
}

test('the Date field picks the day for a new note and a saved note keeps its date', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/notes');
    // The phone rail opens from this button; wait for it so the helper does not race the first render.
    await expect(page.getByRole('button', { name: 'Open navigation', exact: true })).toBeVisible();
    // Pick yesterday, or tomorrow on the 1st, so the day stays in this month's group.
    const now = new Date();
    const todayKey = localDateKey(now);
    const todayLabel = formatEntryDate(todayKey);
    const step = now.getDate() > 1 ? -1 : 1;
    const other = new Date(now);
    other.setDate(other.getDate() + step);
    const otherLabel = formatEntryDate(localDateKey(other));

    await openNewEntry(page, { view: 'Daily Notes' });
    const dialog = entryDialog(page, 'New note');
    const dateField = dialog.getByRole('button', { name: `Date: ${todayLabel}`, exact: true });
    await dateField.click();
    const calendar = page.getByRole('dialog', { name: 'Choose a date' });
    await expect(calendar.getByRole('button', { name: 'Previous month', exact: true })).toBeVisible();
    const todayButton = calendar.getByRole('button', { name: todayLabel, exact: true });
    await expect(todayButton).toHaveAttribute('aria-pressed', 'true');
    await expect(todayButton).toBeFocused();
    await todayButton.press(step > 0 ? 'ArrowRight' : 'ArrowLeft');
    await expect(calendar.getByRole('button', { name: otherLabel, exact: true })).toBeFocused();
    await expect(calendar.getByRole('button', { name: otherLabel, exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
    );
    // Today selects the current day and closes the calendar.
    await calendar.getByRole('button', { name: 'Today', exact: true }).click();
    await expect(calendar).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: `Date: ${todayLabel}`, exact: true })).toBeFocused();
    await dateField.click();
    await calendar.getByRole('button', { name: otherLabel, exact: true }).click();
    await expect(calendar).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: `Date: ${otherLabel}`, exact: true })).toBeFocused();
    await detailsField(dialog).fill('Date chip entry');
    await saveEntry(page);

    // A saved note shows its date without letting it change.
    await clearDateFilter(page);
    await page.getByRole('searchbox', { name: 'Search Daily Notes', exact: true }).fill('Date chip entry');
    await openEntry(page, 'Date chip entry');
    await expect(reader(page).getByRole('paragraph').filter({ hasText: 'Date chip entry' })).toBeVisible();
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    const edit = page.getByRole('dialog');
    await expect(edit).toBeVisible();
    await expect(edit.locator('.chip-static')).toHaveText(`Date: ${otherLabel}`);
    await expect(edit.getByRole('button', { name: /^Date: / })).toHaveCount(0);
    await closeDialog(edit);
});

test('calendar arrow keys move between days wherever focus is in the dialog', async ({ page }) => {
    await page.goto('/notes');
    await openNewEntry(page, { view: 'Daily Notes' });
    const dialog = entryDialog(page, 'New note');
    const dateChip = dialog.getByRole('button', { name: /^Date: / });
    await dateChip.click();
    const calendar = page.getByRole('dialog', { name: 'Choose a date' });
    const previous = calendar.getByRole('button', { name: 'Previous month', exact: true });
    await previous.click();
    await previous.click();
    const shown = (await calendar.locator('.calendar-month strong').textContent()) ?? '';
    const shownDate = new Date(`${shown} 1`);
    const month = String(shownDate.getMonth() + 1).padStart(2, '0');
    const year = String(shownDate.getFullYear());
    await previous.focus();
    await page.keyboard.press('ArrowRight');
    const first = calendar.getByRole('button', { name: `${month}/01/${year}`, exact: true });
    await expect(first).toBeFocused();
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    // The month label is not focusable, so move focus to a month button inside the calendar instead.
    await calendar.getByRole('button', { name: 'Next month', exact: true }).focus();
    await page.keyboard.press('ArrowDown');
    await expect(calendar.getByRole('button', { name: `${month}/08/${year}`, exact: true })).toBeFocused();
    expect(await page.evaluate(() => String(getSelection()))).toBe('');
    // Escape closes only the calendar and returns focus to the chip.
    await page.keyboard.press('Escape');
    await expect(calendar).toHaveCount(0);
    await expect(entryDialog(page, 'New note')).toBeVisible();
    await expect(dateChip).toBeFocused();
});
test('editors keep text open through Escape, backdrop and browser Back', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/notes');
    await openView(page, 'Tasks');
    const dialog = await openNewEntry(page, { view: 'Daily Notes' });
    await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
    const initialBox = await dialog.boundingBox();
    // The dialog keeps a 16px margin on each side of the content width; the reserved scrollbar gutter is excluded.
    const fullWidth = await page.evaluate(() => document.documentElement.getBoundingClientRect().width - 32);
    expect(initialBox?.width).toBeCloseTo(fullWidth, 0);
    const body = detailsField(dialog);
    await body.fill('Draft text must stay open');

    for (let index = 0; index < 3; index += 1) await body.press('Escape');
    await expect(dialog).toBeVisible();
    await expect(body).toHaveValue('Draft text must stay open');
    await page.mouse.click(5, 400);
    await expect(dialog).toBeVisible();
    // Back would leave the editor's route, so the draft guard keeps the editor and the route in place.
    await page.goBack();
    await expect(page).toHaveURL(/\/notes$/);
    await expect(dialog).toBeVisible();

    // The X asks before discarding text.
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog.getByRole('alertdialog')).toBeVisible();
    await expect(body).toHaveValue('Draft text must stay open');
    await dialog.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(dialog).toBeHidden();

    await openNewEntry(page, { space: 'Personal', view: 'Pinned' });
    const solutionDialog = entryDialog(page, 'New solution');
    await expect(solutionDialog).toHaveJSProperty('open', true);
    const solutionBox = await solutionDialog.boundingBox();
    expect(solutionBox?.width).toBeCloseTo(fullWidth, 0);
    await titleField(solutionDialog).fill('Protected solution');
    for (let index = 0; index < 3; index += 1) await titleField(solutionDialog).press('Escape');
    await expect(solutionDialog).toBeVisible();
    await solutionDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(solutionDialog.getByRole('alertdialog')).toBeVisible();
    await solutionDialog.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(solutionDialog).toBeHidden();
});

test('Back after discarding a blocked draft returns to the previous page', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoNotes(page);
    await openView(page, 'Tasks');
    const dialog = await openNewEntry(page, { view: 'Daily Notes' });
    await detailsField(dialog).fill('Draft text must stay open');
    await page.goBack();
    await expect(page).toHaveURL(/\/notes$/);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await dialog.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.goBack();
    await expect(page).toHaveURL(/\/tasks$/);
});

test('solution, note and task editors share the same desktop height', async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const editors = [
        { space: 'Personal' as const, view: 'Pinned', heading: 'New solution' },
        { space: undefined, view: 'Daily Notes', heading: 'New note' },
        { space: undefined, view: 'Global Notes', heading: 'New note' },
        { space: undefined, view: 'Tasks', heading: 'New task' },
    ];

    for (const viewport of [
        { width: 1280, height: 480 },
        { width: 1280, height: 720 },
        { width: 1280, height: 900 },
        { width: 1920, height: 1080 },
    ]) {
        await page.setViewportSize(viewport);
        for (const editor of editors) {
            await page.goto('/notes');
            const dialog = await openNewEntry(page, { space: editor.space, view: editor.view });
            await expect(entryDialog(page, editor.heading)).toBeVisible();
            const body = detailsField(dialog);
            const save = dialog.getByRole('button', { name: 'Save', exact: true });
            const dialogBox = await dialog.boundingBox();
            const bodyBox = await body.boundingBox();
            const saveBox = await save.boundingBox();
            if (!dialogBox || !bodyBox || !saveBox) throw new Error(`${editor.heading} controls are missing.`);
            expect(dialogBox.height).toBeCloseTo(viewport.height - 32, 0);
            expect(bodyBox.height).toBeGreaterThanOrEqual(150);
            // Save sits in the properties header above the body.
            expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(bodyBox.y);
            const overflow = await dialog.evaluate((element) => element.scrollHeight - element.clientHeight);
            expect(overflow).toBeLessThanOrEqual(1);
            expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(dialogBox.y + dialogBox.height);

            const text = Array(40).fill('A paragraph.').join('\n\n');
            await body.fill(text);
            await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
            expect((await dialog.boundingBox())?.height).toBeCloseTo(dialogBox.height, 0);
            const preview = dialog.locator('.markdown-editor-preview');
            await expect(preview).toHaveCSS('overflow-y', 'auto');
            // The preview grows with its text, so the editor panel scrolls rather than the preview.
            const panel = dialog.locator('.entry-main');
            expect(await panel.evaluate((element) => element.scrollHeight)).toBeGreaterThan(
                await panel.evaluate((element) => element.clientHeight)
            );
            const previewBox = await preview.boundingBox();
            const previewSaveBox = await save.boundingBox();
            if (!previewBox || !previewSaveBox) throw new Error(`${editor.heading} preview controls are missing.`);
            expect(previewSaveBox.y + previewSaveBox.height).toBeLessThanOrEqual(previewBox.y);
            await save.scrollIntoViewIfNeeded();
            const visibleSaveBox = await save.boundingBox();
            if (!visibleSaveBox) throw new Error(`${editor.heading} save button is missing.`);
            expect(visibleSaveBox.y + visibleSaveBox.height).toBeLessThanOrEqual(dialogBox.y + dialogBox.height);
            await dialog.getByRole('button', { name: 'Edit', exact: true }).click();
            await expect(body).toHaveValue(text);
            await closeDialog(dialog);
        }
    }
});

test('note sections open and close one at a time in the reader', async ({ page }) => {
    await page.goto('/notes');
    const editor = await openNewEntry(page, { view: 'Daily Notes' });
    await detailsField(editor).fill('## Standup\nNotes one\n\n## Planning\nNotes two\n\n## Follow-up\nNotes three');
    await saveEntry(page);
    await openEntry(page, 'Standup');
    const sections = reader(page).locator('.markdown-section-heading button');
    await expect(sections).toHaveCount(3);
    // Sections start open in the reader, and each one folds on its own.
    for (const section of await sections.all()) await expect(section).toHaveAttribute('aria-expanded', 'true');
    await expect(reader(page).getByText('Notes two', { exact: true })).toBeVisible();
    await sections.nth(1).click();
    await expect(sections.nth(1)).toHaveAttribute('aria-expanded', 'false');
    await expect(reader(page).getByText('Notes two', { exact: true })).toBeHidden();
    await expect(sections.nth(0)).toHaveAttribute('aria-expanded', 'true');
    await expect(reader(page).getByText('Notes three', { exact: true })).toBeVisible();
    await sections.nth(1).click();
    await expect(reader(page).getByText('Notes two', { exact: true })).toBeVisible();
});

test('journal notes preview Markdown safely and preserve edits when saved', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/notes');
    const dialog = await openNewEntry(page, { view: 'Daily Notes' });
    const body = detailsField(dialog);
    const markdown = [
        'A **bold** note.',
        '',
        '- first item',
        '- second item',
        '',
        '[Safe](https://example.com)',
        '[bad](javascript:alert(1))',
        '[data](data:text/html,hi)',
        '',
        '<script>alert(1)</script>',
        '',
        '## First section',
        '[Cross-section][reference]',
        '',
        '## Second section',
        '',
        '## Code sample',
        '```md',
        '## not a section',
        '```',
        '',
        '[reference]: https://example.com/reference',
    ].join('\n');

    await body.fill(markdown);
    await dialog.getByRole('button', { name: 'Preview' }).click();
    const preview = dialog.locator('.markdown-editor-preview');
    await expect(preview.getByText('bold', { exact: true })).toBeVisible();
    await expect(preview.locator('ul li')).toHaveCount(2);
    await expect(preview.getByRole('link', { name: 'Safe' })).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(preview.getByRole('link', { name: 'Cross-section' })).toHaveAttribute(
        'href',
        'https://example.com/reference'
    );
    await expect(preview.getByRole('link', { name: 'bad' })).toHaveCount(0);
    await expect(preview.getByRole('link', { name: 'data' })).toHaveCount(0);
    await expect(preview).toContainText('<script>alert(1)</script>');
    await expect(preview.locator('script')).toHaveCount(0);
    await expect(preview.getByRole('button', { name: 'First section' })).toHaveCount(1);
    await expect(preview.getByRole('button', { name: 'Second section' })).toHaveCount(1);
    await expect(preview.getByRole('button', { name: 'Code sample' })).toHaveCount(1);
    await expect(preview.getByRole('button', { name: 'not a section' })).toHaveCount(0);

    const firstSection = preview.getByRole('button', { name: 'First section', exact: true });
    await firstSection.press('Enter');
    await expect(firstSection).toHaveAttribute('aria-expanded', 'false');
    await expect(preview.getByRole('link', { name: 'Cross-section' })).toBeHidden();
    await firstSection.press('Space');
    await expect(preview.getByRole('link', { name: 'Cross-section' })).toBeVisible();

    await dialog.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(body).toHaveValue(markdown);
    await saveEntry(page);
    // Saved notes show their sections open in the reader, and each one folds on its own.
    await openEntry(page, 'A bold note.');
    const savedSection = reader(page).getByRole('button', { name: 'First section', exact: true });
    await expect(savedSection).toHaveAttribute('aria-expanded', 'true');
    await expect(reader(page).getByRole('link', { name: 'Cross-section' })).toHaveAttribute(
        'href',
        'https://example.com/reference'
    );
    await savedSection.click();
    await expect(reader(page).getByRole('link', { name: 'Cross-section' })).toBeHidden();
    await savedSection.click();
    await expect(reader(page).getByRole('link', { name: 'Cross-section' })).toBeVisible();
});

for (const { theme, width } of [
    { theme: 'midnight', width: 1280 },
    { theme: 'light', width: 390 },
]) {
    test(`Markdown lists keep their markers in note previews and saved notes in ${theme}`, async ({ page }) => {
        await page.addInitScript((value) => localStorage.setItem('the-workbench.theme-preference', value), theme);
        await page.setViewportSize({ width, height: 900 });
        await page.goto('/notes');

        const markdown = [
            'Questions:',
            '- First item',
            '  - Nested item',
            '    - Deep item',
            '- Second item',
            '',
            '3. Third item',
            '4. Fourth item',
        ].join('\n');
        const title = `List markers ${theme}`;
        let dialog = await openNewEntry(page, { view: 'Global Notes' });
        await titleField(dialog).fill(title);
        await detailsField(dialog).fill(markdown);
        await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
        await expectMarkdownListMarkers(dialog.locator('.markdown-editor-preview'));
        await saveEntry(page);
        await openEntry(page, title);
        await expectMarkdownListMarkers(reader(page).locator('.markdown-body'));

        dialog = await openNewEntry(page, { view: 'Daily Notes' });
        await titleField(dialog).fill(title);
        await detailsField(dialog).fill(markdown);
        await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
        await expectMarkdownListMarkers(dialog.locator('.markdown-editor-preview'));
        await saveEntry(page);
        await openEntry(page, title);
        await expectMarkdownListMarkers(reader(page).locator('.markdown-body'));
    });
}

test('note editor fills the phone screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoNotes(page);
    const dialog = await openNewEntry(page, { view: 'Daily Notes' });
    const box = await dialog.boundingBox();
    // The phone editor fills the page's content width.
    const contentWidth = await page.evaluate(() => document.documentElement.getBoundingClientRect().width);
    expect(box?.width).toBeCloseTo(contentWidth, 0);
});

const detailsEditors = [
    ['Daily Notes', 'New note', undefined],
    ['Tasks', 'New task', undefined],
    ['Pinned', 'New solution', 'Personal'],
] as const;

for (const [view, heading, space] of detailsEditors) {
    test(`${heading} Details indents with Tab and shows depth inside the editor`, async ({ page }) => {
        await page.goto('/notes');
        const dialog = await openNewEntry(page, { view, space });
        const body = detailsField(dialog);
        await body.fill('- Parent\n- Child');
        await body.press('Home');
        await body.press('Tab');
        await expect(body).toHaveValue('- Parent\n    - Child');
        await expect(body).toBeFocused();
        const depth = dialog.getByRole('img', { name: 'Indentation depth: 1', exact: true });
        await expect(depth.locator('svg')).toHaveCount(1);
        // The depth arrows sit in the editor's bottom-right corner, over the text area.
        const editor = await dialog.locator('.markdown-editor-compact').boundingBox();
        const depthBox = await depth.boundingBox();
        if (!editor || !depthBox) throw new Error('Indentation depth is not visible.');
        expect(depthBox.y + depthBox.height).toBeLessThanOrEqual(editor.y + editor.height);
        expect(depthBox.y + depthBox.height).toBeGreaterThanOrEqual(editor.y + editor.height - 16);
        await body.press('Shift+Tab');
        await expect(body).toHaveValue('- Parent\n- Child');
        await body.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(0, element.value.length));
        await body.press('Tab');
        await expect(body).toHaveValue('    - Parent\n    - Child');
        await body.press('Shift+Tab');
        await expect(body).toHaveValue('- Parent\n- Child');
    });
}

// Tab indents inside Details and Escape closes the editor, so Shift+Tab on an unindented line is the keyboard way out.
for (const [view, heading, space] of detailsEditors) {
    test(`${heading} Shift+Tab on an unindented line moves focus out of Details`, async ({ page }) => {
        await gotoNotes(page);
        const dialog = await openNewEntry(page, { view, space });
        const body = detailsField(dialog);
        await body.fill('- Parent');
        await body.press('Shift+Tab');
        await expect(body).not.toBeFocused();
        await expect(body).toHaveValue('- Parent');
        await expect(dialog).toBeVisible();
    });
}
test('Add section inserts a heading at the editor cursor', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/notes');
    const dialog = await openNewEntry(page, { view: 'Daily Notes' });
    const body = detailsField(dialog);
    await body.fill('Before after');
    await body.evaluate((textarea: HTMLTextAreaElement) => textarea.setSelectionRange(7, 7));
    await dialog.getByRole('button', { name: 'Add section' }).click();
    await expect(body).toHaveValue('Before \n## Section title\nafter');
    await dialog.getByRole('button', { name: 'Preview' }).click();
    await expect(dialog.getByRole('button', { name: 'Section title' })).toHaveAttribute('aria-expanded', 'true');
});

test('Markdown syntax help supports hover, keyboard and outside dismissal', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('the-workbench.theme-preference', 'midnight'));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/notes');
    await expect(page.locator('html')).toHaveClass(/theme-midnight/);
    const dialog = await openNewEntry(page, { view: 'Daily Notes' });
    const help = dialog.getByRole('button', { name: 'Markdown syntax help' });
    const tooltip = dialog.locator('.markdown-help');
    const body = detailsField(dialog);
    const initialHelpPosition = await help.boundingBox();
    const initialBodyPosition = await body.boundingBox();

    await expect(help).toHaveAttribute('aria-expanded', 'false');
    await expect(help).toHaveAccessibleDescription(/Divider/);
    // Hovering the editor text, away from the help trigger, must not open the help.
    await body.hover({ position: { x: 20, y: 10 } });
    await expect(help).toHaveAttribute('aria-expanded', 'false');
    await help.hover();
    await expect(tooltip).toBeVisible();
    expect(await help.boundingBox()).toEqual(initialHelpPosition);
    expect(await body.boundingBox()).toEqual(initialBodyPosition);
    await expect(tooltip.getByText('---', { exact: true })).toBeVisible();
    await expect(tooltip.getByText('## Section', { exact: true })).toBeVisible();
    await tooltip.hover();
    await expect(tooltip).toBeVisible();
    await page.mouse.move(1, 1);
    await expect(tooltip).toBeHidden();

    await help.focus();
    await expect(tooltip).toBeVisible();
    await help.press('Escape');
    await expect(tooltip).toBeHidden();
    await expect(dialog).toBeVisible();
    await body.focus();
    await help.focus();
    await page.keyboard.press('Tab');
    await expect(tooltip).toBeHidden();

    await body.fill('Draft remains');
    await help.click();
    await expect(help).toHaveAttribute('aria-expanded', 'true');
    await expect(dialog.getByRole('button', { name: 'Edit', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await body.click();
    await expect(tooltip).toBeHidden();
    await expect(body).toHaveValue('Draft remains');
});

test('editor controls avoid native title tooltips', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoNotes(page);
    const dialog = await openNewEntry(page, { view: 'Daily Notes' });
    await expect(dialog.locator('[title]')).toHaveCount(0);
});

test.describe('Markdown syntax help on touch', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

    test('opens in global notes and fits the phone viewport in light mode', async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem('the-workbench.theme-preference', 'light'));
        await gotoNotes(page);
        await expect(page.locator('html')).toHaveClass(/light/);
        await openNewEntry(page, { view: 'Global Notes' });
        const dialog = entryDialog(page, 'New note');
        const help = dialog.getByRole('button', { name: 'Markdown syntax help' });
        // A late font swap changes the label width, so measure after fonts settle.
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await page.waitForTimeout(300);
        const initialHelpPosition = await help.boundingBox();
        await help.tap();
        const tooltip = dialog.getByRole('tooltip');
        await expect(tooltip).toBeVisible();
        expect(await help.boundingBox()).toEqual(initialHelpPosition);
        await expect(tooltip.getByText('---', { exact: true })).toBeVisible();
        const box = await tooltip.boundingBox();
        if (!box) throw new Error('Markdown syntax help is not visible.');
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(390);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(844);
        expect(
            await tooltip.evaluate((element) => {
                const bounds = element.getBoundingClientRect();
                const hit = document.elementFromPoint(bounds.left + 5, bounds.bottom - 5);
                return hit !== null && element.contains(hit);
            })
        ).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(
            0
        );
        await help.tap();
        await expect(help).toHaveAttribute('aria-expanded', 'false');
        await help.tap();
        await expect(help).toHaveAttribute('aria-expanded', 'true');
        await titleField(dialog).tap();
        await expect(tooltip).toBeHidden();
        await expect(dialog).toBeVisible();
    });
});

test('global notes can be searched and reopened without pin controls', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoNotes(page);
    const title = `Global ${Date.now()}`;
    const dialog = await openNewEntry(page, { view: 'Global Notes' });
    await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
    await titleField(dialog).fill(title);
    await detailsField(dialog).fill('Reference for later');
    await addTags(dialog, 'reference');
    await saveEntry(page);
    await openEntry(page, title);
    await expect(reader(page).getByRole('heading', { name: title })).toBeVisible();
    await expect(reader(page).getByRole('button', { name: /^(Pin|Unpin)$/ })).toHaveCount(0);
    // On a phone the reader covers the list, so return to the list before using the group header.
    await reader(page).getByRole('button', { name: 'Back to list', exact: true }).click();

    const group = page.getByRole('region', { name: 'Global', exact: true });
    const header = group.locator('.wb-group-header');
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    await header.click();
    await expect(header).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.wb-list-row', { hasText: title })).toBeHidden();
    await openView(page, 'Daily Notes');
    await openView(page, 'Everything');
    await expect(header).toHaveAttribute('aria-expanded', 'false');
    await openView(page, 'Global Notes');
    await expect(header).toHaveAttribute('aria-expanded', 'false');
    await header.click();
    await expect(page.locator('.wb-list-row', { hasText: title })).toBeVisible();
    await openView(page, 'Daily Notes');
    await openView(page, 'Global Notes');
    await expect(header).toHaveAttribute('aria-expanded', 'true');

    await page.getByRole('searchbox', { name: 'Search Global Notes', exact: true }).fill(title);
    await expect(page.locator('.wb-list-row', { hasText: title })).toBeVisible();
    await page.reload();
    await openView(page, 'Global Notes');
    await openEntry(page, title);
    await expect(reader(page).getByText('Reference for later', { exact: true })).toBeVisible();
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    const edit = page.getByRole('dialog');
    await expect(edit).toBeVisible();
    await expect(detailsField(edit)).toHaveValue('Reference for later');
    await closeDialog(edit);
});

test('global note editor previews Markdown and submits its hidden textarea value', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoNotes(page);
    const dialog = await openNewEntry(page, { view: 'Global Notes' });
    const body = detailsField(dialog);
    await titleField(dialog).fill('Markdown global note');
    await body.fill('A **global** note.');
    await dialog.getByRole('button', { name: 'Preview' }).click();
    await expect(dialog.locator('.markdown-editor-preview').getByText('global', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(body).toHaveValue('A **global** note.');
    await saveEntry(page);

    await openEntry(page, 'Markdown global note');
    await expect(reader(page).locator('strong')).toHaveText('global');
    await page.setViewportSize({ width: 1280, height: 900 });
    const editDialog = await openEntryEditor(page, 'Markdown global note');
    expect((await editDialog.boundingBox())?.height).toBeCloseTo(868, 0);
    await expect(detailsField(editDialog)).toHaveValue('A **global** note.');
});

test('modal opening fades without moving the page', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/notes');
    await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible();
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    await page.evaluate(async () => {
        await Promise.all(
            document
                .getAnimations()
                .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
                // A cancelled animation (element re-rendered mid-fade) rejects; it is finished for this purpose.
                .map((animation) => animation.finished.catch(() => undefined))
        );
    });
    const frames = await page.evaluate(async () => {
        document.body.style.minHeight = '2000px';
        window.scrollTo(0, 600);
        const scrollBefore = window.scrollY;
        const opener = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
            (button) => button.textContent?.trim() === 'New'
        );
        if (!opener) throw new Error('Entry opener is missing.');
        opener.click();
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
        if (!dialog) throw new Error('Entry dialog did not open.');
        const samples: { opacity: number; top: number }[] = [];
        const started = performance.now();
        do {
            samples.push({
                opacity: Number(getComputedStyle(dialog).opacity),
                top: dialog.getBoundingClientRect().top,
            });
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        } while (performance.now() - started < 350);
        return { samples, scrollBefore, scrollAfter: window.scrollY };
    });
    expect(frames.samples[0].opacity).toBeLessThan(0.8);
    expect(frames.samples.at(-1)?.opacity).toBe(1);
    expect(frames.samples.some((sample) => sample.opacity > 0 && sample.opacity < 1)).toBe(true);
    expect(
        Math.max(...frames.samples.map((sample) => sample.top)) -
            Math.min(...frames.samples.map((sample) => sample.top))
    ).toBeLessThanOrEqual(1);
    expect(frames.scrollAfter).toBe(frames.scrollBefore);
    await closeDialog(page.getByRole('dialog'));
});

for (const { theme, width } of [
    { theme: 'midnight', width: 1280 },
    { theme: 'light', width: 390 },
]) {
    test(`dated entries list under their months and the global group collapses on its own in ${theme}`, async ({
        page,
    }) => {
        await page.addInitScript((value) => localStorage.setItem('the-workbench.theme-preference', value), theme);
        await page.setViewportSize({ width, height: 844 });
        await gotoNotes(page);

        const now = new Date();
        const previous = new Date(now);
        previous.setDate(previous.getDate() - 7);
        const dateKey = (date: Date) =>
            `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
        const editedLabel = `${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')}/${now.getFullYear()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const recentBody = `Recent group ${theme} ${Date.now()}`;
        const olderBody = `Older group ${theme} ${Date.now()}`;
        const globalTitle = `Legacy global ${theme} ${Date.now()}`;
        await page.evaluate(
            async ({ today, oldDay, recentBody, olderBody, globalTitle, updatedAt, editedLabel }) => {
                const changes = [
                    {
                        path: '/api/journal/mutations',
                        value: { id: crypto.randomUUID(), entryDate: today, body: recentBody },
                    },
                    {
                        path: '/api/journal/mutations',
                        value: { id: crypto.randomUUID(), entryDate: oldDay, body: olderBody },
                    },
                    {
                        path: '/api/global-notes/mutations',
                        value: {
                            id: crypto.randomUUID(),
                            title: globalTitle,
                            body: 'Legacy global body',
                            pinned: true,
                        },
                    },
                ];
                for (const change of changes) {
                    const response = await fetch(change.path, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            kind: 'save',
                            mutationId: crypto.randomUUID(),
                            baseVersion: 0,
                            tags: [],
                            updatedAt,
                            editedLabel,
                            ...change.value,
                        }),
                    });
                    if (!response.ok) throw new Error(`Fixture save failed with HTTP ${response.status}.`);
                }
            },
            {
                today: dateKey(now),
                oldDay: dateKey(previous),
                recentBody,
                olderBody,
                globalTitle,
                updatedAt: now.toISOString(),
                editedLabel,
            }
        );
        await page.reload();
        await chooseSpace(page, 'Personal');
        await openView(page, 'Daily Notes');

        const recentRow = page.locator('.wb-list-row', { hasText: recentBody });
        const olderRow = page.locator('.wb-list-row', { hasText: olderBody });
        await expect(recentRow).toBeVisible();
        await expect(olderRow).toHaveCount(0);
        await clearDateFilter(page);
        const olderHeader = page.getByRole('button', { name: monthHeaderPattern(previous) });
        if ((await olderHeader.getAttribute('aria-expanded')) !== 'true') await olderHeader.click();
        await expect(olderRow).toBeVisible();

        // The global group sits in the Global view and collapses on its own header.
        await openView(page, 'Global Notes');
        const globalGroup = page.getByRole('region', { name: 'Global', exact: true });
        const globalToggle = globalGroup.locator('.wb-group-header');
        const globalCard = page.locator('.wb-list-row', { hasText: globalTitle });
        await expect(globalToggle).toHaveAttribute('aria-expanded', 'true');
        await expect(globalCard).toBeVisible();
        await expect(recentRow).toHaveCount(0);
        await globalToggle.press('Enter');
        await expect(globalToggle).toHaveAttribute('aria-expanded', 'false');
        await expect(globalCard).toBeHidden();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(0);
    });
}

test('section commentary opens from a rail in each section, and from one rail on a note without sections', async ({
    page,
    context,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/notes');
    const stamp = Date.now();
    const prep = `Interview prep ${stamp}`;
    const plainTitle = `Plain note ${stamp}`;
    const create = async (title: string, body: string) => {
        const dialog = await openNewEntry(page, { view: 'Daily Notes' });
        await titleField(dialog).fill(title);
        await detailsField(dialog).fill(body);
        await saveEntry(page);
    };
    await create(prep, '## My qualifications\nCareer summary\n\n## Questions\nWhat is next?');
    await create(plainTitle, 'No sections in this one');

    await openEntry(page, prep);
    const note = reader(page);
    await expect(note.getByRole('button', { name: /^Add commentary for / })).toHaveCount(2);
    await note.getByRole('button', { name: 'Add commentary for Questions', exact: true }).click();
    const card = note.getByRole('complementary', { name: 'Note for Questions', exact: true });
    await expect(card.getByRole('textbox', { name: 'Note for Questions', exact: true })).toBeFocused();
    await card.getByRole('textbox', { name: 'Note for Questions', exact: true }).fill('Ask about **reporting** first');
    await card.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(card.locator('strong')).toHaveText('reporting');
    await expect(note.getByRole('button', { name: 'Commentary for Questions', exact: true })).toBeVisible();

    // Collapsing the section closes its note, and expanding the section shows it again.
    const heading = note.getByRole('button', { name: 'Questions', exact: true });
    await heading.click();
    await expect(card).toHaveCount(0);
    await heading.click();
    await expect(card).toBeVisible();
    await expect(heading).toHaveAttribute('aria-expanded', 'true');

    await openEntry(page, plainTitle);
    const plain = reader(page);
    await plain.getByRole('button', { name: `Add commentary for ${plainTitle}`, exact: true }).click();
    const plainCard = plain.getByRole('complementary', { name: `Note for ${plainTitle}`, exact: true });
    await context.setOffline(true);
    await plainCard.getByRole('textbox', { name: `Note for ${plainTitle}`, exact: true }).fill('Written offline');
    await plainCard.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(plainCard.getByText('Written offline', { exact: true })).toBeVisible();
    await context.setOffline(false);
    await expect(page.locator('.local-badge')).toHaveText('Synced', { timeout: 45_000 });

    await page.reload();
    await openEntry(page, prep);
    const reloaded = reader(page);
    const reloadedCard = reloaded.getByRole('complementary', { name: 'Note for Questions', exact: true });
    // A saved note stays open with its section.
    await expect(reloadedCard.locator('strong')).toHaveText('reporting');
    // Emptying the note deletes it.
    await reloadedCard.getByRole('button', { name: 'Edit', exact: true }).click();
    await reloadedCard.getByRole('textbox', { name: 'Note for Questions', exact: true }).fill('');
    await reloadedCard.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(reloadedCard).toHaveCount(0);
    await expect(reloaded.getByRole('button', { name: 'Add commentary for Questions', exact: true })).toBeVisible();
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    const { comments } = await (await page.request.get('/api/journal/comments')).json();
    expect(comments.map((comment: { body: string }) => comment.body)).toContain('Written offline');
    expect(comments.map((comment: { body: string }) => comment.body)).not.toContain('Ask about **reporting** first');

    await page.setViewportSize({ width: 390, height: 844 });
    await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
        .toBeLessThanOrEqual(0);
});

test('a section note reopens from its trigger after the section was collapsed', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/notes');
    const title = `Trigger reopen ${Date.now()}`;
    const dialog = await openNewEntry(page, { view: 'Daily Notes' });
    await titleField(dialog).fill(title);
    await detailsField(dialog).fill('## Questions\nWhat is next?');
    await saveEntry(page);
    await openEntry(page, title);
    const note = reader(page);
    await note.getByRole('button', { name: 'Add commentary for Questions', exact: true }).click();
    await note
        .getByRole('complementary', { name: 'Note for Questions', exact: true })
        .getByRole('textbox')
        .fill('Kept');
    await note
        .getByRole('complementary', { name: 'Note for Questions', exact: true })
        .getByRole('button', { name: 'Save', exact: true })
        .click();
    await note.getByRole('button', { name: 'Questions', exact: true }).click();
    await note.getByRole('button', { name: 'Commentary for Questions', exact: true }).click();
    await expect(note.getByRole('complementary', { name: 'Note for Questions', exact: true })).toBeVisible();
});
