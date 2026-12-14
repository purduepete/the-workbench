import { z } from 'zod';

const uuid = z.uuid().transform((value) => value.toLowerCase());
export const archiveItemKinds = ['task', 'journal'] as const;
export type ArchiveItemKind = (typeof archiveItemKinds)[number];
/** One request stays under the route's 1 MB body limit. */
export const ARCHIVE_BATCH_LIMIT = 5000;

const itemSchema = z
    .object({
        itemKind: z.enum(archiveItemKinds),
        itemId: uuid,
        /** The version the device saw. Archiving skips the item if it changed since; restoring ignores it. */
        expectedVersion: z.number().int().min(1),
    })
    .strict();

export const archiveMutationSchema = z
    .object({
        mutationId: uuid,
        archived: z.boolean(),
        items: z
            .array(itemSchema)
            .min(1)
            .max(ARCHIVE_BATCH_LIMIT)
            .refine(
                (items) => new Set(items.map((item) => `${item.itemKind}:${item.itemId}`)).size === items.length,
                'Items must be unique.'
            ),
    })
    .strict();

export const archiveStateSchema = z
    .object({
        items: z.array(
            z.object({ itemKind: z.enum(archiveItemKinds), itemId: uuid, archivedAt: z.iso.datetime({ offset: true }) })
        ),
    })
    .strict();

export const archiveOutcomes = ['archived', 'restored', 'kept', 'skipped'] as const;
export const archiveResultSchema = z
    .object({
        results: z.array(
            z.object({ itemKind: z.enum(archiveItemKinds), itemId: uuid, outcome: z.enum(archiveOutcomes) }).strict()
        ),
        state: archiveStateSchema,
    })
    .strict();

export type ArchiveMutation = z.infer<typeof archiveMutationSchema>;
export type ArchiveState = z.infer<typeof archiveStateSchema>;
export type ArchiveItemResult = z.infer<typeof archiveResultSchema>['results'][number];
export type ArchiveResult = z.infer<typeof archiveResultSchema>;
export const archiveKey = (kind: ArchiveItemKind, id: string) => `${kind}:${id}`;
