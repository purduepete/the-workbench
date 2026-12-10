import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import pg from 'pg';
import { createApp } from './app.js';
import { createSolutionSource } from './solutions.js';
import { MemoryIdeasStore, PostgresIdeasStore } from './store.js';
import type { IdeasStore } from './store.js';
import { oneDriveConfig } from '../shared/oneDrive.js';

const backend = process.env.STORAGE_BACKEND;
// "memory" exists for local end-to-end tests only; the deployed manifest pins postgresql.
if (backend !== 'memory' && (backend !== 'postgresql' || !process.env.DATABASE_URL)) {
    throw new Error('DATABASE_URL and STORAGE_BACKEND=postgresql are required.');
}
const port = Number(process.env.PORT ?? '8802');
if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error('PORT must be an integer from 1024 to 65535.');
const origins = (process.env.ALLOWED_ORIGINS ?? `http://127.0.0.1:${port}`).split(',').map((value) => value.trim());
for (const origin of origins) {
    const url = new URL(origin);
    if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol))
        throw new Error('Invalid ALLOWED_ORIGINS.');
}
const publicOrigin = process.env.PUBLIC_ORIGIN?.trim() || undefined;
if (publicOrigin) {
    const url = new URL(publicOrigin);
    if (url.origin !== publicOrigin || !['http:', 'https:'].includes(url.protocol))
        throw new Error('Invalid PUBLIC_ORIGIN.');
}
const html = readFileSync(resolve('dist', 'index.html'), 'utf8');
const hashes = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
    .filter((match) => match[1].trim())
    .map((match) => `'sha256-${createHash('sha256').update(match[1]).digest('base64')}'`);
const oneDrive = oneDriveConfig(process.env);
const oneDriveOrigin = oneDrive ? new URL(oneDrive.baseUrl).origin : '';
const csp = [
    "default-src 'self'",
    `script-src 'self' ${hashes.join(' ')}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: https://*.files.1drv.com https://*.files.1drvusercontent.com https://*.storage.live.com https://*.sharepoint.com https://*.svc.ms",
    `connect-src 'self'${oneDrive ? ` https://login.microsoftonline.com ${oneDriveOrigin}${oneDrive.tenantId === 'consumers' ? ' https://api.onedrive.com' : ''}` : ''}`,
    `frame-src 'self'${oneDrive ? ' https://login.microsoftonline.com' : ''}`,
    `form-action 'self'${oneDrive ? ` ${oneDriveOrigin}` : ''}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    // Site Dock embeds this app from both of its access paths.
    "frame-ancestors 'self' https://site-dock.headlonglabs.com https://jimbrownhome1.tail8ad282.ts.net:8790",
].join('; ');
let pool: pg.Pool | null = null;
let store: IdeasStore;
// Memory runs get a fresh folder per process so end-to-end tests never share or leave images behind.
const imageDirectory =
    process.env.IMAGE_DIRECTORY ??
    (backend === 'memory' ? mkdtempSync(resolve(tmpdir(), 'workbench-images-')) : resolve('data', 'images'));
mkdirSync(imageDirectory, { recursive: true });
if (backend === 'postgresql') {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000, max: 4 });
    pool.on('error', (error) => console.error('Idle PostgreSQL connection error:', error.message));
    store = new PostgresIdeasStore(pool);
} else {
    console.warn('STORAGE_BACKEND=memory: ideas are lost when the process stops.');
    store = new MemoryIdeasStore();
}
const app = createApp({
    store,
    allowedOrigins: origins,
    // Solution Directory's loopback origin on the host; a file path works for local tests.
    solutions: createSolutionSource(process.env.SOLUTIONS_SOURCE, 3000, process.env.DEPLOYMENTS_SOURCE),
    publicOrigin,
    staticDirectory: resolve('dist'),
    contentSecurityPolicy: csp,
    oneDrive,
    imageDirectory,
});
const server = app.listen(port, '127.0.0.1', () => console.warn(`The Workbench listening on loopback port ${port}`));
let stopping = false;
async function stop() {
    if (stopping) return;
    stopping = true;
    clearInterval(stopWatcher);
    const deadline = setTimeout(() => {
        console.error('Graceful stop exceeded 15 seconds.');
        process.exit(1);
    }, 15_000);
    deadline.unref();
    server.close(async () => {
        await pool?.end();
        if (backend === 'memory' && !process.env.IMAGE_DIRECTORY)
            rmSync(imageDirectory, { recursive: true, force: true });
        clearTimeout(deadline);
        process.exitCode = 0;
    });
    server.closeIdleConnections();
}
const stopWatcher = setInterval(() => {
    if (process.env.SOLUTIONDEPLOY_STOP_FILE && existsSync(process.env.SOLUTIONDEPLOY_STOP_FILE)) void stop();
}, 1000);
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
