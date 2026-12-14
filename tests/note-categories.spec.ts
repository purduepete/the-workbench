import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
    addTags,
    chooseOption,
    chooseSpace,
    detailsField,
    openEntry,
    openEntryEditor,
    openNewEntry,
    openView,
    reader,
    saveEntry,
    titleField,
} from './fixtures';
import type { Space, View } from './fixtures';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';

const origin = 'http://127.0.0.1:4195';

/** On a phone an open reader covers the header's menu button, so return to the list before opening the rail. */
async function backToList(page: Page) {
    const back = reader(page).getByRole('button', { name: 'Back to list', exact: true });
    if (await back.isVisible()) await back.click();
}

/** Opens a view and starts a new entry there, switching to the given space first. */
async function startNew(page: Page, view: View, space?: Space) {
    await backToList(page);
    if (space) {
        await chooseSpace(page, space);
    }
    return openNewEntry(page, { view });
}
/** A list row by its title. The reader's commentary toggle repeats the title, so the search stays inside the list. */
const row = (page: Page, title: string) =>
    page.locator('.wb-list-row').filter({ has: page.getByRole('button', { name: `Edit ${title}`, exact: true }) });

let child: ChildProcess;
let exited: Promise<unknown>;
test.use({ baseURL: origin, serviceWorkers: 'block' });
test.beforeAll(async () => {
    child = spawn(process.execPath, ['dist-server/server/main.js'], {
        env: { ...process.env, STORAGE_BACKEND: 'memory', PORT: '4195', ALLOWED_ORIGINS: origin },
        stdio: 'ignore',
    });
    exited = new Promise((resolve) => child.on('exit', resolve));
    await expect
        .poll(async () => (await fetch(`${origin}/api/health`).catch(() => null))?.status ?? 0, { timeout: 20_000 })
        .toBe(200);
});
test.afterAll(async () => {
    child.kill();
    await exited;
});

test('global notes show under Everything and Global in both spaces and stay global when edited', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 900 });
    await page.clock.install({ time: new Date('2026-11-06T12:00:00-08:00') });
    await page.goto('/notes');
    // On a phone the rail's buttons only respond after the app has mounted.
    await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Previews', exact: true }).click();

    const dialog = await openNewEntry(page, { view: 'Global Notes' });
    await expect(dialog.getByRole('heading', { name: 'New note', exact: true })).toBeVisible();
    await titleField(dialog).fill('Reference list');
    await saveEntry(page);
    const note = row(page, 'Reference list');
    await expect(note).toBeVisible();

    // Global notes are not filtered by space.
    for (const space of ['Personal', 'Professional'] as const) {
        await chooseSpace(page, space);
        await expect(note).toBeVisible();
    }
    await openView(page, 'Everything');
    await expect(
        page.getByRole('region', { name: 'Global' }).getByRole('button', { name: 'Edit Reference list' })
    ).toBeVisible();
    await openView(page, 'Daily Notes');
    await expect(note).toHaveCount(0);

    // A saved global note has no Date and its type cannot change, so it stays global.
    await openView(page, 'Global Notes');
    const editor = await openEntryEditor(page, 'Reference list');
    await expect(editor.getByRole('heading', { name: 'Edit note', exact: true })).toBeVisible();
    await expect(editor.getByText('Date', { exact: true })).toHaveCount(0);
    await expect(editor.getByRole('button', { name: /^Type: / })).toHaveCount(0);
    await detailsField(editor).fill('Now a global note');
    await saveEntry(page);
    await expect(note).toContainText('Now a global note');
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    const { notes } = await (await page.request.get('/api/global-notes')).json();
    const { entries } = await (await page.request.get('/api/journal')).json();
    const saved = notes.find((value: { title: string }) => value.title === 'Reference list');
    expect(saved).toMatchObject({ body: 'Now a global note' });
    expect(entries.filter((value: { id: string }) => value.id === saved.id)).toEqual([]);
});
test('a day holds several titled notes in Professional and Personal and they delete one at a time', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install({ time: new Date('2026-11-06T12:00:00-08:00') });
    await page.goto('/notes');
    const create = async (space: Space, heading: string, details: string) => {
        const dialog = await startNew(page, 'Daily Notes', space);
        await expect(dialog.getByRole('button', { name: 'Date: 11/06/2026', exact: true })).toBeVisible();
        await titleField(dialog).fill(heading);
        await detailsField(dialog).fill(details);
        await saveEntry(page);
    };
    await create('Professional', 'Standup', 'Standup details');
    await create('Professional', 'Retro', 'Retro details');
    await create('Personal', '', 'Groceries to buy');

    // The last note was saved in Personal, so switch to Professional: its list holds only the Professional notes.
    await chooseSpace(page, 'Professional');
    await expect(row(page, 'Standup')).toBeVisible();
    await expect(row(page, 'Retro')).toBeVisible();
    await expect(row(page, 'Groceries to buy')).toHaveCount(0);
    await chooseSpace(page, 'Personal');
    await expect(row(page, 'Groceries to buy')).toBeVisible();
    await expect(row(page, 'Standup')).toHaveCount(0);
    await chooseSpace(page, 'Professional');

    const retro = await openEntryEditor(page, 'Retro');
    await expect(titleField(retro)).toHaveValue('Retro');
    await expect(detailsField(retro)).toHaveValue('Retro details');
    await titleField(retro).fill('Retro notes');
    await saveEntry(page);
    await expect(row(page, 'Retro notes')).toBeVisible();

    await openEntry(page, 'Standup');
    await reader(page).getByRole('button', { name: 'More actions', exact: true }).click();
    const actions = page.getByLabel('Reader actions');
    await actions.getByRole('button', { name: 'Delete', exact: true }).click();
    await actions.getByRole('button', { name: 'Confirm delete', exact: true }).click();
    await expect(row(page, 'Standup')).toHaveCount(0);

    await create('Personal', '', 'Evening walk');
    await expect(row(page, 'Evening walk')).toBeVisible();
    await expect(page.locator('.local-badge')).toHaveText('Synced');
    const journal = await (await page.request.get('/api/journal')).json();
    const live = journal.entries.filter(
        (entry: { entryDate: string; deleted: boolean }) => entry.entryDate === '2026-11-06' && !entry.deleted
    );
    expect(live).toHaveLength(3);
    expect(live.map((entry: { title: string; category: string | null }) => [entry.title, entry.category])).toEqual(
        expect.arrayContaining([
            ['Retro notes', 'work'],
            ['', 'home'],
            ['', 'home'],
        ])
    );
});

for (const theme of ['midnight', 'light']) {
    test(`daily notes keep their sections, titles and tags online and offline in ${theme}`, async ({
        page,
        context,
    }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        // Online and offline phases on each theme take longer than the default 30 seconds.
        test.setTimeout(60_000);
        await page.clock.setFixedTime(
            new Date(theme === 'midnight' ? '2026-11-04T12:00:00-08:00' : '2026-11-05T12:00:00-08:00')
        );
        await page.addInitScript((theme) => localStorage.setItem('the-workbench.theme-preference', theme), theme);
        await page.setViewportSize({ width: theme === 'light' ? 390 : 1280, height: 900 });
        await page.goto('/notes');
        await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Previews', exact: true }).click();
        await page.evaluate(() => document.fonts.ready);
        // The page toolbar has no calendar; new notes pick their day from the editor's Date field.
        await expect(page.locator('.notes-actions')).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Calendar', exact: true })).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);

        const today = theme === 'midnight' ? '11/04/2026' : '11/05/2026';
        const dialog = await openNewEntry(page, { view: 'Everything' });
        await expect(detailsField(dialog)).toBeFocused();
        const date = dialog.getByRole('button', { name: `Date: ${today}`, exact: true });
        await expect(date).toBeVisible();
        // Global notes have no date, so the Date field appears only for dated notes.
        for (const [kind, dated] of [
            ['Global', false],
            ['Note', true],
        ] as const) {
            await chooseOption(dialog, 'Type', kind);
            await expect(date).toHaveCount(dated ? 1 : 0);
        }
        const save = () => dialog.getByRole('button', { name: 'Save', exact: true }).click();

        await titleField(dialog).fill(`Work plan ${theme}`);
        await addTags(dialog, 'work-tag');
        await save();
        await expect(dialog.getByRole('alert')).toHaveText('Write details before saving this note.');
        await detailsField(dialog).fill(`Daily work ${theme}`);
        await saveEntry(page);

        const home = await startNew(page, 'Daily Notes', 'Personal');
        await detailsField(home).fill(`Daily home ${theme}`);
        await addTags(home, 'home-tag');
        await saveEntry(page);

        const other = await startNew(page, 'Everything');
        await chooseOption(other, 'Type', 'Global');
        await detailsField(other).fill(`Daily other ${theme}`);
        await addTags(other, 'other-tag');
        await saveEntry(page);

        const daily = row(page, `Work plan ${theme}`);
        const homeRow = row(page, `Daily home ${theme}`);
        const globalRow = row(page, `Daily other ${theme}`);
        await expect(homeRow).toBeVisible();
        await expect(daily).toHaveCount(0);
        // Global notes show in both spaces.
        await expect(globalRow).toBeVisible();
        await backToList(page);
        await chooseSpace(page, 'Professional');
        await expect(daily).toBeVisible();
        await expect(homeRow).toHaveCount(0);
        await expect(globalRow).toBeVisible();
        const ids = await page.locator('.wb-list [id]').evaluateAll((nodes) => nodes.map((node) => node.id));
        expect(new Set(ids).size).toBe(ids.length);
        await expect(page.locator('.local-badge')).toHaveText('Synced');

        await context.setOffline(true);
        const edit = await openEntryEditor(page, `Work plan ${theme}`);
        await expect(titleField(edit)).toHaveValue(`Work plan ${theme}`);
        await expect(edit.getByRole('button', { name: 'Remove tag work-tag', exact: true })).toBeVisible();
        await detailsField(edit).fill(`Daily work ${theme} offline`);
        await saveEntry(page);
        await expect(daily).toContainText(`Daily work ${theme} offline`);
        const extra = await startNew(page, 'Daily Notes');
        await titleField(extra).fill(`Offline extra ${theme}`);
        await detailsField(extra).fill(`Second work note ${theme}`);
        await saveEntry(page);
        await expect(row(page, `Offline extra ${theme}`)).toBeVisible();
        await context.setOffline(false);
        await expect(page.locator('.local-badge')).toHaveText('Synced');
        await page.reload();
        await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible();

        // Emptying the details of a saved note deletes it after a confirmation.
        await backToList(page);
        await chooseSpace(page, 'Personal');
        const homeEdit = await openEntryEditor(page, `Daily home ${theme}`);
        await detailsField(homeEdit).fill('');
        await homeEdit.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(homeEdit.getByRole('alert')).toHaveText('This note has no details. Save again to delete it.');
        await saveEntry(page);
        await expect(homeRow).toHaveCount(0);
        await expect(page.locator('.local-badge')).toHaveText('Synced');

        const journal = await (await page.request.get('/api/journal')).json();
        const find = (body: string) => journal.entries.find((entry: { body: string }) => entry.body === body);
        expect(find(`Daily work ${theme} offline`)).toMatchObject({
            title: `Work plan ${theme}`,
            category: 'work',
            tags: ['work-tag'],
            version: 2,
        });
        expect(find(`Second work note ${theme}`)).toMatchObject({ title: `Offline extra ${theme}`, category: 'work' });
        expect(find(`Daily other ${theme}`)).toBeUndefined();
        const { notes } = await (await page.request.get('/api/global-notes')).json();
        expect(notes.find((note: { title: string }) => note.title === `Daily other ${theme}`)).toMatchObject({
            tags: ['other-tag'],
        });
        expect(
            journal.entries.some(
                (entry: { body: string; deleted: boolean }) =>
                    entry.body.includes(`Daily home ${theme}`) && !entry.deleted
            )
        ).toBe(false);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
}
