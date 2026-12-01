import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { solutionIdPattern } from '../shared/contracts.js';
import type { Solution } from '../shared/contracts.js';

const sitesSchema = z.object({
    sites: z.array(z.object({ id: z.string().regex(solutionIdPattern), name: z.string().trim().min(1).max(80) })),
});

const deploymentsSchema = z.object({
    solutions: z.array(z.object({ id: z.string(), repository: z.string().nullable().optional() })),
});

const ownerPattern = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const repoPattern = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;

/** Returns `owner/repo` for a plain https://github.com/owner/repo URL, else null. */
export function parseGithubRepository(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const match = /^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+)$/.exec(value.trim());
    if (!match) return null;
    const owner = match[1];
    const repo = match[2].replace(/\.git$/, '');
    return ownerPattern.test(owner) && repoPattern.test(repo) ? `${owner}/${repo}` : null;
}

export interface SolutionSource {
    (): Promise<Solution[]>;
    /** Reads both lists again with no last-good fallback; throws on any failure or duplicate id. */
    fresh?: () => Promise<Solution[]>;
}

/** Solution Directory's /deployments.json: explicit, else derived from an http(s) sites.json URL. */
export function deploymentsLocation(solutionsSource: string | undefined, deploymentsSource?: string) {
    if (deploymentsSource) return deploymentsSource;
    if (solutionsSource && /^https?:\/\//.test(solutionsSource))
        return new URL('/deployments.json', solutionsSource).href;
    return undefined;
}

async function readJson(location: string, timeoutMs: number): Promise<unknown> {
    if (!/^https?:\/\//.test(location)) return JSON.parse(await readFile(location, 'utf8')) as unknown;
    const response = await fetch(location, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw new Error(`Solution list returned ${response.status}.`);
    return (await response.json()) as unknown;
}

/**
 * Reads Solution Directory's sites.json from an http(s) URL or a file path, plus each solution's
 * GitHub repository from /deployments.json when that location is configured or derivable.
 * A failed read returns the last good list; with no earlier success it throws.
 */
export function createSolutionSource(
    location: string | undefined,
    timeoutMs = 3000,
    deploymentsSource?: string
): SolutionSource {
    let lastGood: Solution[] | null = null;
    let lastRepositories: Map<string, string | null> | null = null;
    const deployments = deploymentsLocation(location, deploymentsSource);

    const readRepositories = async () => {
        const parsed = deploymentsSchema.parse(await readJson(deployments!, timeoutMs));
        const ids = parsed.solutions.map((entry) => entry.id);
        const duplicates = new Set(ids.filter((id, index) => ids.indexOf(id) !== index));
        return new Map(
            parsed.solutions.map((entry) => [
                entry.id,
                duplicates.has(entry.id) ? null : parseGithubRepository(entry.repository),
            ])
        );
    };

    const load = async (strict: boolean): Promise<Solution[]> => {
        if (!location) return [];
        let repositories = lastRepositories ?? new Map<string, string | null>();
        try {
            const sites = sitesSchema.parse(await readJson(location, timeoutMs)).sites;
            if (strict && new Set(sites.map((site) => site.id)).size !== sites.length)
                throw new Error('Solution list has duplicate ids.');
            if (deployments) {
                try {
                    repositories = await readRepositories();
                    lastRepositories = repositories;
                } catch (error) {
                    if (strict) throw error;
                    console.error(
                        'Deployment list refresh failed:',
                        error instanceof Error ? error.message : 'Unknown error'
                    );
                }
            }
            const listed = sites
                .map(({ id, name }) => ({ id, name, repository: repositories.get(id) ?? null }))
                .sort((a, b) => a.name.localeCompare(b.name));
            if (!strict) lastGood = listed;
            return listed;
        } catch (error) {
            if (strict || !lastGood) throw error;
            console.error('Solution list refresh failed:', error instanceof Error ? error.message : 'Unknown error');
        }
        return lastGood;
    };

    const source: SolutionSource = () => load(false);
    source.fresh = () => load(true);
    return source;
}
