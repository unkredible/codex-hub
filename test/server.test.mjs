import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createUpdateChecker } from '../updates.mjs';

const serverFile = fileURLToPath(new URL('../server.mjs', import.meta.url));
const codexFixture = fileURLToPath(new URL('./fixtures/codex-rpc.cjs', import.meta.url));

async function hubFixture(t) {
  const tempRoot = await realpath(tmpdir());
  const temp = await mkdtemp(path.join(tempRoot, 'codex-hub-test-'));
  assert.equal(path.dirname(await realpath(temp)), tempRoot);
  const root = path.join(temp, 'projects');
  const folder = path.join(root, 'demo');
  const retained = path.join(temp, 'retained');
  const stateFile = path.join(temp, 'state.json');
  const rpcFile = path.join(temp, 'codex.json');
  const readState = async (file = stateFile) => JSON.parse(await readFile(file, 'utf8'));
  const writeRPC = (value) => writeFile(rpcFile, JSON.stringify(value));
  const settings = { root, catalogs: {} };
  let child;
  let stopped;
  async function stop() {
    if (!child) return;
    child.kill();
    await stopped;
    child = undefined;
  }
  t.after(async () => {
    await stop();
    const resolved = await realpath(temp);
    assert.equal(resolved, temp);
    await rm(resolved, { recursive: true, force: true, maxRetries: 3 });
  });
  await mkdir(folder, { recursive: true });
  await mkdir(retained);
  await writeFile(path.join(folder, 'project.txt'), 'test data');
  await writeFile(stateFile, JSON.stringify(settings));
  await copyFile(codexFixture, path.join(temp, 'app-server'));
  await writeRPC({ projects: [{ id: 'one', name: 'demo', roots: [{ path: folder }, { path: retained }], metadata: {} }] });

  async function start({ codexAvailable = true } = {}) {
    child = spawn(process.execPath, [serverFile], {
      cwd: temp,
      windowsHide: true,
      env: { ...process.env, CODEX_HUB_PORT: '0', CODEX_HUB_STATE: stateFile,
        CODEX_HUB_CODEX: codexAvailable ? process.execPath : path.join(temp, 'no-codex.exe'),
        CODEX_HUB_TEST_RPC: rpcFile },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let errors = '';
    child.stderr.on('data', (data) => { errors += data; });
    stopped = once(child, 'close');
    const output = createInterface({ input: child.stdout });
    const line = await Promise.race([
      once(output, 'line').then(([value]) => value),
      stopped.then(() => { throw new Error(`Hub did not start: ${errors}`); }),
    ]);
    assert.match(line, /^Codex Hub · http:\/\/127\.0\.0\.1:[0-9]+$/);
    const origin = line.split(' · ')[1];
    const secret = await readFile(`${stateFile}.instance`, 'utf8');
    assert.ok(!line.includes(secret));
    return function request(route, payload, { authenticated = true, headers = {} } = {}) {
      const options = { headers: { ...headers } };
      if (authenticated) options.headers.Authorization = `Bearer ${secret}`;
      if (payload !== undefined) {
        options.method = 'POST';
        options.headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(payload);
      }
      return fetch(origin + route, options);
    };
  }
  return { root, folder, retained, stateFile, readRPC: () => readState(rpcFile), readState, writeRPC, start, stop };
}

test('local HTTP API protects project actions and requires explicit Git trust', { timeout: 30000 }, async (t) => {
  const hub = await hubFixture(t);
  const request = await hub.start();
  const viewer = await request('/', undefined, { authenticated: false });
  assert.match(viewer.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal((await request('/api/catalog', undefined, { authenticated: false })).status, 401);
  assert.equal((await request('/api/catalog', undefined, { headers: { Origin: 'https://example.test' } })).status, 403);
  assert.equal((await request('/api/catalog')).status, 200);
  assert.equal((await request('/api/git?id=demo')).status, 404);
  assert.equal((await request('/api/git', { root: hub.root, id: 'demo' })).status, 403);
  assert.equal((await request('/api/delete-project', { root: hub.root, id: 'demo', confirmation: '' })).status, 400);
  assert.equal((await stat(hub.folder)).isDirectory(), true);
});

test('all bundled fonts are served locally with external fonts blocked', { timeout: 30000 }, async (t) => {
  const hub = await hubFixture(t);
  const request = await hub.start();
  const css = await request('/style.css');
  assert.match(css.headers.get('content-security-policy'), /(?:^|; )font-src 'self';/);
  assert.match(await css.text(), /@import url\('\/fonts\/fonts\.css'\)/);
  const fonts = await (await request('/fonts/fonts.css')).text();
  const urls = [...fonts.matchAll(/url\(([^)]+)\)/g)].map(([, url]) => url);
  assert.ok(urls.length > 0);
  for (const url of new Set(urls)) {
    assert.match(url, /^\/fonts\/[a-z0-9-]+\.woff2$/);
    const response = await request(url);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'font/woff2');
    assert.equal(Buffer.from(await response.arrayBuffer()).toString('ascii', 0, 4), 'wOF2');
  }
});

test('create reuses a real folder and preserves its files', { timeout: 30000 }, async (t) => {
  const hub = await hubFixture(t);
  const folder = path.join(hub.root, 'Sim-Rig');
  const file = path.join(folder, 'existing.txt');
  await mkdir(folder);
  await writeFile(file, 'original content');
  await writeFile(path.join(hub.root, 'name-in-use'), 'not a directory');
  const request = await hub.start({ codexAvailable: false });
  const response = await request('/api/create-project', { root: hub.root, name: 'Sim rig' });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.reusedFolder, true);
  assert.equal(result.id, 'sim-rig');
  const matches = result.catalog.projects.filter((project) => project.id === result.id);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].path, folder);
  assert.equal(await readFile(file, 'utf8'), 'original content');
  const collision = await request('/api/create-project', { root: hub.root, name: 'Name in use' });
  assert.equal(collision.status, 409);
  assert.equal(await readFile(path.join(hub.root, 'name-in-use'), 'utf8'), 'not a directory');
  const created = await request('/api/create-project', { root: hub.root, name: 'New project' });
  assert.equal(created.status, 200);
  assert.equal((await created.json()).reusedFolder, false);
  assert.equal((await stat(path.join(hub.root, 'new-project'))).isDirectory(), true);
});

test('rename keeps the updated folder and Codex root in sync', { timeout: 30000 }, async (t) => {
  const hub = await hubFixture(t);
  const request = await hub.start();
  const response = await request('/api/rename-project', { root: hub.root, id: 'demo', name: 'New Name' });
  assert.equal(response.status, 200);
  const { id } = await response.json();
  assert.equal(id, 'new-name');
  await assert.rejects(stat(hub.folder), { code: 'ENOENT' });
  assert.equal(await readFile(path.join(hub.root, id, 'project.txt'), 'utf8'), 'test data');
  const { projects } = await hub.readRPC();
  assert.deepEqual(projects[0].roots, [{ path: path.join(hub.root, id) }, { path: hub.retained }]);
});

test('delete leaves all files in place when the recovery record cannot be saved', { timeout: 30000 }, async (t) => {
  const hub = await hubFixture(t);
  const request = await hub.start();
  await mkdir(`${hub.stateFile}.tmp`);
  const response = await request('/api/delete-project', { root: hub.root, id: 'demo', confirmation: 'demo' });
  assert.equal(response.status, 500);
  assert.equal(await readFile(path.join(hub.folder, 'project.txt'), 'utf8'), 'test data');
  assert.equal((await hub.readRPC()).projects[0].roots.length, 2);
});

test('refresh resumes metadata cleanup without deleting a recreated folder', { timeout: 30000 }, async (t) => {
  const hub = await hubFixture(t);
  const initial = await hub.readRPC();
  await hub.writeRPC({ ...initial, rejectWrites: true });
  let request = await hub.start();
  const response = await request('/api/delete-project', { root: hub.root, id: 'demo', confirmation: 'demo' });
  assert.equal(response.status, 200);
  const { catalogSaved, codexUpdated } = await response.json();
  assert.equal(catalogSaved, true);
  assert.equal(codexUpdated, false);
  await assert.rejects(stat(hub.folder), { code: 'ENOENT' });
  assert.equal((await hub.readState()).pendingDeletions.length, 1);

  await hub.stop();
  await hub.writeRPC(initial);
  await mkdir(hub.folder);
  await writeFile(path.join(hub.folder, 'replacement.txt'), 'new owner');
  request = await hub.start();
  assert.equal((await request('/api/sync', { force: true })).status, 200);
  assert.equal(await readFile(path.join(hub.folder, 'replacement.txt'), 'utf8'), 'new owner');
  assert.equal((await hub.readState()).pendingDeletions.length, 1);
  assert.equal((await hub.readRPC()).projects[0].roots.length, 2);

  // Simulate the project being moved elsewhere. Recovery should only touch its old catalog entry.
  await rename(hub.folder, path.join(hub.root, 'replacement'));
  assert.equal((await request('/api/sync', { force: true })).status, 200);
  assert.deepEqual((await hub.readState()).pendingDeletions, []);
  assert.deepEqual((await hub.readRPC()).projects[0].roots, [{ path: hub.retained }]);
  assert.equal(await readFile(path.join(hub.root, 'replacement', 'replacement.txt'), 'utf8'), 'new owner');
});

test('forced update checks bypass the cache and share an in-flight lookup', async () => {
  const tag = 'v0.1.3';
  const name = 'CodexHub-Setup-0.1.3-windows-x64.exe';
  const url = `https://github.com/unkredible/codex-hub/releases/download/${tag}/${name}`;
  let requests = 0;
  const check = createUpdateChecker('0.1.2', async () => {
    if (++requests === 1) return new Response(null, { status: 404 });
    return Response.json({ tag_name: tag, assets: [{ name, state: 'uploaded', browser_download_url: url }] });
  });
  assert.equal(await check(), null);
  assert.equal(await check(), null);
  assert.deepEqual(await Promise.all([check(true), check(true)]), [{ version: '0.1.3', url }, { version: '0.1.3', url }]);
  assert.equal(requests, 2);
});
