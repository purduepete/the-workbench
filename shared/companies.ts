import { z } from 'zod';

const uuid = z.uuid().transform((value) => value.toLowerCase());
const category = z.enum(['home', 'work']);
const name = z.string().trim().min(1).max(128);
const mutationId = uuid;

export const companyActionSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('create'), mutationId, id: uuid, name }).strict(),
    z.object({ kind: z.literal('rename'), mutationId, id: uuid, expectedName: name, name }).strict(),
    z.object({ kind: z.literal('archive'), mutationId, id: uuid, archived: z.boolean() }).strict(),
    z.object({ kind: z.literal('delete'), mutationId, id: uuid }).strict(),
    z
        .object({
            kind: z.literal('default'),
            mutationId,
            category,
            expectedCompanyId: uuid.nullable(),
            companyId: uuid.nullable(),
        })
        .strict(),
]);

export const companyAssignmentSchema = z
    .object({
        mutationId,
        itemKind: z.enum(['task', 'journal']),
        itemId: uuid,
        expectedCompanyId: uuid.nullable(),
        companyId: uuid.nullable(),
    })
    .strict();

export const companyStateSchema = z
    .object({
        companies: z.array(z.object({ id: uuid, name, archived: z.boolean() }).strict()),
        defaults: z.object({ home: uuid.nullable(), work: uuid.nullable() }).strict(),
        assignments: z.array(
            z.object({ itemKind: z.enum(['task', 'journal']), itemId: uuid, companyId: uuid.nullable() }).strict()
        ),
    })
    .strict();

export type CompanyAction = z.infer<typeof companyActionSchema>;
export type CompanyAssignmentMutation = z.infer<typeof companyAssignmentSchema>;
export type CompanyCategory = z.infer<typeof category>;

export interface Company {
    id: string;
    name: string;
    archived: boolean;
}

export interface CompanyState {
    companies: Company[];
    defaults: Record<CompanyCategory, string | null>;
    assignments: { itemKind: 'task' | 'journal'; itemId: string; companyId: string | null }[];
}

export interface CompanyMutationResult {
    outcome: 'updated' | 'kept';
}
