import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import type { Router } from 'express';
import { z } from 'zod';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** Base64 grows data by 4/3, so this is the largest encoded string that can hold MAX_IMAGE_BYTES. */
const maxEncodedLength = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;

const imageUploadSchema = z.object({
    name: z.string().min(1).max(120),
    data: z.string(),
});

const storedImagePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|gif|webp)$/;
/** The stored file name without anchors, for finding image paths inside Markdown. */
export const storedImageIdSource = storedImagePattern.source.slice(1, -1);
const contentTypes: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
};

/** Picks the extension from the file's leading bytes; the uploaded name and declared type are never trusted. */
export function detectImageExtension(bytes: Buffer): string | null {
    if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
    if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
    const head = bytes.subarray(0, 6).toString('latin1');
    if (head === 'GIF87a' || head === 'GIF89a') return 'gif';
    if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP')
        return 'webp';
    return null;
}

/** Keeps the name readable for the Markdown label; it is only ever shown as text, never used as a path. */
function cleanName(name: string): string {
    const cleaned = name
        .replace(/[<>"\\/:*?|[\]]/g, '')
        .replace(/\p{Cc}/gu, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);
    return cleaned || 'Image';
}

export function createImageRoutes(directory: string): Router {
    const router = express.Router();

    router.post('/', async (req, res) => {
        const parsed = imageUploadSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Send an image name and base64 image data.' });
            return;
        }
        const { name, data } = parsed.data;
        if (data.length === 0) {
            res.status(400).json({ error: 'The image is empty.' });
            return;
        }
        if (data.length > maxEncodedLength) {
            res.status(413).json({ error: 'Choose an image of 10 MB or smaller.' });
            return;
        }
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data) || data.length % 4 !== 0) {
            res.status(400).json({ error: 'The image data is not valid base64.' });
            return;
        }
        const bytes = Buffer.from(data, 'base64');
        if (bytes.length > MAX_IMAGE_BYTES) {
            res.status(413).json({ error: 'Choose an image of 10 MB or smaller.' });
            return;
        }
        const extension = detectImageExtension(bytes);
        if (!extension) {
            res.status(415).json({ error: 'Images must be PNG, JPEG, GIF or WebP.' });
            return;
        }
        const file = `${randomUUID()}.${extension}`;
        await writeFile(path.join(directory, file), bytes, { flag: 'wx' });
        res.status(201).json({ url: `/api/images/${file}`, name: cleanName(name) });
    });

    router.get('/:file', async (req, res) => {
        const file = req.params.file;
        const extension = storedImagePattern.exec(file)?.[1];
        if (!extension) {
            res.status(404).json({ error: 'Image not found.' });
            return;
        }
        let bytes: Buffer;
        try {
            bytes = await readFile(path.join(directory, file));
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                res.status(404).json({ error: 'Image not found.' });
                return;
            }
            throw error;
        }
        res.set({
            'Content-Type': contentTypes[extension],
            // Stored names are random UUIDs, so a served image never changes.
            'Cache-Control': 'private, max-age=31536000, immutable',
            'Content-Disposition': 'inline',
            'X-Content-Type-Options': 'nosniff',
            // Opened directly in a tab, the image still can't run anything.
            'Content-Security-Policy': "default-src 'none'; sandbox",
        });
        res.send(bytes);
    });

    return router;
}
