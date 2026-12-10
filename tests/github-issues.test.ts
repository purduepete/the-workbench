import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.js';
import {
    createGithubClient,
    GithubApiError,
    githubTokenFor,
    issueMarker,
    rewriteImageUrls,
} from '../server/githubIssues.js';
import type { GithubClient, GithubIssueSummary } from '../server/githubIssues.js';
import { createSolutionSource, parseGithubRepository } from '../server/solutions.js';
import type { SolutionSource } from '../server/solutions.js';
import { MemoryIdeasStore } from '../server/store.js';
import type { Solution } from '../shared/contracts.js';

const REPO = 'purduepete/ferry-tracker';
const imageId = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d.png';

let server: Server;
let origin: string;
let store: MemoryIdeasStore;
let solutions: SolutionSource;
let github: GithubClient;
let clock = Date.now();
let ideaId: string;

const createdIssues: { repository: string; title: string; body: string }[] = [];
const labels: string[] = [];

const stubClient = (over: Partial<GithubClient> = {}): GithubClient => ({
    ensureLabel: async (repository) => {
        labels.push(repository);
    },
    createIssue: async (repository, _token, issue) => {
        createdIssues.push({ repository, ...issue });
        return { number: 40 + createdIssues.length };
    },
    getIssue: async (_repository, _token, number) => ({
        number,
        title: 'Existing',
        body: '',
        login: 'purduepete',
        isPullRequest: false,
    }),
    listIssues: async () => [],
    getLogin: async () => 'purduepete',
    ...over,
});

const post = (path: string, body: unknown) =>
    fetch(`${origin}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify(body),
    });

const issue = (body: unknown = { baseVersion: 1, repository: REPO }, id = ideaId) =>
    post(`/api/ideas/${id}/github-issue`, body);

const seed = async (solution: string | null = 'ferry-tracker') => {
    const id = randomUUID();
    await store.apply({
        kind: 'create',
        mutationId: randomUUID(),
        id,
        createdAt: '2026-10-29T18:00:00.000Z',
        fields: {
            title: 'Tide alerts',
            body: `Notes\n\n![chart](/api/images/${imageId})`,
            tags: [],
            pinned: false,
            archived: false,
            solution,
            status: 'open',
            priority: 'high',
            updatedAt: '2026-10-29T18:00:00.000Z',
        },
    });
    return id;
};

const marker = (claimId: string) => issueMarker(ideaId, claimId);

beforeAll(async () => {
    server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Test server did not bind.');
    origin = `http://127.0.0.1:${address.port}`;
    server.on('request', (req, res) =>
        createApp({
            store,
            allowedOrigins: [origin],
            solutions,
            imageDirectory: tmpdir(),
            github,
            githubTokenFor: (owner) => (owner === 'purduepete' ? 'test-token' : undefined),
            publicOrigin: 'https://workbench.example',
            now: () => clock,
        })(req, res)
    );
});

afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
});

beforeEach(async () => {
    store = new MemoryIdeasStore();
    const list: Solution[] = [{ id: 'ferry-tracker', name: 'Ferry Tracker', repository: REPO }];
    solutions = async () => list;
    github = stubClient();
    clock = Date.now();
    createdIssues.length = 0;
    labels.length = 0;
    ideaId = await seed();
});

afterEach(() => vi.restoreAllMocks());

describe('creating an issue', () => {
    it('files one labelled issue with the snapshot, absolute image URLs and a hidden marker, then links it', async () => {
        const response = await issue();
        expect(response.status).toBe(200);
        const body = (await response.json()) as { created: boolean; idea: { githubIssue: unknown } };
        expect(body.created).toBe(true);
        expect(body.idea.githubIssue).toEqual({
            state: 'linked',
            repository: REPO,
            number: 41,
            url: `https://github.com/${REPO}/issues/41`,
        });
        expect(labels).toEqual([REPO]);
        expect(createdIssues).toHaveLength(1);
        const created = createdIssues[0];
        expect(created.title).toBe('Tide alerts');
        expect(created.body).toContain(`[Image: chart](https://workbench.example/api/images/${imageId})`);
        expect(created.body).not.toContain('![');
        expect(created.body).toMatch(new RegExp(`<!-- the-workbench:idea:${ideaId}:claim:[0-9a-f-]{36} -->$`));
        const listed = (await (await fetch(`${origin}/api/ideas`)).json()) as { ideas: { githubIssue: unknown }[] };
        expect(listed.ideas[0].githubIssue).toMatchObject({ state: 'linked', number: 41 });
    });

    it('creates one issue for two concurrent requests', async () => {
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => (release = resolve));
        github = stubClient({
            ensureLabel: async () => gate,
        });
        const first = issue();
        const second = issue();
        const rejected = await second;
        expect(rejected.status).toBe(409);
        release();
        expect((await first).status).toBe(200);
        expect(createdIssues).toHaveLength(1);
    });

    it('rejects a second request once linked, even from an older client view', async () => {
        await issue();
        const again = await issue();
        expect(again.status).toBe(409);
        expect(await again.json()).toMatchObject({ code: 'linked', githubIssue: { state: 'linked', number: 41 } });
        expect(createdIssues).toHaveLength(1);
    });

    it('returns 409 for a stale version or a changed repository and 4xx for missing prerequisites', async () => {
        await store.apply({
            kind: 'update',
            mutationId: randomUUID(),
            id: ideaId,
            baseVersion: 1,
            copyId: randomUUID(),
            fields: {
                title: 'Edited',
                body: '',
                tags: [],
                pinned: false,
                archived: false,
                solution: 'ferry-tracker',
                status: 'open',
                priority: 'high',
                updatedAt: '2026-10-30T18:00:00.000Z',
            },
        });
        expect((await issue({ baseVersion: 1, repository: REPO })).status).toBe(409);
        expect((await issue({ baseVersion: 2, repository: 'purduepete/other' })).status).toBe(409);
        expect((await issue({ baseVersion: 2 })).status).toBe(400);
        expect((await issue({ baseVersion: 1, repository: REPO }, 'not-a-uuid')).status).toBe(400);
        expect((await issue({ baseVersion: 1, repository: REPO }, randomUUID())).status).toBe(404);
        const loose = await seed(null);
        expect((await issue({ baseVersion: 1, repository: REPO }, loose)).status).toBe(400);
        solutions = async () => [{ id: 'ferry-tracker', name: 'Ferry Tracker', repository: null }];
        expect((await issue({ baseVersion: 2, repository: REPO })).status).toBe(409);
        expect((await issue({ baseVersion: 2, repository: '' })).status).toBe(422);
        expect((await issue({ baseVersion: 1, repository: '' })).status).toBe(409);
        solutions = async () => [
            { id: 'ferry-tracker', name: 'A', repository: REPO },
            { id: 'ferry-tracker', name: 'B', repository: REPO },
        ];
        expect((await issue({ baseVersion: 2, repository: REPO })).status).toBe(503);
        solutions = async () => {
            throw new Error('down');
        };
        expect((await issue({ baseVersion: 2, repository: REPO })).status).toBe(503);
        expect(createdIssues).toHaveLength(0);
        expect(await store.getIssueLink(ideaId)).toBeNull();
    });

    it('fails with 503 when the owner has no token', async () => {
        solutions = async () => [{ id: 'ferry-tracker', name: 'Ferry Tracker', repository: 'stranger/repo' }];
        expect((await issue({ baseVersion: 1, repository: 'stranger/repo' })).status).toBe(503);
        expect(await store.getIssueLink(ideaId)).toBeNull();
    });

    it('clears the claim when the label cannot be set up', async () => {
        github = stubClient({
            ensureLabel: async () => {
                throw new GithubApiError(403);
            },
        });
        expect((await issue()).status).toBe(502);
        expect(await store.getIssueLink(ideaId)).toBeNull();
        expect(createdIssues).toHaveLength(0);
    });

    it('clears the claim when GitHub rejects the create call, so it can be tried again', async () => {
        github = stubClient({
            createIssue: async () => {
                throw new GithubApiError(422);
            },
        });
        const response = await issue();
        expect(response.status).toBe(422);
        expect(JSON.stringify(await response.json())).not.toContain('test-token');
        expect(await store.getIssueLink(ideaId)).toBeNull();
        github = stubClient();
        expect((await issue()).status).toBe(200);
    });

    it('keeps the claim after a timeout or a 5xx and answers 202', async () => {
        for (const status of [null, 502]) {
            ideaId = await seed();
            github = stubClient({
                createIssue: async () => {
                    throw new GithubApiError(status);
                },
            });
            const response = await issue();
            expect(response.status).toBe(202);
            expect((await store.getIssueLink(ideaId))?.state).toBe('creating');
        }
    });

    it('reports the issue address when it was created but could not be saved', async () => {
        vi.spyOn(store, 'linkIssue').mockRejectedValueOnce(new Error('database down'));
        const response = await issue();
        expect(response.status).toBe(500);
        expect(await response.json()).toMatchObject({ url: `https://github.com/${REPO}/issues/41` });
    });

    it('treats a link won by reconciliation as success', async () => {
        vi.spyOn(store, 'linkIssue').mockImplementationOnce(async (id, claimId, _from, number, url) => {
            await MemoryIdeasStore.prototype.linkIssue.call(store, id, claimId, 'creating', number, url);
            return false;
        });
        const response = await issue();
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ created: false, githubIssue: { state: 'linked' } });
    });

    it('leaves the link when the entry is edited, reassigned or deleted', async () => {
        await issue();
        await store.apply({
            kind: 'update',
            mutationId: randomUUID(),
            id: ideaId,
            baseVersion: 1,
            copyId: randomUUID(),
            fields: {
                title: 'Moved',
                body: '',
                tags: [],
                pinned: false,
                archived: false,
                solution: null,
                status: 'open',
                priority: 'high',
                updatedAt: '2026-10-30T18:00:00.000Z',
            },
        });
        expect((await store.list())[0].githubIssue).toMatchObject({ state: 'linked' });
        await store.apply({ kind: 'delete', mutationId: randomUUID(), id: ideaId });
        expect(await store.getIssueLink(ideaId)).toMatchObject({ state: 'linked', number: 41 });
    });
});

describe('reconciling an unconfirmed issue', () => {
    const timeout = async () => {
        github = stubClient({
            createIssue: async () => {
                throw new GithubApiError(null);
            },
        });
        expect((await issue()).status).toBe(202);
        return (await store.getIssueLink(ideaId))!;
    };
    const summary = (over: Partial<GithubIssueSummary>): GithubIssueSummary => ({
        number: 7,
        title: 'Other',
        body: '',
        login: 'someone',
        isPullRequest: false,
        ...over,
    });

    it('links only on the exact marker', async () => {
        const claim = await timeout();
        github = stubClient({ listIssues: async () => [summary({ number: 7, body: `x ${marker(claim.claimId)}` })] });
        const response = await issue();
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ githubIssue: { state: 'linked', number: 7 } });
    });

    it('waits 10 minutes, then moves to uncertain and offers a title match only as a candidate', async () => {
        const claim = await timeout();
        github = stubClient({
            listIssues: async () => [
                summary({ number: 9, title: 'Tide alerts', login: 'purduepete' }),
                summary({ number: 10, title: 'Tide alerts', login: 'someone' }),
                summary({ number: 11, title: 'Tide alerts', login: 'purduepete', isPullRequest: true }),
            ],
        });
        const early = await issue();
        expect(early.status).toBe(409);
        expect((await store.getIssueLink(ideaId))?.state).toBe('creating');
        clock += 11 * 60_000;
        const late = await issue();
        expect(late.status).toBe(409);
        expect(await late.json()).toMatchObject({
            state: 'uncertain',
            claimId: claim.claimId,
            repository: REPO,
            candidates: [{ number: 9, title: 'Tide alerts' }],
        });
        expect((await store.getIssueLink(ideaId))?.state).toBe('uncertain');
    });

    it('matches candidates on the title filed with the claim, not the edited title', async () => {
        await timeout();
        clock += 11 * 60_000;
        await store.apply({
            kind: 'update',
            mutationId: randomUUID(),
            id: ideaId,
            baseVersion: 1,
            copyId: randomUUID(),
            fields: {
                title: 'Renamed',
                body: '',
                tags: [],
                pinned: false,
                archived: false,
                solution: 'ferry-tracker',
                status: 'open',
                priority: 'high',
                updatedAt: '2026-10-30T18:00:00.000Z',
            },
        });
        github = stubClient({
            listIssues: async () => [
                summary({ number: 9, title: 'Tide alerts', login: 'purduepete' }),
                summary({ number: 12, title: 'Renamed', login: 'purduepete' }),
            ],
        });
        expect(await (await issue({ baseVersion: 2, repository: REPO })).json()).toMatchObject({
            candidates: [{ number: 9 }],
        });
    });

    it('checks status without ever creating: nothing after a clear, a link on the marker', async () => {
        const claim = await timeout();
        const status = (body: unknown = {}) => post(`/api/ideas/${ideaId}/github-issue/status`, body);
        expect((await status({ x: 1 })).status).toBe(400);
        github = stubClient();
        expect((await status()).status).toBe(409);
        clock += 11 * 60_000;
        await issue();
        await post(`/api/ideas/${ideaId}/github-issue/clear`, { claimId: claim.claimId });
        const createdBefore = createdIssues.length;
        const cleared = await status();
        expect(cleared.status).toBe(200);
        expect(await cleared.json()).toMatchObject({ githubIssue: null });
        expect(createdIssues).toHaveLength(createdBefore);
        expect(await store.getIssueLink(ideaId)).toBeNull();
        const second = await timeout();
        github = stubClient({ listIssues: async () => [summary({ number: 8, body: marker(second.claimId) })] });
        const linked = await status();
        expect(linked.status).toBe(200);
        expect(await linked.json()).toMatchObject({ githubIssue: { state: 'linked', number: 8 } });
    });

    it('stays as it is when the lookup fails', async () => {
        await timeout();
        clock += 11 * 60_000;
        github = stubClient({
            listIssues: async () => {
                throw new GithubApiError(null);
            },
        });
        expect((await issue()).status).toBe(409);
        expect((await store.getIssueLink(ideaId))?.state).toBe('creating');
    });

    it('lets the user link an existing issue and refuses a pull request, a missing issue or a stale claim', async () => {
        const claim = await timeout();
        clock += 11 * 60_000;
        await issue();
        const link = (body: unknown) => post(`/api/ideas/${ideaId}/github-issue/link`, body);
        expect((await link({ claimId: randomUUID(), number: 5 })).status).toBe(409);
        github = stubClient({ getIssue: async () => summary({ number: 5, isPullRequest: true }) });
        expect((await link({ claimId: claim.claimId, number: 5 })).status).toBe(422);
        github = stubClient({ getIssue: async () => null });
        expect((await link({ claimId: claim.claimId, number: 5 })).status).toBe(404);
        github = stubClient();
        const linked = await link({ claimId: claim.claimId, number: 5 });
        expect(linked.status).toBe(200);
        expect(await linked.json()).toMatchObject({ githubIssue: { state: 'linked', number: 5 } });
        expect((await link({ claimId: claim.claimId, number: 6 })).status).toBe(409);
        expect((await store.getIssueLink(ideaId))?.number).toBe(5);
    });

    it('clears only an uncertain state and then allows a new issue', async () => {
        const claim = await timeout();
        const clear = (claimId: string) => post(`/api/ideas/${ideaId}/github-issue/clear`, { claimId });
        expect((await clear(claim.claimId)).status).toBe(409);
        expect((await store.getIssueLink(ideaId))?.state).toBe('creating');
        clock += 11 * 60_000;
        await issue();
        expect((await clear(randomUUID())).status).toBe(409);
        expect((await clear(claim.claimId)).status).toBe(200);
        expect(await store.getIssueLink(ideaId)).toBeNull();
        github = stubClient();
        expect((await issue()).status).toBe(200);
    });

    it('never moves a linked row back', async () => {
        const claim = await timeout();
        await store.linkIssue(ideaId, claim.claimId, 'creating', 3, `https://github.com/${REPO}/issues/3`);
        expect(await store.markIssueUncertain(ideaId, claim.claimId)).toBe(false);
        expect(await store.deleteIssueClaim(ideaId, claim.claimId, 'uncertain')).toBe(false);
        expect(await store.deleteIssueClaim(ideaId, claim.claimId, 'creating')).toBe(false);
        expect(await store.linkIssue(ideaId, claim.claimId, 'creating', 4, 'https://x')).toBe(false);
        expect(await store.getIssueLink(ideaId)).toMatchObject({ state: 'linked', number: 3 });
    });
});

describe('image links', () => {
    it('turns stored images into links and makes other stored image paths absolute', () => {
        const origin = 'https://workbench.example';
        const text = [
            `![a](/api/images/${imageId})`,
            `![](</api/images/${imageId}> "title")`,
            `[b](/api/images/${imageId})`,
            `<img alt="x" src="/api/images/${imageId}" width="200">`,
            '![c](/api/images/not-an-id.png)',
            `plain /api/images/${imageId}`,
            `![d](https://other.example/api/images/${imageId})`,
        ].join('\n');
        const result = rewriteImageUrls(text, origin);
        expect(result).toContain(`[Image: a](${origin}/api/images/${imageId})`);
        expect(result).toContain(`[Image: image](${origin}/api/images/${imageId})`);
        expect(result).toContain(`[b](${origin}/api/images/${imageId})`);
        expect(result).toContain(`[Image](${origin}/api/images/${imageId})`);
        expect(result).not.toContain('<img');
        expect(result).toContain('![c](/api/images/not-an-id.png)');
        expect(result).toContain(`plain /api/images/${imageId}`);
        expect(result).toContain(`![d](https://other.example/api/images/${imageId})`);
        expect(rewriteImageUrls(text, undefined)).toBe(text);
    });
});

describe('GitHub client', () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const respond = (responses: { status: number; body?: unknown; headers?: Record<string, string> }[]) => {
        calls.length = 0;
        vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
            calls.push({ url, init });
            const next = responses.shift() ?? { status: 200, body: {} };
            return new Response(JSON.stringify(next.body ?? {}), { status: next.status, headers: next.headers });
        });
    };
    afterEach(() => vi.unstubAllGlobals());

    it('tolerates an existing label, encodes path segments and never follows redirects', async () => {
        respond([{ status: 422, body: { errors: [{ code: 'already_exists' }] } }]);
        await createGithubClient().ensureLabel('own er/re po', 'secret-token');
        expect(calls[0].url).toBe('https://api.github.com/repos/own%20er/re%20po/labels');
        expect(calls[0].init.redirect).toBe('error');
        expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
        respond([{ status: 422, body: { errors: [{ code: 'invalid' }] } }]);
        await expect(createGithubClient().ensureLabel(REPO, 'secret-token')).rejects.toMatchObject({ status: 422 });
    });

    it('creates with the factory label and treats a network failure as unconfirmed', async () => {
        respond([{ status: 201, body: { number: 12 } }]);
        expect(await createGithubClient().createIssue(REPO, 't', { title: 'T', body: 'B' })).toEqual({ number: 12 });
        expect(JSON.parse(calls[0].init.body as string)).toEqual({ title: 'T', body: 'B', labels: ['factory'] });
        vi.stubGlobal('fetch', async () => {
            throw new TypeError('network');
        });
        await expect(createGithubClient().createIssue(REPO, 't', { title: 'T', body: 'B' })).rejects.toMatchObject({
            status: null,
        });
    });

    it('follows every page of the issue lookup and rejects a next link to another host', async () => {
        respond([
            {
                status: 200,
                body: [{ number: 1, title: 'a', body: 'x', user: { login: 'me' } }],
                headers: { link: '<https://api.github.com/page2>; rel="next"' },
            },
            { status: 200, body: [{ number: 2, title: 'b', pull_request: {} }] },
        ]);
        const issues = await createGithubClient().listIssues(REPO, 't', '2026-01-01T00:00:00.000Z');
        expect(issues.map((item) => [item.number, item.isPullRequest])).toEqual([
            [1, false],
            [2, true],
        ]);
        expect(calls[0].url).toContain('state=all&since=2026-01-01T00%3A00%3A00.000Z&per_page=100');
        respond([{ status: 200, body: [], headers: { link: '<https://evil.example/x>; rel="next"' } }]);
        await expect(createGithubClient().listIssues(REPO, 't', '2026-01-01T00:00:00.000Z')).rejects.toBeDefined();
    });
});

describe('repository and token lookup', () => {
    it('parses GitHub repository URLs and rejects anything else', () => {
        expect(parseGithubRepository('https://github.com/purduepete/the-workbench')).toBe('purduepete/the-workbench');
        expect(parseGithubRepository('https://github.com/purduepete/the-workbench.git')).toBe(
            'purduepete/the-workbench'
        );
        for (const bad of [
            null,
            '',
            'https://github.com/purduepete/..',
            'https://github.com/purduepete/.',
            'https://github.com/-bad/repo',
            'https://github.com/owner/repo/extra',
            'http://github.com/owner/repo',
            'https://gitlab.com/owner/repo',
            'https://github.com/owner/re po',
        ])
            expect(parseGithubRepository(bad)).toBeNull();
    });

    it('uses a fixed owner allowlist without regard to case', () => {
        const tokenFor = githubTokenFor({ GITHUB_TOKEN_PURDUEPETE: 'a', GITHUB_TOKEN_HEADLONGLABS: 'b' });
        expect(tokenFor('PurduePete')).toBe('a');
        expect(tokenFor('headlonglabs')).toBe('b');
        expect(tokenFor('stranger')).toBeUndefined();
        expect(tokenFor('constructor')).toBeUndefined();
        expect(githubTokenFor({})('purduepete')).toBeUndefined();
    });

    it('reads repositories from the deployment list, with last-good fallback and fail-closed fresh reads', async () => {
        let fail = false;
        const directory = createServer((req, res) => {
            if (fail) {
                res.writeHead(500).end();
                return;
            }
            res.setHeader('Content-Type', 'application/json');
            res.end(
                JSON.stringify(
                    req.url === '/sites.json'
                        ? {
                              sites: [
                                  { id: 'a-app', name: 'A' },
                                  { id: 'b-app', name: 'B' },
                                  { id: 'c-app', name: 'C' },
                              ],
                          }
                        : {
                              solutions: [
                                  { id: 'a-app', repository: 'https://github.com/purduepete/a-app.git' },
                                  { id: 'b-app', repository: null },
                                  { id: 'c-app', repository: 'https://github.com/purduepete/..' },
                              ],
                          }
                )
            );
        });
        await new Promise<void>((resolve) => directory.listen(0, '127.0.0.1', resolve));
        const address = directory.address();
        if (!address || typeof address === 'string') throw new Error('Directory did not bind.');
        try {
            const source = createSolutionSource(`http://127.0.0.1:${address.port}/sites.json`);
            const repositories = async () => (await source()).map((item) => item.repository);
            expect(await repositories()).toEqual(['purduepete/a-app', null, null]);
            fail = true;
            expect(await repositories()).toEqual(['purduepete/a-app', null, null]);
            await expect(source.fresh!()).rejects.toBeDefined();
        } finally {
            await new Promise((resolve) => directory.close(resolve));
        }
    });

    it('treats a file-path solution list as having no repositories instead of failing', async () => {
        const { writeFile, rm } = await import('node:fs/promises');
        const file = `${tmpdir()}\\sites-${randomUUID()}.json`;
        await writeFile(file, JSON.stringify({ sites: [{ id: 'a-app', name: 'A' }] }));
        try {
            expect(await createSolutionSource(file)()).toEqual([{ id: 'a-app', name: 'A', repository: null }]);
        } finally {
            await rm(file);
        }
    });
});
