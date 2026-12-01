import {
    chooseSpace,
    closeDialog,
    detailsField,
    entryDialog,
    expect,
    openEntry,
    openNewEntry,
    openView,
    reader,
    rail,
    saveEntry,
    test,
    titleField,
    workerOrigin,
} from './fixtures';
import type { APIRequestContext, Locator, Page } from './fixtures';
import { taskLimits } from '../shared/tasks';
import type { ServerTask } from '../shared/tasks';
import { formatEntryDate, localDateKey } from '../src/journal';

const today = () => localDateKey();
const dayOffset = (offset: number) => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return localDateKey(date);
};
async function seed(request: APIRequestContext, title: string, taskDate = today(), category = 'home') {
    const response = await request.post('/api/tasks/mutations', {
        headers: { Origin: workerOrigin() },
        data: {
            kind: 'save',
            mutationId: crypto.randomUUID(),
            id: crypto.randomUUID(),
            taskDate,
            category,
            title,
            body: '',
            updatedAt: new Date().toISOString(),
        },
    });
    expect(response.ok()).toBe(true);
}
async function seedIdea(request: APIRequestContext, title: string) {
    const now = new Date().toISOString();
    const response = await request.post('/api/mutations', {
        headers: { Origin: workerOrigin() },
        data: {
            kind: 'create',
            mutationId: crypto.randomUUID(),
            id: crypto.randomUUID(),
            createdAt: now,
            fields: {
                title,
                body: 'Idea details remain on the idea.',
                tags: [],
                pinned: false,
                archived: false,
                solution: null,
                status: 'n/a',
                updatedAt: now,
            },
        },
    });
    expect(response.ok()).toBe(true);
}
const taskRow = (page: Page, title: string) =>
    page.locator('.wb-task-row').filter({ has: page.getByText(title, { exact: true }) });
const searchTasks = (page: Page) => page.getByRole('searchbox', { name: 'Search Tasks', exact: true });
// Scoped to the top bar: an empty list also shows its own "Show N done" button.
const doneToggle = (page: Page) =>
    page.locator('.wb-topbar-right').getByRole('button', { name: /^(Show|Hide) (\d+ )?done$/ });
async function openTask(page: Page, title: string) {
    await taskRow(page, title).locator('.wb-task-content').click();
    await expect(reader(page)).toBeVisible();
}
async function editTask(page: Page, title: string): Promise<Locator> {
    await openTask(page, title);
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    const dialog = entryDialog(page, 'Edit task');
    await expect(dialog).toBeVisible();
    return dialog;
}
/** Opens the solution in Everything and uses its reader's More actions > Create task. */
async function createTaskFromSolution(page: Page, title: string): Promise<Locator> {
    await openView(page, 'Everything');
    await openEntry(page, title);
    await reader(page).getByRole('button', { name: 'More actions', exact: true }).click();
    await page.getByLabel('Reader actions').getByRole('button', { name: 'Create task', exact: true }).click();
    const dialog = entryDialog(page, 'New task');
    await expect(dialog).toBeVisible();
    return dialog;
}
async function add(page: Page, title: string) {
    const dialog = await openNewEntry(page, { view: 'Tasks' });
    await titleField(dialog).fill(title);
    await saveEntry(page);
    await expect(taskRow(page, title)).toBeVisible();
}

test.beforeEach(async ({ request }) => {
    const response = await request.get('/api/tasks');
    const result = (await response.json()) as { tasks: ServerTask[] };
    for (const task of result.tasks.filter((value) => !value.deleted)) {
        const deleted = await request.post('/api/tasks/mutations', {
            headers: { Origin: workerOrigin() },
            data: {
                kind: 'delete',
                mutationId: crypto.randomUUID(),
                id: task.id,
                taskDate: task.taskDate,
            },
        });
        expect(deleted.ok()).toBe(true);
    }
});

test('creates a task from a solution without changing the solution', async ({ page, request }) => {
    const title = 'Turn this idea into work';
    await page.goto('/notes');
    await chooseSpace(page, 'Home');
    const solution = await openNewEntry(page, { view: 'Everything', kind: 'Solution' });
    await titleField(solution).fill(title);
    await detailsField(solution).fill('Keep this idea detail.');
    await saveEntry(page);
    await expect(page.locator('.local-badge')).toHaveText('Synced');

    const dialog = await createTaskFromSolution(page, title);
    await expect(titleField(dialog)).toHaveValue(title);
    await expect(detailsField(dialog)).toHaveValue('Keep this idea detail.');
    await expect(dialog.getByText(formatEntryDate(today()), { exact: true })).toBeVisible();
    await closeDialog(dialog);
    await expect(dialog).toBeHidden();
    const afterCancel = (await (await request.get('/api/tasks')).json()) as { tasks: ServerTask[] };
    expect(afterCancel.tasks.filter((task) => !task.deleted)).toHaveLength(0);

    await openView(page, 'Everything');
    await openEntry(page, title);
    await expect(reader(page)).toContainText('Keep this idea detail.');
    const again = await createTaskFromSolution(page, title);
    await expect(titleField(again)).toHaveValue(title);
    const taskTitle = `${title} follow-up`;
    await titleField(again).fill(taskTitle);
    await saveEntry(page);
    await expect(taskRow(page, taskTitle)).toBeVisible();
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    await page.reload();
    await expect(taskRow(page, taskTitle)).toBeVisible();
    const afterSave = (await (await request.get('/api/tasks')).json()) as { tasks: ServerTask[] };
    expect(afterSave.tasks.filter((task) => !task.deleted)).toMatchObject([
        { title: taskTitle, taskDate: today(), category: 'home', body: 'Keep this idea detail.' },
    ]);

    await openView(page, 'Everything');
    await openEntry(page, title);
    await expect(reader(page)).toContainText('Keep this idea detail.');
});

test('creates an offline task from a maximum-length solution title', async ({ page, context, request }) => {
    const prefix = 'Long idea ';
    const title = prefix + 'x'.repeat(taskLimits.title - prefix.length);
    await seedIdea(request, title);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/notes');
    await chooseSpace(page, 'Home');
    await openView(page, 'Everything');
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    await page.waitForFunction(() => localStorage.getItem('the-workbench.tasks-sync') !== null);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload();
    await openView(page, 'Everything');
    await expect(page.locator('.wb-list-row').filter({ hasText: title })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    await context.setOffline(true);
    const dialog = await createTaskFromSolution(page, title);
    await expect(titleField(dialog)).toHaveValue(title);
    await expect(detailsField(dialog)).toHaveValue('Idea details remain on the idea.');
    await saveEntry(page);
    await expect(taskRow(page, title)).toBeVisible();
    await page.reload();
    await openView(page, 'Tasks');
    await expect(taskRow(page, title)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await context.setOffline(false);
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    const synced = (await (await request.get('/api/tasks')).json()) as { tasks: ServerTask[] };
    expect(synced.tasks.filter((task) => !task.deleted)).toMatchObject([
        { title, taskDate: today(), category: 'home', body: 'Idea details remain on the idea.' },
    ]);
});

for (const device of [
    { name: 'iPhone', platform: 'iPhone', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)', mobile: true },
    {
        name: 'desktop-UA iPad',
        platform: 'MacIntel',
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)',
        mobile: false,
    },
]) {
    test.describe(`idea-based task on ${device.name}`, () => {
        test.use({ hasTouch: true, isMobile: device.mobile });

        test('opens without focusing an editable field', async ({ page, request }) => {
            const title = `Task from ${device.name}`;
            await seedIdea(request, title);
            await page.addInitScript(({ platform, userAgent }) => {
                Object.defineProperty(navigator, 'platform', { value: platform });
                Object.defineProperty(navigator, 'userAgent', { value: userAgent });
                Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
            }, device);
            await page.setViewportSize(device.mobile ? { width: 390, height: 844 } : { width: 1024, height: 768 });
            await page.goto('/notes');
            await chooseSpace(page, 'Home');
            await page.evaluate(() => {
                document.addEventListener('focusin', (event) => {
                    if (
                        event.target instanceof Element &&
                        event.target.matches('dialog input, dialog textarea, dialog [contenteditable]')
                    ) {
                        document.documentElement.dataset.taskInputFocused = 'true';
                    }
                });
            });
            const dialog = await createTaskFromSolution(page, title);
            await expect(dialog).toBeFocused();
            await expect(titleField(dialog)).toHaveValue(title);
            await expect(page.locator('html')).not.toHaveAttribute('data-task-input-focused', 'true');
            await closeDialog(dialog);
            await expect(dialog).toBeHidden();
        });
    });
}

test('sync status sits in the rail footer on Notes and Tasks, and phones open it from the navigation button', async ({
    page,
}) => {
    for (const width of [1280, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        for (const path of ['/notes', '/tasks']) {
            await page.goto(path);
            const status = rail(page).locator('.local-badge');
            await expect(status).toHaveText('Synced');
            await expect(status).toBeVisible();
        }
    }
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto('/tasks');
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
    await expect(rail(page).locator('.local-badge')).toBeVisible();
});
for (const theme of ['midnight', 'light']) {
    test(`tasks save, complete, edit and fit phone/desktop in ${theme}`, async ({ page }) => {
        await page.addInitScript((value) => localStorage.setItem('the-workbench.theme-preference', value), theme);
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.goto('/notes');
        await chooseSpace(page, 'Home');
        await openView(page, 'Tasks');
        const title = `Home ${theme}`;
        await add(page, title);
        await taskRow(page, title).locator('.wb-task-check').click();
        // Completed tasks stay hidden until Show done is pressed.
        await expect(taskRow(page, title)).toHaveCount(0);
        await doneToggle(page).click();
        const row = taskRow(page, title);
        await expect(row.getByRole('button', { name: `Mark ${title} incomplete`, exact: true })).toHaveAttribute(
            'aria-pressed',
            'true'
        );
        await expect(row.locator('.wb-task-content strong')).toHaveCSS('text-decoration-line', 'line-through');
        await row.getByRole('button', { name: `Mark ${title} incomplete`, exact: true }).click();
        await expect(row.getByRole('button', { name: `Complete ${title}`, exact: true })).toHaveAttribute(
            'aria-pressed',
            'false'
        );
        const dialog = await editTask(page, title);
        const viewport = page.viewportSize();
        const box = await dialog.boundingBox();
        expect(box?.height ?? 0).toBeLessThanOrEqual((viewport?.height ?? 0) - 32 + 1);
        await detailsField(dialog).fill('Edited details stay with the task');
        await saveEntry(page);
        await openTask(page, title);
        await expect(reader(page)).toContainText('Edited details stay with the task');
        await page.reload();
        await openTask(page, title);
        await expect(reader(page)).toContainText('Edited details stay with the task');
        for (const width of [390, 768, 1280, 1440, 1920]) {
            await page.setViewportSize({ width, height: 900 });
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
            ).toBeLessThanOrEqual(0);
        }
        await openTask(page, title);
        await reader(page).getByRole('button', { name: 'More actions', exact: true }).click();
        const actions = page.getByLabel('Reader actions');
        await actions.getByRole('button', { name: 'Delete', exact: true }).click();
        await actions.getByRole('button', { name: 'Confirm delete', exact: true }).click();
        await expect(taskRow(page, title)).toHaveCount(0);
    });
}

test('current week opens by default, older weeks start collapsed, and the Date field picks a day', async ({
    page,
    request,
}) => {
    await seed(request, 'Current');
    await seed(request, 'Older', dayOffset(-14));
    await seed(request, 'Work tomorrow', dayOffset(1), 'work');
    await page.goto('/notes');
    await chooseSpace(page, 'Home');
    await openView(page, 'Tasks');

    const weeks = page.locator('.wb-week-header');
    await expect(weeks).toHaveCount(2);
    await expect(weeks.nth(0)).toHaveAttribute('aria-expanded', 'true');
    await expect(weeks.nth(1)).toHaveAttribute('aria-expanded', 'false');
    await expect(taskRow(page, 'Current')).toBeVisible();
    await expect(taskRow(page, 'Older')).toHaveCount(0);
    await expect(taskRow(page, 'Work tomorrow')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Calendar', exact: true })).toHaveCount(0);

    await weeks.nth(1).click();
    await expect(weeks.nth(1)).toHaveAttribute('aria-expanded', 'true');
    await expect(taskRow(page, 'Older')).toBeVisible();
    await expect(weeks.nth(0)).toHaveAttribute('aria-expanded', 'false');

    // New opens on today; the Date field can move the task to an older day.
    const editor = await openNewEntry(page, { view: 'Tasks' });
    await expect(editor.getByRole('button', { name: `Date: ${formatEntryDate(today())}`, exact: true })).toBeVisible();
    await editor.getByRole('button', { name: `Date: ${formatEntryDate(today())}`, exact: true }).click();
    const calendar = page.getByRole('dialog', { name: 'Choose a date' });
    if (dayOffset(-14).slice(0, 7) !== today().slice(0, 7))
        await calendar.getByRole('button', { name: 'Previous month', exact: true }).click();
    await calendar.getByRole('button', { name: formatEntryDate(dayOffset(-14)), exact: true }).click();
    await expect(calendar).toHaveCount(0);
    await expect(
        editor.getByRole('button', { name: `Date: ${formatEntryDate(dayOffset(-14))}`, exact: true })
    ).toBeVisible();
    await closeDialog(editor);

    // A day with no tasks comes from the editor's Date field, using the keyboard.
    const tomorrow = await openNewEntry(page, { view: 'Tasks' });
    await tomorrow.getByRole('button', { name: /^Date: / }).click();
    const picker = page.getByRole('dialog', { name: 'Choose a date' });
    await picker.getByRole('button', { name: formatEntryDate(today()), exact: true }).press('ArrowRight');
    // Enter on the focused day chooses it, the same as a click.
    await expect(picker.getByRole('button', { name: formatEntryDate(dayOffset(1)), exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(picker).toHaveCount(0);
    await expect(
        tomorrow.getByRole('button', { name: `Date: ${formatEntryDate(dayOffset(1))}`, exact: true })
    ).toBeVisible();
    await titleField(tomorrow).fill('Tomorrow');
    await saveEntry(page);
    await searchTasks(page).fill('Tomorrow');
    await expect(taskRow(page, 'Tomorrow')).toBeVisible();

    // A saved task shows its date without letting it change.
    const edit = await editTask(page, 'Tomorrow');
    await expect(edit.locator('.chip-static')).toHaveText(`Date: ${formatEntryDate(dayOffset(1))}`);
    await expect(edit.getByRole('button', { name: /^Date: / })).toHaveCount(0);
    await closeDialog(edit);
});

test.fixme('current week opens by default even when a future task exists', async ({ page, request }) => {
    // Bug: TaskList (src/WorkbenchShell.tsx:2099) opens only the week of the newest task, so a future-dated
    // task takes that slot and today's week stays collapsed.
    await seed(request, 'Current');
    await seed(request, 'Future', dayOffset(14));
    await page.goto('/notes');
    await chooseSpace(page, 'Home');
    await openView(page, 'Tasks');
    await expect(taskRow(page, 'Current')).toBeVisible();
});

test('calendar Today selects the current day and closes only the calendar', async ({ page }) => {
    await page.goto('/tasks');
    const editor = await openNewEntry(page);
    await editor.getByRole('button', { name: /^Date: / }).click();
    const calendar = page.getByRole('dialog', { name: 'Choose a date' });
    const yesterday = formatEntryDate(dayOffset(-1));
    const currentDay = formatEntryDate(today());
    await calendar.getByRole('button', { name: currentDay, exact: true }).press('ArrowLeft');
    await expect(calendar.getByRole('button', { name: yesterday, exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
    );
    await calendar.getByRole('button', { name: 'Today', exact: true }).click();
    await expect(calendar).toHaveCount(0);
    await expect(editor).toBeVisible();
    await expect(editor.getByRole('button', { name: /^Date: / })).toHaveAccessibleName(`Date: ${currentDay}`);
    await closeDialog(editor);
    await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('completing hides a task until Show done, and search filters the list', async ({ page, request }) => {
    for (const title of ['First', 'Second', 'Third']) await seed(request, title);
    await page.goto('/notes');
    await chooseSpace(page, 'Home');
    await openView(page, 'Tasks');
    await expect(page.locator('.wb-task-row')).toHaveCount(3);
    await taskRow(page, 'First').locator('.wb-task-check').click();
    await expect(taskRow(page, 'First')).toHaveCount(0);
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    await page.reload();
    await expect(taskRow(page, 'First')).toHaveCount(0);
    await doneToggle(page).click();
    await expect(
        taskRow(page, 'First').getByRole('button', { name: 'Mark First incomplete', exact: true })
    ).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(
        taskRow(page, 'First').getByRole('button', { name: 'Mark First incomplete', exact: true })
    ).toHaveAttribute('aria-pressed', 'true');
    await searchTasks(page).fill('First');
    await expect(page.locator('.wb-task-row')).toHaveCount(1);
    await searchTasks(page).fill('Nothing matches');
    await expect(page.getByText('No tasks match this search.')).toBeVisible();
});

test('task drafts need a confirm before closing, and offline capture survives reload', async ({ page, context }) => {
    await page.goto('/tasks');
    const dialog = await openNewEntry(page, { view: 'Tasks' });
    await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
    // Desktop editors fill the window with a 16px margin (src/styles.css, .dialog-backdrop.entry-dialog); same bounds as editor-size.spec.ts.
    const viewportWidth = page.viewportSize()?.width ?? 0;
    await expect.poll(async () => (await dialog.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(viewportWidth - 48);
    expect((await dialog.boundingBox())?.width ?? 0).toBeLessThanOrEqual(viewportWidth - 32);
    const body = detailsField(dialog);
    await body.fill('Body-only protected draft');
    await body.press('Escape');
    const confirm = dialog.getByRole('alertdialog');
    await expect(confirm).toBeVisible();
    await page.mouse.click(5, 400);
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Keep editing', exact: true }).click();
    await expect(confirm).toBeHidden();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload();
    await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible();
    await context.setOffline(true);
    await add(page, 'Offline task');
    await page.reload();
    await expect(taskRow(page, 'Offline task')).toBeVisible();
    await context.setOffline(false);
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    await page.reload();
    await expect(taskRow(page, 'Offline task')).toBeVisible();
});
