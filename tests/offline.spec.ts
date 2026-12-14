import { expect, test } from '@playwright/test';
import { chooseSpace, detailsField, openNewEntry, openView, rail, saveEntry, titleField } from './fixtures';
import type { Page } from './fixtures';
import { localDateKey } from '../src/journal';
import type { ServerGlobalNote, ServerIdea, ServerJournalEntry } from '../shared/contracts';
import type { ServerTask } from '../shared/tasks';

/** A list row by its title. The reader's commentary toggle repeats the title, so the search stays inside the list. */
const row = (page: Page, title: string) =>
    page.locator('.wb-list-row').filter({ has: page.getByRole('button', { name: `Edit ${title}`, exact: true }) });

test('first visit prepares a new offline tab, all edit queues survive reload and reconnect once', async ({
    page,
    context,
    request,
}) => {
    test.setTimeout(90_000);
    const suffix = crypto.randomUUID().slice(0, 8);
    const ideaTitle = `Offline idea ${suffix}`;
    const globalTitle = `Offline reference ${suffix}`;
    const taskTitle = `Offline task ${suffix}`;
    const journalBody = `Offline journal ${suffix}`;
    await page.goto('/notes');
    // Solutions exist only in Personal; the space choice is saved, so the offline tab opens in Personal too.
    await chooseSpace(page, 'Personal');
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));

    await context.setOffline(true);
    const offline = await context.newPage();
    await offline.goto('/notes');
    await expect(rail(offline)).toBeVisible();
    await expect(offline.locator('.local-badge')).toHaveText('Offline');

    let dialog = await openNewEntry(offline, { view: 'Daily Notes' });
    await detailsField(dialog).fill(journalBody);
    await saveEntry(offline);
    dialog = await openNewEntry(offline, { view: 'Global Notes' });
    await titleField(dialog).fill(globalTitle);
    await detailsField(dialog).fill('Saved without Internet');
    await saveEntry(offline);
    await offline.reload();
    await expect(row(offline, journalBody)).toBeVisible();
    await openView(offline, 'Global');
    await expect(row(offline, globalTitle)).toBeVisible();

    await offline.goto('/ideas');
    dialog = await openNewEntry(offline);
    await titleField(dialog).fill(ideaTitle);
    await saveEntry(offline);
    await offline.reload();
    await expect(row(offline, ideaTitle)).toBeVisible();

    await offline.goto('/tasks');
    dialog = await openNewEntry(offline);
    await titleField(dialog).fill(taskTitle);
    await saveEntry(offline);
    await offline.getByRole('button', { name: `Complete ${taskTitle}`, exact: true }).click();
    // Completed tasks are hidden by default; show them so the reload check can find the task.
    await offline
        .locator('.wb-topbar')
        .getByRole('button', { name: /^Show \d+ done$/ })
        .click();
    await offline.reload();
    await expect(offline.getByRole('button', { name: `Mark ${taskTitle} incomplete`, exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
    );
    await expect(offline.locator('.local-badge')).toHaveText(/Offline, \d+ changes? waiting/);

    for (const theme of ['Light', 'Midnight']) {
        await offline.getByRole('button', { name: /^Theme:/ }).click();
        await offline.getByRole('radio', { name: theme, exact: true }).click();
        await offline.keyboard.press('Escape');
        const src = theme === 'Light' ? '/favicon-light.svg' : '/favicon.svg';
        await expect(offline.locator('.wb-brand img')).toHaveAttribute('src', src);
        await expect
            .poll(() => offline.locator('.wb-brand img').evaluate((image: HTMLImageElement) => image.naturalWidth))
            .toBeGreaterThan(0);
    }

    await page.close();
    await context.setOffline(false);
    // The first sync after reconnecting can fail while the network comes back; the app retries every 30 seconds.
    await expect(offline.locator('.local-badge')).toHaveText('Synced', { timeout: 45_000 });
    const { ideas } = (await (await request.get('/api/ideas')).json()) as { ideas: ServerIdea[] };
    const { entries } = (await (await request.get('/api/journal')).json()) as { entries: ServerJournalEntry[] };
    const { notes } = (await (await request.get('/api/global-notes')).json()) as { notes: ServerGlobalNote[] };
    const { tasks } = (await (await request.get('/api/tasks')).json()) as { tasks: ServerTask[] };
    expect(ideas.filter((value) => value.title === ideaTitle)).toHaveLength(1);
    expect(entries.find((value) => value.body === journalBody)).toMatchObject({ entryDate: localDateKey() });
    expect(notes.filter((value) => value.title === globalTitle)).toHaveLength(1);
    expect(tasks.filter((value) => value.title === taskTitle)).toHaveLength(1);
    expect(tasks.find((value) => value.title === taskTitle)).toMatchObject({ completed: true });
});

test('a cached shell without downloaded records still allows offline capture', async ({ page, context, request }) => {
    test.setTimeout(60_000);
    await page.goto('/notes');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.evaluate(() => localStorage.clear());
    await context.setOffline(true);
    await page.reload();
    await chooseSpace(page, 'Personal');
    const idea = await openNewEntry(page, { view: 'Everything', kind: 'Solution' });
    await titleField(idea).fill('First local offline idea');
    await saveEntry(page);
    await expect(row(page, 'First local offline idea')).toBeVisible();
    await page.reload();
    await expect(row(page, 'First local offline idea')).toBeVisible();
    await page.goto('/notes');
    const journal = await openNewEntry(page, { view: 'Daily Notes' });
    await detailsField(journal).fill('First local offline journal');
    await saveEntry(page);
    await expect(row(page, 'First local offline journal')).toBeVisible();
    await page.goto('/tasks');
    const task = await openNewEntry(page, { view: 'Tasks' });
    await titleField(task).fill('First local offline task');
    await saveEntry(page);
    await page.reload();
    await expect(page.locator('.wb-task-content', { hasText: 'First local offline task' })).toBeVisible();
    await context.setOffline(false);
    await expect(page.locator('.local-badge')).toHaveText('Synced', { timeout: 45_000 });
    const { tasks } = (await (await request.get('/api/tasks')).json()) as { tasks: ServerTask[] };
    const { entries } = (await (await request.get('/api/journal')).json()) as { entries: ServerJournalEntry[] };
    const taskId = tasks.find((item) => item.title === 'First local offline task')?.id;
    const noteId = entries.find((item) => item.body === 'First local offline journal')?.id;
    expect(taskId).toBeDefined();
    expect(noteId).toBeDefined();
    const companies = (await (await request.get('/api/companies')).json()) as {
        defaults: { home: string };
        assignments: { itemKind: string; itemId: string; companyId: string | null }[];
    };
    expect(companies.assignments).toEqual(
        expect.arrayContaining([
            { itemKind: 'task', itemId: taskId, companyId: companies.defaults.home },
            { itemKind: 'journal', itemId: noteId, companyId: companies.defaults.home },
        ])
    );
});

test('stalled API requests time out, preserve a queued edit and recover without an online event', async ({ page }) => {
    test.setTimeout(50_000);
    await page.goto('/notes');
    await chooseSpace(page, 'Personal');
    await page.goto('/ideas');
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    await page.route('**/api/**', () => undefined);
    const refresh = page.getByRole('button', { name: 'Refresh all', exact: true });
    await refresh.click();
    await expect(refresh).toBeDisabled();
    await expect(refresh).toBeEnabled({ timeout: 13_000 });
    await expect(page.locator('.local-badge')).toHaveText('Sync paused');
    expect(await page.evaluate(() => navigator.onLine)).toBe(true);
    const idea = await openNewEntry(page, { view: 'Everything', kind: 'Solution' });
    await titleField(idea).fill('Saved during Internet outage');
    await saveEntry(page);
    await expect(page.getByRole('button', { name: 'Edit Saved during Internet outage', exact: true })).toBeVisible();
    await expect(page.locator('.local-badge')).toHaveText('Sync paused, 1 change waiting', { timeout: 13_000 });
    await page.unroute('**/api/**');
    await expect(page.locator('.local-badge')).toHaveText('Synced', { timeout: 35_000 });
    const { ideas } = (await (await page.request.get('/api/ideas')).json()) as { ideas: { title: string }[] };
    expect(ideas.filter((idea) => idea.title === 'Saved during Internet outage')).toHaveLength(1);
});
