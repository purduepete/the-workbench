import { describe, expect, it } from 'vitest';
import { localImageUrl } from './localImages';

const id = '3f2b8c1a-9d4e-4f6a-8b7c-1234567890ab';

describe('localImageUrl', () => {
    it('accepts stored image addresses', () => {
        for (const extension of ['png', 'jpg', 'gif', 'webp']) {
            const url = `/api/images/${id}.${extension}`;
            expect(localImageUrl(url)).toBe(url);
        }
    });

    it('rejects traversal, remote, and non-image addresses', () => {
        for (const value of [
            `/api/images/..%2F..%2Fapp.ts`,
            `/api/images/../${id}.png`,
            `/api/images/${id}.svg`,
            `/api/images/${id}.PNG`,
            `/api/images/${id}.png?x=1`,
            `/api/images/${id.toUpperCase()}.png`,
            `https://example.com/api/images/${id}.png`,
            `//example.com/api/images/${id}.png`,
            `/api/images/${id}.png/`,
            ` /api/images/${id}.png`,
            '',
        ]) {
            expect(localImageUrl(value), value).toBeNull();
        }
    });
});
