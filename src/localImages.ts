import { z } from 'zod';

export const maxLocalImageBytes = 10 * 1024 * 1024;
const acceptedImageTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const localImageAccept = acceptedImageTypes.join(',');

const localImagePattern =
    /^\/api\/images\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|gif|webp)$/;
const uploadedSchema = z.object({ url: z.string(), name: z.string() });

export function localImageUrl(value: string): string | null {
    return localImagePattern.test(value) ? value : null;
}

/** Keeps only the files the server accepts, so a paste or drop can fall through to the browser's default for others. */
export function localImageFiles(files: FileList | null | undefined): File[] {
    return Array.from(files ?? []).filter((file) => acceptedImageTypes.includes(file.type));
}

function base64(bytes: Uint8Array): string {
    let binary = '';
    // Chunks keep String.fromCharCode under the argument limit for images near 10 MiB.
    for (let start = 0; start < bytes.length; start += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
    }
    return btoa(binary);
}

export async function uploadImage(file: File, signal?: AbortSignal): Promise<{ url: string; name: string }> {
    if (!acceptedImageTypes.includes(file.type)) throw new Error('Choose a PNG, JPEG, GIF or WebP image.');
    if (file.size > maxLocalImageBytes) throw new Error('Images must be 10 MB or smaller.');
    if (!navigator.onLine) throw new Error('Images need a connection. Try again when online.');
    const data = base64(new Uint8Array(await file.arrayBuffer()));
    const response = await fetch('/api/images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ name: file.name.slice(0, 120) || 'Image', data }),
        signal,
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
        const message = z.object({ error: z.string() }).safeParse(body);
        throw new Error(message.success ? message.data.error : 'The image could not be uploaded. Try again.');
    }
    const uploaded = uploadedSchema.safeParse(body);
    if (!uploaded.success || !localImageUrl(uploaded.data.url))
        throw new Error('The server returned an unexpected image address.');
    return uploaded.data;
}
