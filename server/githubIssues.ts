import { randomUUID } from 'node:crypto';
import express from 'express';
import type { Response, Router } from 'express';
import { z } from 'zod';
import type { GithubIssueLink, ServerIdea } from '../shared/contracts.js';
import type { SolutionSource } from './solutions.js';
import { storedImageIdSource } from './images.js';
import { toGithubIssue } from './store.js';
import type { IdeasStore, IssueLinkRecord } from './store.js';

export const ISSUE_LABEL = 'factory';
const API = 'https://api.github.com';
const RECONCILE_FLOOR_MS = 10 * 60 * 1000;
const MAX_PAGES = 30;

/** A failed GitHub call. `status` is null when no response arrived (timeout, network, redirect). */
export class GithubApiError extends Error {
    constructor(
        readonly status: number | null,
        readonly code?: string
    ) {
        super(status === null ? 'GitHub did not respond.' : `GitHub returned ${status}.`);
    }
}

export interface GithubIssueSummary {
    number: number;
    title: string;
    body: string;
    login: string;
    isPullRequest: boolean;
}

/** The only GitHub operations the Workbench needs; tests replace this with a stub. */
export interface GithubClient {
    ensureLabel(repository: string, token: string): Promise<void>;
    createIssue(repository: string, token: string, issue: { title: string; body: string }): Promise<{ number: number }>;
    getIssue(repository: string, token: string, number: number): Promise<GithubIssueSummary | null>;
    /** Every issue created since the given time, following all pages; throws when the list is incomplete. */
    listIssues(repository: string, token: string, since: string): Promise<GithubIssueSummary[]>;
    getLogin(token: string): Promise<string>;
}

const repoPath = (repository: string) => {
    const [owner, repo] = repository.split('/');
    return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
};

interface RawIssue {
    number: number;
    title: string;
    body?: string | null;
    user?: { login?: string } | null;
    pull_request?: unknown;
}

const summarize = (raw: RawIssue): GithubIssueSummary => ({
    number: raw.number,
    title: raw.title,
    body: raw.body ?? '',
    login: raw.user?.login ?? '',
    isPullRequest: raw.pull_request !== undefined && raw.pull_request !== null,
});

export function createGithubClient(timeoutMs = 15_000): GithubClient {
    const request = async (token: string, target: string, init: { method?: string; body?: unknown } = {}) => {
        let response: globalThis.Response;
        try {
            response = await fetch(target.startsWith('https://') ? target : `${API}${target}`, {
                method: init.method ?? 'GET',
                headers: {
                    Authorization: `Bearer ${token}`,
                    Accept: 'application/vnd.github+json',
                    'X-GitHub-Api-Version': '2022-11-28',
                    'User-Agent': 'the-workbench',
                    ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
                },
                body: init.body === undefined ? undefined : JSON.stringify(init.body),
                redirect: 'error',
                signal: AbortSignal.timeout(timeoutMs),
            });
        } catch {
            throw new GithubApiError(null);
        }
        if (!response.ok) {
            let code: string | undefined;
            try {
                const detail = (await response.json()) as { errors?: { code?: string }[] };
                code = detail.errors?.[0]?.code;
            } catch {
                code = undefined;
            }
            throw new GithubApiError(response.status, code);
        }
        return response;
    };
    return {
        async ensureLabel(repository, token) {
            try {
                await request(token, `${repoPath(repository)}/labels`, {
                    method: 'POST',
                    body: { name: ISSUE_LABEL, color: '0e8a16' },
                });
            } catch (error) {
                if (error instanceof GithubApiError && error.status === 422 && error.code === 'already_exists') return;
                throw error;
            }
        },
        async createIssue(repository, token, issue) {
            const response = await request(token, `${repoPath(repository)}/issues`, {
                method: 'POST',
                body: { ...issue, labels: [ISSUE_LABEL] },
            });
            const created = (await response.json().catch(() => null)) as { number?: unknown } | null;
            // A success without a usable number cannot be linked; treat it as unconfirmed.
            if (!created || !Number.isInteger(created.number) || (created.number as number) < 1)
                throw new GithubApiError(null);
            return { number: created.number as number };
        },
        async getIssue(repository, token, number) {
            try {
                const response = await request(token, `${repoPath(repository)}/issues/${encodeURIComponent(number)}`);
                return summarize((await response.json()) as RawIssue);
            } catch (error) {
                if (error instanceof GithubApiError && (error.status === 404 || error.status === 410)) return null;
                throw error;
            }
        },
        async listIssues(repository, token, since) {
            const issues: GithubIssueSummary[] = [];
            let target: string | null =
                `${repoPath(repository)}/issues?state=all&since=${encodeURIComponent(since)}` +
                '&per_page=100&sort=created&direction=asc';
            for (let page = 0; target; page += 1) {
                if (page >= MAX_PAGES) throw new GithubApiError(null);
                const response = await request(token, target);
                issues.push(...((await response.json()) as RawIssue[]).map(summarize));
                const next = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get('link') ?? '')?.[1];
                if (next && !next.startsWith(`${API}/`)) throw new GithubApiError(null);
                target = next ?? null;
            }
            return issues;
        },
        async getLogin(token) {
            const response = await request(token, '/user');
            return ((await response.json()) as { login: string }).login;
        },
    };
}

/** Fixed allowlist: owner to environment variable. Names are never built from request data. */
export function githubTokenFor(env: NodeJS.ProcessEnv): (owner: string) => string | undefined {
    const tokens: Record<string, string | undefined> = {
        purduepete: env.GITHUB_TOKEN_PURDUEPETE,
        headlonglabs: env.GITHUB_TOKEN_HEADLONGLABS,
    };
    return (owner) => {
        const key = owner.toLowerCase();
        return Object.hasOwn(tokens, key) && tokens[key] ? tokens[key] : undefined;
    };
}

const imageReference = new RegExp(`(\\]\\(\\s*<?|\\bsrc\\s*=\\s*["'])(/api/images/${storedImageIdSource})`, 'gi');
const markdownImage = new RegExp(
    `!\\[([^\\]]*)\\]\\(\\s*<?(/api/images/${storedImageIdSource})>?(?:\\s+"[^"]*")?\\s*\\)`,
    'gi'
);
const htmlImage = new RegExp(`<img\\b[^>]*?\\bsrc\\s*=\\s*["'](/api/images/${storedImageIdSource})["'][^>]*>`, 'gi');

/**
 * Turns uploaded images into links to the Workbench, since GitHub can't load images behind Cloudflare Access.
 * The links open after the Access sign-in. Other references to stored images become absolute.
 */
export function rewriteImageUrls(markdown: string, publicOrigin: string | undefined): string {
    if (!publicOrigin) return markdown;
    return markdown
        .replace(
            markdownImage,
            (_match, alt: string, path: string) => `[Image: ${alt.trim() || 'image'}](${publicOrigin}${path})`
        )
        .replace(htmlImage, (_match, path: string) => `[Image](${publicOrigin}${path})`)
        .replace(imageReference, `$1${publicOrigin}$2`);
}

export const issueMarker = (ideaId: string, claimId: string) =>
    `<!-- the-workbench:idea:${ideaId}:claim:${claimId} -->`;

const createSchema = z.object({ baseVersion: z.number().int().min(1), repository: z.string().max(200) }).strict();
const statusSchema = z.object({}).strict();
const linkSchema = z.object({ claimId: z.uuid(), number: z.number().int().min(1).max(2_147_483_647) }).strict();
const clearSchema = z.object({ claimId: z.uuid() }).strict();

const failureMessages: Record<number, string> = {
    401: 'GitHub rejected the access token.',
    403: 'The access token cannot create issues in this repository.',
    404: 'GitHub could not find the repository, or the token has no access to it.',
    410: 'Issues are turned off for this repository.',
    422: 'GitHub rejected the issue.',
    429: 'GitHub is rate limiting requests. Try again later.',
};
const failureMessage = (status: number | null) =>
    (status !== null && failureMessages[status]) || 'GitHub could not create the issue.';

export function createGithubIssueRoutes(options: {
    store: IdeasStore;
    solutions?: SolutionSource;
    github: GithubClient;
    tokenFor: (owner: string) => string | undefined;
    publicOrigin?: string;
    now?: () => number;
}): Router {
    const { store, github } = options;
    const now = options.now ?? Date.now;
    const router = express.Router();

    const snapshot = async (id: string): Promise<{ idea: ServerIdea | null; githubIssue: GithubIssueLink | null }> => {
        const idea = await store.getIdea(id);
        return { idea, githubIssue: idea?.githubIssue ?? toGithubIssue(await store.getIssueLink(id)) };
    };

    /** Answers with the winning stored state after a failed CAS or a refused action. */
    const stateResponse = async (res: Response, id: string, status: number, error: string, extra = {}) => {
        const current = await snapshot(id);
        res.status(status).json({ error, ...current, ...extra });
    };

    const tokenForRepository = (repository: string) => options.tokenFor(repository.split('/')[0]);

    const linkedResponse = async (res: Response, id: string, status: number, created: boolean) => {
        const current = await snapshot(id);
        res.status(status).json({ ...current, created });
    };

    const reconcile = async (res: Response, id: string, link: IssueLinkRecord) => {
        if (link.state === 'linked') {
            await stateResponse(res, id, 409, 'This entry already has a GitHub issue.', { code: 'linked' });
            return;
        }
        const token = tokenForRepository(link.repository);
        if (!token) {
            res.status(503).json({ error: 'No GitHub token is configured for this repository owner.' });
            return;
        }
        let issues: GithubIssueSummary[];
        try {
            issues = await github.listIssues(
                link.repository,
                token,
                new Date(Date.parse(link.claimedAt) - RECONCILE_FLOOR_MS).toISOString()
            );
        } catch {
            await stateResponse(
                res,
                id,
                409,
                'GitHub could not be checked yet. The issue may still have been created. Try again shortly.'
            );
            return;
        }
        const marker = issueMarker(id, link.claimId);
        const found = issues.find((issue) => !issue.isPullRequest && issue.body.includes(marker));
        if (found) {
            const url = `https://github.com/${link.repository}/issues/${found.number}`;
            await store.linkIssue(id, link.claimId, link.state, found.number, url);
            const current = await snapshot(id);
            if (current.githubIssue?.state === 'linked') res.json({ ...current, created: false });
            else await stateResponse(res, id, 409, 'The issue state changed. Try again.');
            return;
        }
        let candidates: { number: number; url: string; title: string }[] = [];
        if (link.snapshotTitle) {
            try {
                const login = await github.getLogin(token);
                candidates = issues
                    .filter(
                        (issue) => !issue.isPullRequest && issue.login === login && issue.title === link.snapshotTitle
                    )
                    .map((issue) => ({
                        number: issue.number,
                        title: issue.title,
                        url: `https://github.com/${link.repository}/issues/${issue.number}`,
                    }));
            } catch {
                candidates = [];
            }
        }
        if (link.state === 'creating') {
            if (now() - Date.parse(link.claimedAt) < RECONCILE_FLOOR_MS) {
                await stateResponse(res, id, 409, 'GitHub has not confirmed the issue yet. Check again shortly.', {
                    candidates,
                });
                return;
            }
            await store.markIssueUncertain(id, link.claimId);
        }
        const current = await snapshot(id);
        if (current.githubIssue?.state !== 'uncertain') {
            await stateResponse(res, id, 409, 'The issue state changed. Try again.');
            return;
        }
        res.status(409).json({
            error: 'No matching issue was found. Link the issue by number, or clear this state to start over.',
            state: 'uncertain',
            claimId: link.claimId,
            repository: link.repository,
            candidates,
            ...current,
        });
    };

    const idParam = z.uuid();

    router.post('/:id/github-issue', async (req, res) => {
        const id = idParam.safeParse(req.params.id);
        const body = createSchema.safeParse(req.body);
        if (!id.success || !body.success) {
            res.status(400).json({ error: 'Send the entry version and repository.' });
            return;
        }
        const ideaId = id.data;
        const existing = await store.getIssueLink(ideaId);
        if (existing) {
            await reconcile(res, ideaId, existing);
            return;
        }
        const idea = await store.getIdea(ideaId);
        if (!idea) {
            res.status(404).json({ error: 'This entry no longer exists.' });
            return;
        }
        if (idea.version !== body.data.baseVersion) {
            await stateResponse(res, ideaId, 409, 'The entry changed. Reload and try again.');
            return;
        }
        if (!idea.solution) {
            res.status(400).json({ error: 'Link the entry to a solution first.' });
            return;
        }
        let matches;
        try {
            if (!options.solutions) throw new Error('No solution source.');
            matches = (await (options.solutions.fresh ?? options.solutions)()).filter(
                (solution) => solution.id === idea.solution
            );
            if (matches.length > 1) throw new Error('Duplicate solution id.');
        } catch {
            res.status(503).json({ error: 'The solution list is unavailable.' });
            return;
        }
        const repository = matches[0]?.repository;
        if (!repository && !body.data.repository) {
            res.status(422).json({ error: 'This solution has no GitHub repository.' });
            return;
        }
        if (!repository || body.data.repository !== repository) {
            res.status(409).json({ error: 'The repository changed. Reload and try again.' });
            return;
        }
        const token = tokenForRepository(repository);
        if (!token) {
            res.status(503).json({ error: 'No GitHub token is configured for this repository owner.' });
            return;
        }
        const claimId = randomUUID();
        const claimed = await store.claimIssue({
            ideaId,
            baseVersion: body.data.baseVersion,
            solution: idea.solution,
            claimId,
            repository,
        });
        if (!claimed) {
            const current = await snapshot(ideaId);
            if (!current.idea) res.status(404).json({ error: 'This entry no longer exists.' });
            else if (current.githubIssue)
                await stateResponse(
                    res,
                    ideaId,
                    409,
                    current.githubIssue.state === 'linked'
                        ? 'This entry already has a GitHub issue.'
                        : 'An issue is already being created for this entry.',
                    { code: current.githubIssue.state }
                );
            else res.status(409).json({ error: 'The entry changed. Reload and try again.', ...current });
            return;
        }
        try {
            await github.ensureLabel(repository, token);
        } catch (error) {
            await store.deleteIssueClaim(ideaId, claimId, 'creating');
            const status = error instanceof GithubApiError ? error.status : null;
            res.status(502).json({ error: `Could not set up the "${ISSUE_LABEL}" label. ${failureMessage(status)}` });
            return;
        }
        const issueBody = `${rewriteImageUrls(claimed.body, options.publicOrigin)}\n\n${issueMarker(ideaId, claimId)}`;
        let created: { number: number };
        try {
            created = await github.createIssue(repository, token, { title: claimed.title, body: issueBody });
        } catch (error) {
            const status = error instanceof GithubApiError ? error.status : null;
            if (status !== null && status >= 400 && status < 500 && status !== 408) {
                await store.deleteIssueClaim(ideaId, claimId, 'creating');
                res.status(status === 401 || status === 403 || status === 404 ? 502 : status).json({
                    error: failureMessage(status),
                });
                return;
            }
            const current = await snapshot(ideaId);
            res.status(202).json({
                pending: true,
                error: 'GitHub did not confirm the issue. Check its status in a moment.',
                ...current,
            });
            return;
        }
        const url = `https://github.com/${repository}/issues/${created.number}`;
        try {
            const linked = await store.linkIssue(ideaId, claimId, 'creating', created.number, url);
            if (!linked) {
                const stored = await store.getIssueLink(ideaId);
                if (stored?.state !== 'linked') throw new Error('The claim was lost before the issue was saved.');
                await linkedResponse(res, ideaId, 200, false);
                return;
            }
        } catch (error) {
            console.error(
                `Issue ${url} was created but could not be saved:`,
                error instanceof Error ? error.message : 'Unknown error'
            );
            res.status(500).json({ error: `The issue was created at ${url} but could not be saved.`, url });
            return;
        }
        await linkedResponse(res, ideaId, 200, true);
    });

    // Reconciles an existing claim like the create route, but never files an issue.
    router.post('/:id/github-issue/status', async (req, res) => {
        const id = idParam.safeParse(req.params.id);
        if (!id.success || !statusSchema.safeParse(req.body).success) {
            res.status(400).json({ error: 'Send an empty request body.' });
            return;
        }
        const existing = await store.getIssueLink(id.data);
        if (existing) await reconcile(res, id.data, existing);
        else res.json({ ...(await snapshot(id.data)), created: false });
    });

    router.post('/:id/github-issue/link', async (req, res) => {
        const id = idParam.safeParse(req.params.id);
        const body = linkSchema.safeParse(req.body);
        if (!id.success || !body.success) {
            res.status(400).json({ error: 'Send the claim id and an issue number.' });
            return;
        }
        const ideaId = id.data;
        const link = await store.getIssueLink(ideaId);
        if (!link) {
            res.status(404).json({ error: 'There is no issue state to resolve.' });
            return;
        }
        if (link.state === 'linked') {
            await stateResponse(res, ideaId, 409, 'This entry already has a GitHub issue.', { code: 'linked' });
            return;
        }
        if (link.claimId !== body.data.claimId || link.state !== 'uncertain') {
            await stateResponse(res, ideaId, 409, 'The issue state changed. Reload and try again.');
            return;
        }
        const token = tokenForRepository(link.repository);
        if (!token) {
            res.status(503).json({ error: 'No GitHub token is configured for this repository owner.' });
            return;
        }
        let issue: GithubIssueSummary | null;
        try {
            issue = await github.getIssue(link.repository, token, body.data.number);
        } catch (error) {
            const status = error instanceof GithubApiError ? error.status : null;
            res.status(502).json({ error: `Could not check the issue. ${failureMessage(status)}` });
            return;
        }
        if (!issue) {
            res.status(404).json({ error: `Issue #${body.data.number} was not found in ${link.repository}.` });
            return;
        }
        if (issue.isPullRequest) {
            res.status(422).json({ error: `#${body.data.number} is a pull request, not an issue.` });
            return;
        }
        const url = `https://github.com/${link.repository}/issues/${issue.number}`;
        await store.linkIssue(ideaId, link.claimId, 'uncertain', issue.number, url);
        const current = await snapshot(ideaId);
        if (current.githubIssue?.state === 'linked') res.json({ ...current, created: false });
        else await stateResponse(res, ideaId, 409, 'The issue state changed. Reload and try again.');
    });

    router.post('/:id/github-issue/clear', async (req, res) => {
        const id = idParam.safeParse(req.params.id);
        const body = clearSchema.safeParse(req.body);
        if (!id.success || !body.success) {
            res.status(400).json({ error: 'Send the claim id.' });
            return;
        }
        const ideaId = id.data;
        const cleared = await store.deleteIssueClaim(ideaId, body.data.claimId, 'uncertain');
        const current = await snapshot(ideaId);
        if (cleared || !current.githubIssue) res.json({ ...current, cleared });
        else await stateResponse(res, ideaId, 409, 'The issue state changed. Reload and try again.');
    });

    return router;
}
