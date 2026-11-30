import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.js';
import { MemoryIdeasStore } from '../server/store.js';
import { MAX_IMAGE_BYTES } from '../server/images.js';

const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

let server: Server;
let origin: string;
let directory: string;

const post = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${origin}/api/images`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin, ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
    });

beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'workbench-image-test-'));
    server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Test server did not bind.');
    origin = `http://127.0.0.1:${address.port}`;
    const app = createApp({ store: new MemoryIdeasStore(), allowedOrigins: [origin], imageDirectory: directory });
    server.on('request', app);
});

afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(directory, { recursive: true, force: true });
});

describe('local images', () => {
    it('stores a PNG and serves the same bytes as an immutable image', async () => {
        const response = await post({ name: 'Garage door', data: pngBase64 });
        expect(response.status).toBe(201);
        const uploaded = (await response.json()) as { url: string; name: string };
        expect(uploaded.name).toBe('Garage door');
        expect(uploaded.url).toMatch(/^\/api\/images\/[0-9a-f-]{36}\.png$/);

        const image = await fetch(`${origin}${uploaded.url}`);
        expect(image.status).toBe(200);
        expect(image.headers.get('content-type')).toBe('image/png');
        expect(image.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
        expect(image.headers.get('content-disposition')).toBe('inline');
        expect(image.headers.get('x-content-type-options')).toBe('nosniff');
        expect(Buffer.from(await image.arrayBuffer()).equals(Buffer.from(pngBase64, 'base64'))).toBe(true);
    });

    it('rejects SVG and plain text by their bytes', async () => {
        const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64');
        expect((await post({ name: 'Drawing', data: svg })).status).toBe(415);
        expect((await post({ name: 'Note', data: Buffer.from('hello').toString('base64') })).status).toBe(415);
    });

    it('rejects images over 10 MiB', async () => {
        const bytes = Buffer.alloc(MAX_IMAGE_BYTES + 1);
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
        expect((await post({ name: 'Large', data: bytes.toString('base64') })).status).toBe(413);
    });

    it('requires an allowed origin for uploads', async () => {
        expect((await post({ name: 'Image', data: pngBase64 }, { Origin: 'https://evil.example' })).status).toBe(403);
        const withoutOrigin = await fetch(`${origin}/api/images`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Image', data: pngBase64 }),
        });
        expect(withoutOrigin.status).toBe(403);
    });

    it('returns 404 for filenames that are not stored image names', async () => {
        expect((await fetch(`${origin}/api/images/..%2F..%2Fapp.ts`)).status).toBe(404);
        expect((await fetch(`${origin}/api/images/x.svg`)).status).toBe(404);
        const missing = '00000000-0000-4000-8000-000000000000.png';
        expect((await fetch(`${origin}/api/images/${missing}`)).status).toBe(404);
    });
});
