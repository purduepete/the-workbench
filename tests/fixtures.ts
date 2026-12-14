import { expect, test as base } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

export * from '@playwright/test';

// Each Playwright worker gets its own in-memory server (see playwright.config.ts), so tests never share data.
export const basePort = 4180;
export const defaultOrigin = `http://127.0.0.1:${basePort}`;
export const workerOrigin = (parallelIndex = base.info().parallelIndex) =>
    `http://127.0.0.1:${basePort + parallelIndex}`;

export const test = base.extend({
    baseURL: async ({ baseURL }, provide, testInfo) => {
        await provide(baseURL === defaultOrigin ? workerOrigin(testInfo.parallelIndex) : baseURL);
    },
});

export type Space = 'Personal' | 'Professional';
/** A rail view or solution group, by its visible label (for example "Daily Notes" or "Ferry Tracker"). */
export type View = string;
/** The type choices in the editor's Type select. Only "New" in Everything offers this choice. */
export type EntryKind = 'Note' | 'Task' | 'Global' | 'Solution';

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The left rail with the Space selector, views, solutions and tags. */
export const rail = (page: Page) => page.getByRole('complementary', { name: 'Workbench navigation' });

/** The reading pane for the selected note, solution or task. */
export const reader = (page: Page) => page.getByRole('complementary', { name: /^(Entry|Task) reader$/ });

/** On a phone the rail sits behind the navigation button; open it unless it is already open. */
export async function openRail(page: Page) {
    // On a phone an open reader covers the list header; go back to the list first.
    const back = page.getByRole('button', { name: 'Back to list', exact: true });
    if (await back.isVisible()) await back.click();
    const header = page.getByRole('button', { name: 'New', exact: true });
    await expect(header).toBeVisible();
    const menu = page.getByRole('button', { name: 'Open navigation', exact: true });
    if ((await menu.isVisible()) && (await rail(page).getAttribute('data-open')) === null) await menu.click();
}

/** Closes the phone rail when it is open. The rail covers the backdrop's center, so click its right edge. */
export async function closeRail(page: Page) {
    const backdrop = page.getByRole('button', { name: 'Close navigation', exact: true });
    if (await backdrop.isVisible()) await backdrop.click({ position: { x: 340, y: 40 } });
}

/** The unified entry editor. Pass the heading (for example "New note") to pick one open editor by name. */
export const entryDialog = (page: Page, heading?: string) =>
    page.getByRole('dialog', heading ? { name: heading, exact: true } : undefined);

/** Picks Personal or Professional from the mobile top bar or desktop rail selector. */
export async function chooseSpace(page: Page, space: Space) {
    const mobileTrigger = page.locator('.wb-topbar .wb-mobile-space');
    if (await mobileTrigger.isVisible()) {
        if ((await mobileTrigger.getAttribute('aria-label')) !== `Space: ${space}`) {
            await mobileTrigger.click();
            await page.getByRole('option', { name: space, exact: true }).click();
            await expect(mobileTrigger).toHaveAccessibleName(`Space: ${space}`);
        }
        return;
    }

    await openRail(page);
    const trigger = rail(page).getByRole('button', { name: /^Space: / });
    if ((await trigger.getAttribute('aria-label')) !== `Space: ${space}`) {
        await trigger.click();
        await page.getByRole('option', { name: space, exact: true }).click();
        await expect(trigger).toHaveAccessibleName(`Space: ${space}`);
    }
    await closeRail(page);
}

/** Opens a rail view or solution. */
export async function openView(page: Page, view: View) {
    await openRail(page);
    if (view === 'Pinned') {
        const solutions = rail(page).locator('.wb-solutions-parent');
        if ((await solutions.getAttribute('aria-expanded')) !== 'true') await solutions.click();
    }
    await rail(page)
        .getByRole('button', { name: new RegExp(`^${escapeRegExp(view)}(\\s|$)`) })
        .click();
}

/** Clears the rail's date filter so every dated entry shows, as a user does before browsing older entries. */
export async function clearDateFilter(page: Page) {
    await openRail(page);
    const clear = page
        .getByRole('region', { name: 'Filter by date' })
        .getByRole('button', { name: 'Clear', exact: true });
    await clear.click();
    await closeRail(page);
}

/** Matches a month group header's accessible name, such as "December 2026, 4 entries. Hide 4 entries". */
export function monthHeaderPattern(date: Date) {
    const label = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(date);
    return new RegExp(`^${escapeRegExp(label)}(\\s|,|$)`);
}

/**
 * Starts a new entry with the header's New button. Pass a view to open it first; "kind" applies only in
 * Everything, where the editor offers a Type select. Returns the dialog.
 */
export async function openNewEntry(
    page: Page,
    options: { view?: View; space?: Space; kind?: EntryKind } = {}
): Promise<Locator> {
    if (options.space) await chooseSpace(page, options.space);
    if (options.view) await openView(page, options.view);
    await page.getByRole('button', { name: 'New', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    if (options.kind) await chooseOption(dialog, 'Type', options.kind);
    return dialog;
}

/** Picks an option from a SelectField in the editor or page, such as Type, Solution, Status or Priority. */
export async function chooseOption(scope: Locator | Page, label: string, option: string) {
    const page = 'page' in scope ? scope.page() : scope;
    await scope.getByRole('button', { name: new RegExp(`^${escapeRegExp(label)}: `) }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
}

/**
 * Opens a list row or task by its visible title and waits for the reader to show it. A task's checkbox is named
 * with its title too, so it is excluded.
 */
export async function openEntry(page: Page, title: string) {
    const select = page.locator('.wb-list').getByRole('button', { name: `View ${title}`, exact: true });
    const box = await select.boundingBox();
    if (!box) throw new Error(`Entry ${title} is not visible.`);
    const isTask = await select.evaluate((element) => element.classList.contains('wb-task-select'));
    await select.click({ position: { x: isTask ? 26 : 2, y: box.height / 2 } });
    await expect(reader(page)).toBeVisible();
}

/** Opens an entry in the reader and presses its Edit button. Returns the dialog. */
export async function openEntryEditor(page: Page, title: string): Promise<Locator> {
    await openEntry(page, title);
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    return dialog;
}

/** Saves the open entry editor and waits for it to close. */
export async function saveEntry(page: Page) {
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
}

/** Presses the dialog's Close and, when it asks to discard unsaved text, confirms. */
export async function closeDialog(dialog: Locator) {
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    const discard = dialog.getByRole('button', { name: /^Discard( changes)?$/ });
    if (await discard.isVisible()) await discard.click();
}

export const titleField = (dialog: Locator) => dialog.getByRole('textbox', { name: 'Title', exact: true });
export const detailsField = (dialog: Locator) => dialog.getByRole('textbox', { name: 'Details', exact: true });
export const tagsField = (dialog: Locator) => dialog.getByRole('combobox', { name: 'Tags', exact: true });

/** Adds each tag as a chip. A comma commits the typed text without taking a suggestion. */
export async function addTags(dialog: Locator, ...tags: string[]) {
    const field = tagsField(dialog);
    for (const tag of tags) {
        await field.pressSequentially(tag);
        await field.press(',');
    }
}

/** Attaches an image through the editor's Add image button, using its file chooser. */
export async function addImage(dialog: Locator, file: string) {
    const chooser = dialog.page().waitForEvent('filechooser');
    await dialog.getByRole('button', { name: 'Add image', exact: true }).click();
    await (await chooser).setFiles(file);
}

/** Opens Manage solutions from the rail footer (Home only). */
export async function openManageSolutions(page: Page) {
    await openRail(page);
    await rail(page).getByRole('button', { name: 'Manage solutions', exact: true }).click();
}
