import { chooseSpace, detailsField, openNewEntry, openEntry, reader, saveEntry, titleField } from './fixtures';
import type { EntryKind, Space, View } from './fixtures';
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';

const origin = 'http://127.0.0.1:4193';
test.use({ serviceWorkers: 'block' });
let child: ChildProcess;
let exited: Promise<unknown>;
test.beforeAll(async () => {
    child = spawn(process.execPath, ['dist-server/server/main.js'], {
        env: {
            ...process.env,
            STORAGE_BACKEND: 'memory',
            PORT: '4193',
            ALLOWED_ORIGINS: origin,
            ONEDRIVE_CLIENT_ID: 'c0a99a60-f88b-4c7a-b373-af219b450399',
            ONEDRIVE_TENANT_ID: 'consumers',
            ONEDRIVE_BASE_URL: 'https://onedrive.live.com/picker',
        },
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

/** Each entry kind, where it is made and how its rows are named in the list. */
const editors: { name: string; view: View; space: Space; kind?: EntryKind; api: string; task?: boolean }[] = [
    { name: 'solution', view: 'Everything', space: 'Personal', kind: 'Solution', api: 'ideas' },
    { name: 'task', view: 'Tasks', space: 'Professional', api: 'tasks', task: true },
    { name: 'daily note', view: 'Daily Notes', space: 'Professional', api: 'journal' },
    { name: 'global note', view: 'Global Notes', space: 'Professional', api: 'global-notes' },
];

/** Opens a list row by title. Task rows also have a "Complete <title>" check button, so tasks match by their content. */
async function openRow(page: Page, title: string, task?: boolean) {
    if (!task) return openEntry(page, title);
    await page.getByRole('button', { name: `View ${title}`, exact: true }).press('Enter');
    await expect(reader(page)).toBeVisible();
}

for (const editor of editors) {
    test(`shows clickable authenticated thumbnails in a ${editor.name} without saving temporary URLs`, async ({
        page,
    }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.route('**/assets/dist-*.js', (route) =>
            route.fulfill({
                contentType: 'text/javascript',
                body: `export const EventType={POPUP_OPENED:'popup'};
                export class PublicClientApplication {
                    async initialize(){} addEventCallback(){return 'callback'} removeEventCallback(){}
                    async acquireTokenPopup(){return {account:{}}} setActiveAccount(){}
                    async acquireTokenSilent(){return {accessToken:'synthetic-test-token'}}
                }`,
            })
        );
        await page.route('https://api.onedrive.com/**', (route) => {
            expect(route.request().headers().authorization).toBe('Bearer synthetic-test-token');
            const select = new URL(route.request().url()).searchParams.get('select');
            // The original is 180px; OneDrive reports a scaled-up 2560px copy, which the viewer must not enlarge to.
            if (select === 'image') return route.fulfill({ json: { image: { width: 180, height: 180 } } });
            if (select === 'c2560x2560')
                return route.fulfill({
                    json: {
                        value: [
                            {
                                c2560x2560: {
                                    url: 'https://southcentralus1-medias.svc.ms/full',
                                    width: 2560,
                                    height: 2560,
                                },
                            },
                        ],
                    },
                });
            return route.fulfill({
                json: { value: [{ medium: { url: 'https://southcentralus1-medias.svc.ms/thumbnail' } }] },
            });
        });
        const image = await page.request.get(`${origin}/apple-touch-icon.png`);
        const imageBody = await image.body();
        await page.route(/^https:\/\/southcentralus1-medias\.svc\.ms\/(thumbnail|full)$/, (route) =>
            route.fulfill({ body: imageBody, contentType: 'image/png' })
        );
        await page.goto(`${origin}/notes`);
        // The phone rail is found only after the app mounts, so wait before opening it.
        await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible();
        await chooseSpace(page, editor.space);
        const dialog = await openNewEntry(page, { view: editor.view, kind: editor.kind });
        const title = `Thumbnail ${editor.name}`;
        await titleField(dialog).fill(title);
        const body = '[Reference photo](https://onedrive.live.com/?id=abc!123)';
        await detailsField(dialog).fill(body);
        await saveEntry(page);
        await openRow(page, title, editor.task);
        const entry = reader(page);
        // Thumbnails load only after the user signs in to OneDrive once; the sign-in is kept for this page.
        await entry.getByRole('button', { name: 'Sign in for thumbnail', exact: true }).click();
        const thumbnail = entry.getByRole('img', { name: 'Reference photo', exact: true });
        await expect(thumbnail).toBeVisible();
        await expect.poll(() => thumbnail.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
        const link = entry.getByRole('link', { name: 'Reference photo', exact: true });
        await expect(link).toHaveAttribute('href', 'https://onedrive.live.com/?id=abc!123');
        await expect(link).toHaveAttribute('target', '_blank');
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

        // Clicking a loaded thumbnail shows the full image in the app instead of opening OneDrive.
        const popups: unknown[] = [];
        page.on('popup', (popup) => popups.push(popup));
        await link.click();
        const viewer = page.getByRole('dialog', { name: 'Reference photo' });
        await expect(viewer).toBeVisible();
        const full = viewer.getByRole('img', { name: 'Reference photo' });
        await expect(full).toHaveAttribute('src', 'https://southcentralus1-medias.svc.ms/full');
        await expect.poll(() => full.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
        const box = await full.boundingBox();
        if (!box) throw new Error('Full image is not visible.');
        expect(box.width).toBeLessThanOrEqual(180);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(390);
        await page.keyboard.press('Escape');
        await expect(viewer).toHaveCount(0);
        expect(popups).toHaveLength(0);
        await expect(thumbnail).toBeVisible();

        await thumbnail.evaluate((image) => image.dispatchEvent(new Event('error')));
        await expect(entry.getByText('Thumbnail could not load. Open the image in OneDrive.')).toBeVisible();
        await expect(link).toBeVisible();
        const stored = JSON.stringify(await (await page.request.get(`${origin}/api/${editor.api}`)).json());
        expect(stored).toContain(body);
        expect(stored).not.toContain('test.files.1drv.com');
        expect(stored).not.toContain('synthetic-test-token');
    });
}
