import {
    chooseOption,
    chooseSpace,
    clearDateFilter,
    closeDialog,
    detailsField,
    entryDialog,
    expect,
    monthHeaderPattern,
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
const taskRow = (page: Page, title: string) =>
    page.locator('.wb-task-row').filter({ has: page.getByText(title, { exact: true }) });
const searchTasks = (page: Page) => page.getByRole('searchbox', { name: 'Search Tasks', exact: true });
// Scoped to the top bar: an empty list also shows its own "Show N done" button.
const doneToggle = (page: Page) =>
    page.locator('.wb-topbar-right').getByRole('button', { name: /^(Show|Hide) (\d+ )?done$/ });
async function openTask(page: Page, title: string) {
    await taskRow(page, title).locator('.wb-task-select').press('Enter');
    await expect(reader(page)).toBeVisible();
}
async function editTask(page: Page, title: string): Promise<Locator> {
    await openTask(page, title);
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    const dialog = entryDialog(page, 'Edit task');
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

test('a task title opens its editor while the row still opens the reader', async ({ page }) => {
    await page.goto('/tasks');
    await add(page, 'Editable task title');
    await page.getByRole('button', { name: 'Edit Editable task title', exact: true }).click();
    const dialog = entryDialog(page, 'Edit task');
    await expect(titleField(dialog)).toHaveValue('Editable task title');
    await closeDialog(dialog);
    await openTask(page, 'Editable task title');
    await expect(reader(page).getByRole('heading', { name: 'Editable task title', exact: true })).toBeVisible();
});

test('a failed company assignment remains visible in sync status and retries on refresh', async ({ page, request }) => {
    await page.goto('/tasks');
    await chooseSpace(page, 'Personal');
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    await add(page, 'Company assignment retry');
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    const tasks = (await (await request.get('/api/tasks')).json()) as { tasks: ServerTask[] };
    const task = tasks.tasks.find((item) => item.title === 'Company assignment retry');
    expect(task).toBeDefined();
    const companies = (await (await request.get('/api/companies')).json()) as {
        defaults: { home: string; work: string };
        assignments: { itemKind: string; itemId: string; companyId: string | null }[];
    };

    await page.route('**/api/companies/assignments', (route) => route.abort('failed'));
    const dialog = await editTask(page, 'Company assignment retry');
    await chooseOption(dialog, 'Company', 'Microsoft');
    await saveEntry(page);
    await expect
        .poll(() =>
            page.evaluate(
                () => JSON.parse(localStorage.getItem('the-workbench.company-sync-v1') ?? '{}').outbox?.length
            )
        )
        .toBe(1);
    await expect(page.locator('.local-badge')).toHaveText('Sync paused, 1 change waiting');
    const before = (await (await request.get('/api/companies')).json()) as typeof companies;
    expect(before.assignments.find((item) => item.itemKind === 'task' && item.itemId === task!.id)?.companyId).toBe(
        companies.defaults.home
    );

    await page.unroute('**/api/companies/assignments');
    await page.getByRole('button', { name: 'Refresh all', exact: true }).click();
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    const after = (await (await request.get('/api/companies')).json()) as typeof companies;
    expect(after.assignments.find((item) => item.itemKind === 'task' && item.itemId === task!.id)?.companyId).toBe(
        companies.defaults.work
    );
});

test('an offline task without cached companies gets the default in effect when it syncs', async ({
    page,
    context,
    request,
}) => {
    test.setTimeout(60_000);
    await page.goto('/tasks');
    await chooseSpace(page, 'Personal');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    const state = (await (await request.get('/api/companies')).json()) as {
        defaults: { home: string; work: string };
    };
    expect(state.defaults.home).not.toBe(state.defaults.work);
    await page.evaluate(() => localStorage.clear());
    await context.setOffline(true);
    let changed = false;
    try {
        await page.reload();
        await chooseSpace(page, 'Personal');
        await add(page, 'Offline default at sync');
        const change = await request.post('/api/companies/mutations', {
            headers: { Origin: workerOrigin() },
            data: {
                kind: 'default',
                mutationId: crypto.randomUUID(),
                category: 'home',
                expectedCompanyId: state.defaults.home,
                companyId: state.defaults.work,
            },
        });
        expect(change.ok()).toBe(true);
        changed = true;
        await context.setOffline(false);
        await expect
            .poll(
                async () => {
                    const tasks = (await (await request.get('/api/tasks')).json()) as { tasks: ServerTask[] };
                    const id = tasks.tasks.find((item) => item.title === 'Offline default at sync')?.id;
                    const companies = (await (await request.get('/api/companies')).json()) as {
                        assignments: { itemKind: string; itemId: string; companyId: string | null }[];
                    };
                    return companies.assignments.find((item) => item.itemKind === 'task' && item.itemId === id)
                        ?.companyId;
                },
                { timeout: 45_000 }
            )
            .toBe(state.defaults.work);
    } finally {
        await context.setOffline(false);
        if (changed) {
            const restore = await request.post('/api/companies/mutations', {
                headers: { Origin: workerOrigin() },
                data: {
                    kind: 'default',
                    mutationId: crypto.randomUUID(),
                    category: 'home',
                    expectedCompanyId: state.defaults.work,
                    companyId: state.defaults.home,
                },
            });
            expect(restore.ok()).toBe(true);
        }
    }
});

test('a saved no-company choice is retained when the company cache is unavailable', async ({ page, context }) => {
    await page.goto('/tasks');
    await chooseSpace(page, 'Personal');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.evaluate(() => {
        localStorage.removeItem('the-workbench.company-sync-v1');
        localStorage.setItem(
            'the-workbench.entry-draft:new:home',
            JSON.stringify({ title: '', body: '', tags: '', companyId: null, savedAt: new Date().toISOString() })
        );
    });
    await context.setOffline(true);
    await page.reload();
    await chooseSpace(page, 'Personal');
    const dialog = await openNewEntry(page, { view: 'Tasks' });
    await dialog.getByRole('button', { name: 'Restore', exact: true }).click();
    await titleField(dialog).fill('Keep saved company choice');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(
        dialog.getByText('Reconnect and reopen this editor to restore the company saved in this draft.')
    ).toBeVisible();
    await expect(dialog).toBeVisible();
    await context.setOffline(false);
});

test('moves selected steps from an edited undated task into a new dated task', async ({ page, request }) => {
    const sourceId = crypto.randomUUID();
    const response = await request.post('/api/tasks/mutations', {
        headers: { Origin: workerOrigin() },
        data: {
            kind: 'save',
            mutationId: crypto.randomUUID(),
            id: sourceId,
            taskDate: null,
            category: 'home',
            title: 'Undated source',
            body: '## Original\n- [ ] First\n- [x] Second',
            updatedAt: new Date().toISOString(),
        },
    });
    expect(response.ok()).toBe(true);
    await page.goto('/tasks');
    await chooseSpace(page, 'Personal');
    await page
        .getByRole('region', { name: 'No date', exact: true })
        .getByRole('button', { name: /^No date/ })
        .click();
    const sourceEditor = await editTask(page, 'Undated source');
    await titleField(sourceEditor).fill('Edited source');
    await detailsField(sourceEditor).fill('## Work\n- [ ] Edited first\n- [x] Second');
    await sourceEditor.getByRole('button', { name: 'Send steps to new task' }).click();
    const selection = page.getByRole('dialog', { name: 'Send steps to new task' });
    await selection.getByRole('checkbox', { name: 'Second' }).check();
    await selection.getByRole('button', { name: 'Move 1 step' }).click();
    const newTask = entryDialog(page, 'New task');
    await expect(titleField(newTask)).toHaveValue('');
    await expect(detailsField(newTask)).toHaveValue('## Work\n- [x] Second');
    await titleField(newTask).fill('Moved task');
    await newTask.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(newTask).toBeHidden();
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    const result = (await (await request.get('/api/tasks')).json()) as { tasks: ServerTask[] };
    expect(result.tasks.find((task) => task.id === sourceId)).toMatchObject({
        title: 'Edited source',
        taskDate: null,
        body: '## Work\n- [ ] Edited first\n',
    });
    expect(result.tasks.find((task) => task.title === 'Moved task')).toMatchObject({
        taskDate: today(),
        body: '## Work\n- [x] Second',
    });
});

test('copies selected steps into a new task without changing the source', async ({ page, request }) => {
    const sourceId = crypto.randomUUID();
    const response = await request.post('/api/tasks/mutations', {
        headers: { Origin: workerOrigin() },
        data: {
            kind: 'save',
            mutationId: crypto.randomUUID(),
            id: sourceId,
            taskDate: today(),
            category: 'home',
            title: 'Source task',
            body: '## Original\n- [ ] First\n- [x] Second',
            updatedAt: new Date().toISOString(),
        },
    });
    expect(response.ok()).toBe(true);
    await page.goto('/tasks');
    await chooseSpace(page, 'Personal');
    const sourceEditor = await editTask(page, 'Source task');
    await titleField(sourceEditor).fill('Edited source');
    await detailsField(sourceEditor).fill('## Work\n- [ ] Edited first\n- [x] Second');
    await sourceEditor.getByRole('button', { name: 'Send steps to new task' }).click();
    const selection = page.getByRole('dialog', { name: 'Send steps to new task' });
    await selection.getByRole('button', { name: 'Copy', exact: true }).click();
    await selection.getByRole('checkbox', { name: 'Second' }).check();
    await selection.getByRole('button', { name: 'Copy 1 step' }).click();
    const newTask = entryDialog(page, 'New task');
    await expect(detailsField(newTask)).toHaveValue('## Work\n- [x] Second');
    await titleField(newTask).fill('Copied task');
    await newTask.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(newTask).toBeHidden();
    await expect(sourceEditor).toBeVisible();
    const result = (await (await request.get('/api/tasks')).json()) as { tasks: ServerTask[] };
    expect(result.tasks.find((task) => task.id === sourceId)).toMatchObject({
        title: 'Source task',
        taskDate: today(),
        category: 'home',
        body: '## Original\n- [ ] First\n- [x] Second',
    });
    expect(result.tasks.find((task) => task.title === 'Copied task')).toMatchObject({
        taskDate: today(),
        category: 'home',
        body: '## Work\n- [x] Second',
    });
});

test('No date remembers its state across reloads, filters and list views', async ({ page, request }) => {
    const response = await request.post('/api/tasks/mutations', {
        headers: { Origin: workerOrigin() },
        data: {
            kind: 'save',
            mutationId: crypto.randomUUID(),
            id: crypto.randomUUID(),
            taskDate: null,
            category: 'home',
            title: 'Undated preference',
            body: '',
            updatedAt: new Date().toISOString(),
        },
    });
    expect(response.ok()).toBe(true);
    await page.goto('/tasks');
    await chooseSpace(page, 'Personal');
    const section = page.getByRole('region', { name: 'No date' });
    const toggle = section.getByRole('button', { name: /^No date/ });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(taskRow(page, 'Undated preference')).toBeHidden();
    await toggle.click();
    await page.reload();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(taskRow(page, 'Undated preference')).toBeVisible();
    await toggle.click();
    await searchTasks(page).fill('Undated preference');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(taskRow(page, 'Undated preference')).toBeHidden();
    await toggle.click();
    await expect(taskRow(page, 'Undated preference')).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(taskRow(page, 'Undated preference')).toBeHidden();
    await searchTasks(page).clear();
    for (const expanded of [false, true]) {
        if ((await toggle.getAttribute('aria-expanded')) !== String(expanded)) await toggle.click();
        await openView(page, 'Everything');
        await expect(toggle).toHaveAttribute('aria-expanded', String(expanded));
        await openView(page, 'Daily Notes');
        await openView(page, 'Tasks');
        await expect(toggle).toHaveAttribute('aria-expanded', String(expanded));
    }
});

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
        await chooseSpace(page, 'Personal');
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

test('tasks list older months under their headers and the Date field picks a day', async ({ page, request }) => {
    await seed(request, 'Current');
    await seed(request, 'Older', dayOffset(-14));
    await seed(request, 'Work tomorrow', dayOffset(1), 'work');
    await page.goto('/notes');
    await chooseSpace(page, 'Personal');
    await openView(page, 'Tasks');

    await expect(taskRow(page, 'Current')).toBeVisible();
    await expect(taskRow(page, 'Older')).toHaveCount(0);
    await clearDateFilter(page);
    const old = new Date();
    old.setDate(old.getDate() - 14);
    const oldMonth = page.getByRole('button', { name: monthHeaderPattern(old) });
    if ((await oldMonth.getAttribute('aria-expanded')) !== 'true') await oldMonth.click();
    await expect(taskRow(page, 'Older')).toBeVisible();
    await expect(taskRow(page, 'Work tomorrow')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Calendar', exact: true })).toHaveCount(0);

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

    // A saved task shows its editable date.
    const edit = await editTask(page, 'Tomorrow');
    await expect(edit.getByRole('button', { name: `Date: ${formatEntryDate(dayOffset(1))}` })).toBeVisible();
    await closeDialog(edit);
});

test('opening a task month keeps the other month open', async ({ page, request }) => {
    const now = new Date();
    const currentMonth = new Date(now.getFullYear(), now.getMonth() - 1, 15, 12);
    const previous = new Date(now.getFullYear(), now.getMonth() - 2, 15, 12);
    await seed(request, 'Task this month', localDateKey(currentMonth));
    await seed(request, 'Task last month', localDateKey(previous));
    await page.goto('/notes');
    await chooseSpace(page, 'Personal');
    await openView(page, 'Tasks');
    await clearDateFilter(page);
    const current = page.getByRole('button', { name: monthHeaderPattern(currentMonth) });
    const last = page.getByRole('button', { name: monthHeaderPattern(previous) });
    if ((await current.getAttribute('aria-expanded')) !== 'true') await current.click();
    if ((await last.getAttribute('aria-expanded')) !== 'true') await last.click();
    await expect(current).toHaveAttribute('aria-expanded', 'true');
    await expect(last).toHaveAttribute('aria-expanded', 'true');
    await current.click();
    await expect(current).toHaveAttribute('aria-expanded', 'false');
    await expect(last).toHaveAttribute('aria-expanded', 'true');
});

test('current week opens by default even when a future task exists', async ({ page, request }) => {
    await seed(request, 'Current');
    await seed(request, 'Future', dayOffset(14));
    await page.goto('/notes');
    await chooseSpace(page, 'Personal');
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
    await chooseSpace(page, 'Personal');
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
