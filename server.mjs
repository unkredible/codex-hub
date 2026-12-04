import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { detectCodex, listChats, withCodexProjects } from './codex.mjs';
import { createUpdateChecker } from './updates.mjs';
import { folderName } from './public/project-name.mjs';
import { translate } from './public/i18n.mjs';
import { themes, validTheme } from './public/themes.mjs';

const exec = promisify(execFile);
const { version } = JSON.parse(await readFile(new URL('./version.json', import.meta.url), 'utf8'));
const checkForUpdate = createUpdateChecker(version);
const stateFile = process.env.CODEX_HUB_STATE ||
  path.join(process.env.LOCALAPPDATA, 'Codex Hub', 'catalogo.json');
const instanceFile = stateFile + '.instance';
const relocationsFile = stateFile + '.relocations.json';
const staticDir = fileURLToPath(new URL('./public/', import.meta.url));
const hubFolder = await realpath(fileURLToPath(new URL('.', import.meta.url)));
const port = Number(process.env.CODEX_HUB_PORT ?? 43168);
const host = '127.0.0.1';
const followWindows = process.argv.includes('--open');
const token = randomBytes(32).toString('hex');
const instanceProof = (secret) => createHash('sha256').update(secret).digest('hex');
const buildHash = createHash('sha256');
for (const source of ['./server.mjs', './codex.mjs', './updates.mjs', './version.json',
  './public/project-name.mjs', './public/i18n.mjs', './public/themes.mjs']) {
  buildHash.update(await readFile(new URL(source, import.meta.url))).update('\0');
}
const build = buildHash.digest('hex');
const legacyFolders = { _STANDBY: 'paused', _SHIT: 'archived' };
const codexAppearance = {
  active: { color: 'green', icon: 'folder' },
  lts: { color: 'blue', icon: 'folder' },
  portfolio: { color: 'purple', icon: 'palette' },
  paused: { color: 'yellow', icon: 'folder' },
  archived: { color: 'red', icon: 'folder' },
};
const statuses = Object.keys(codexAppearance);
function lower(value) {
  return path.normalize(value).split(path.sep).join('/').toLowerCase()
    .replace(/^\/\/\?\/unc\//, '//').replace(/^\/\/\?\//, '');
}
const descends = (child, parent) => lower(child).startsWith(lower(parent).replace(/\/$/, '') + '/');
const emptyCatalog = () => ({ imports: {}, items: {} });
let state;
const supportChatFile = path.join(path.dirname(stateFile), 'support-chat.txt');
const supportChat = (await readFile(supportChatFile, 'utf8').catch(() => '')).trim();
try {
  state = JSON.parse(await readFile(stateFile, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  state = { root: '', catalogs: {} };
}

class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function catalogFor(root, snapshot = state) {
  return snapshot.catalogs[lower(root)] ?? emptyCatalog();
}

async function directories(folder) {
  return (await readdir(folder, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && !entry.name.startsWith('.'));
}

async function scan(root, imports = {}) {
  if (!root) return [];
  const main = await directories(root);
  const projects = main.filter((entry) => !Object.hasOwn(legacyFolders, entry.name.toUpperCase()))
    .map((entry) => ({ relative: entry.name, initialStatus: 'active' }));
  for (const entry of main) {
    const name = entry.name.toUpperCase();
    if (!Object.hasOwn(legacyFolders, name)) continue;
    const status = statuses.includes(imports[name]) ? imports[name] : legacyFolders[name];
    for (const child of await directories(path.join(root, entry.name))) {
      projects.push({ relative: path.join(entry.name, child.name), initialStatus: status });
    }
  }
  return projects.map(({ relative, initialStatus }) => ({
    id: lower(relative), relative, name: path.basename(relative),
    path: path.join(root, relative), initialStatus,
  })).filter((project) => lower(project.path) !== lower(hubFolder));
}

async function resolveRoot(input) {
  const value = typeof input === 'string' ? input.trim() : '';
  if (!path.isAbsolute(value)) throw new RequestError('Inserisci un percorso assoluto di Windows.');
  try {
    const resolved = await realpath(value);
    if ((await stat(resolved)).isDirectory()) return resolved;
  } catch {}
  throw new RequestError('La cartella non è accessibile.');
}

async function browseProjectsFolders(input) {
  const folder = await resolveRoot(input.path || homedir());
  try {
    const folders = (await directories(folder)).map(({ name }) => ({ name, path: path.join(folder, name) }));
    folders.sort((a, b) => a.name.localeCompare(b.name, state.language ?? 'en', { numeric: true }));
    const parent = path.dirname(folder);
    return { folder, parent: parent === folder ? null : parent, folders };
  } catch {
    throw new RequestError('La cartella non è accessibile.');
  }
}

let waiting = Promise.resolve();
function enqueueChange(change) {
  const operation = waiting.then(change);
  waiting = operation.catch(() => {});
  return operation;
}

function changeState(change) {
  return enqueueChange(async () => {
    const next = structuredClone(state);
    await change(next);
    await saveState(next);
  });
}

async function saveState(next) {
  await mkdir(path.dirname(stateFile), { recursive: true });
  const temporary = stateFile + '.tmp';
  await writeFile(temporary, JSON.stringify(next, null, 2));
  await rename(temporary, stateFile);
  state = next;
}

async function applyRelocations() {
  let migration;
  try {
    migration = JSON.parse(await readFile(relocationsFile, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  const { root, moves } = migration;
  const current = catalogFor(root);
  const entries = [];
  const handled = new Set(current.handledRelocations ?? []);
  for (const { from, to } of moves) {
    if (handled.has(from)) continue;
    const source = path.join(root, from);
    const id = lower(to);
    const previous = Object.hasOwn(current.items, id) ? current.items[id] : {};
    if (existsSync(source) || !existsSync(path.join(root, to))) continue;
    handled.add(from);
    if (previous.previousPaths?.includes(source)) continue;
    const origin = Object.hasOwn(current.items, lower(from)) ? current.items[lower(from)] : {};
    const parent = path.dirname(from).toUpperCase();
    const initialStatus = current.imports?.[parent];
    entries.push([id, {
      status: statuses.includes(initialStatus) ? initialStatus : legacyFolders[parent],
      ...origin, ...previous,
      previousPaths: [...new Set([...(previous.previousPaths ?? []), ...(origin.previousPaths ?? []), source])],
    }]);
  }
  if (handled.size === (current.handledRelocations?.length ?? 0)) return;
  await changeState((next) => {
    const target = next.catalogs[lower(root)] ??= emptyCatalog();
    target.items = { ...target.items, ...Object.fromEntries(entries) };
    target.handledRelocations = [...handled];
  });
}

function view(project, catalog) {
  const saved = Object.hasOwn(catalog.items, project.id) ? catalog.items[project.id] : {};
  return {
    ...project, alias: saved.alias ?? '',
    pinned: saved.pinned === true, status: saved.status ?? project.initialStatus,
    previousPaths: saved.previousPaths ?? [],
    git: existsSync(path.join(project.path, '.git')),
  };
}

let chatCache = [];
let chatState = 'idle';
let chatTime = 0;
let chatRead;
async function syncChats(force) {
  if (chatRead) return chatRead;
  if (!force && Date.now() - chatTime < 30000) return;
  chatRead = listChats().then((chats) => {
    chatCache = chats;
    chatState = 'ready';
  }).catch(() => {
    chatState = chatCache.length ? 'stale' : 'error';
  }).finally(() => {
    chatTime = Date.now();
    chatRead = undefined;
  });
  return chatRead;
}

async function catalog() {
  const root = state.root;
  const current = catalogFor(root);
  let entries = [];
  let rootError = '';
  try { entries = await scan(root, current.imports); } catch {
    rootError = 'La cartella principale non è accessibile. Controlla il percorso nelle impostazioni.';
  }
  const projects = entries.map((entry) => ({ ...view(entry, current), chats: [] }));
  const owners = projects.flatMap((project) => [project.path, ...project.previousPaths]
    .map((folder) => ({ folder, project }))).sort((a, b) => b.folder.length - a.folder.length);
  for (const { cwd, ...chat } of chatCache) {
    const owner = owners.find(({ folder }) => lower(cwd) === lower(folder) || descends(cwd, folder));
    owner?.project.chats.push(chat);
  }
  for (const project of projects) {
    project.chats.sort((a, b) => b.updated - a.updated);
    project.activity = project.chats[0]?.updated ?? null;
    delete project.previousPaths;
  }
  return {
    root, version, needsSetup: !root, codexAvailable: !!(await detectCodex()),
    recentDays: state.recentDays ?? 14, language: state.language ?? 'en',
    theme: state.theme ?? 'orange', mode: state.mode ?? 'light', projects, chatState, rootError,
    supportChat: /^codex:\/\/threads\/[0-9a-f-]{36}$/i.test(supportChat) ? supportChat : undefined,
  };
}

async function projectById(id, snapshot = state) {
  const current = catalogFor(snapshot.root, snapshot);
  const projects = await scan(snapshot.root, current.imports);
  const project = projects.find((entry) => entry.id === id);
  if (!project) throw new RequestError('La cartella del progetto non è disponibile.', 404);
  return project;
}

async function rootChange(input, snapshot) {
  const root = await resolveRoot(input.root);
  const entries = await scan(root, catalogFor(root, snapshot).imports);
  const changed = lower(root) !== lower(snapshot.root);
  const previous = catalogFor(snapshot.root, snapshot);
  let previousIds = new Set(Object.keys(previous.items));
  try {
    const oldEntries = await scan(snapshot.root, previous.imports);
    previousIds = new Set([...previousIds, ...oldEntries.map((entry) => entry.id)]);
  } catch {}
  const matched = changed ? entries.filter((entry) => previousIds.has(entry.id)) : [];
  return { root, entries, matched, changed, previous };
}

async function findGit(root) {
  const override = process.env.CODEX_HUB_GIT;
  const candidates = override ? [override] : (process.env.PATH ?? '').split(path.delimiter)
    .map((folder) => folder.replace(/^"(.*)"$/, '$1'))
    .filter((folder) => /^[a-z]:[\\/]/i.test(folder))
    .map((folder) => path.join(folder, 'git.exe'));
  for (const candidate of candidates) {
    if (!/^[a-z]:[\\/]/i.test(candidate) || path.extname(candidate).toLowerCase() !== '.exe') continue;
    const executable = await realpath(candidate).catch(() => null);
    if (!executable || !/^[a-z]:[\\/]/i.test(executable) ||
        path.extname(executable).toLowerCase() !== '.exe' || descends(executable, root)) continue;
    if ((await stat(executable).catch(() => null))?.isFile()) return executable;
  }
  return null;
}

async function gitInfo(project, root) {
  if (!existsSync(path.join(project.path, '.git'))) return null;
  const executable = await findGit(root);
  if (!executable || descends(executable, project.path)) return { error: 'Stato Git non disponibile' };
  try {
    const { stdout } = await exec(executable, [
      '--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '--branch',
    ], {
      cwd: project.path, timeout: 5000, windowsHide: true,
    });
    const [branch = '', ...changes] = stdout.trimEnd().split(/\r?\n/);
    return {
      branch: branch.replace(/^## /, '').replace(/^No commits yet on /, '').split('...')[0],
      dirty: changes.length > 0,
    };
  } catch {
    return { error: 'Stato Git non disponibile' };
  }
}

async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16000) throw new RequestError('Richiesta troppo grande.', 413);
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new RequestError('Richiesta non valida.');
  }
}

function validFolderName(value) {
  const name = typeof value === 'string' ? folderName(value) : '';
  const device = /^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])$/i;
  if (!name || name.length > 255 || name.startsWith('.') || name.endsWith('.') ||
      /[<>:"/\\|?*\x00-\x1f]/.test(name) || device.test(name.split('.')[0].trimEnd()) ||
      Object.hasOwn(legacyFolders, name.toUpperCase())) {
    throw new RequestError('Inserisci un nome di cartella valido per Windows.');
  }
  return name;
}

function checkCatalogRoot(input) {
  if (!state.root || typeof input.root !== 'string' || lower(input.root) !== lower(state.root)) {
    throw new RequestError('La cartella principale è cambiata. Aggiorna il catalogo e riprova.', 409);
  }
}

async function checkFolderFree(parent, name, except) {
  const entries = await readdir(parent);
  if (entries.some((entry) => entry !== except && lower(entry) === lower(name))) {
    throw new RequestError('Esiste già un elemento con questo nome nella cartella di destinazione.', 409);
  }
}

async function findExistingProjectFolder(root, name) {
  const entries = (await readdir(root)).filter((entry) => lower(entry) === lower(name));
  if (!entries.length) return null;
  if (entries.length === 1) {
    const folder = path.join(root, entries[0]);
    const info = await lstat(folder);
    if (info.isDirectory() && !info.isSymbolicLink()) return checkedProjectFolder(folder, folder, root);
  }
  throw new RequestError('Esiste già un elemento con questo nome nella cartella di destinazione.', 409);
}

async function createProject(input) {
  const name = validFolderName(input.name);
  const { folder, reusedFolder } = await enqueueChange(async () => {
    checkCatalogRoot(input);
    const root = await resolveRoot(state.root);
    const destination = path.join(root, name);
    try {
      const existing = await findExistingProjectFolder(root, name);
      if (existing) return { folder: existing, reusedFolder: true };
      await mkdir(destination);
    } catch (error) {
      if (error instanceof RequestError) throw error;
      if (error.code === 'EEXIST') {
        const existing = await findExistingProjectFolder(root, name);
        if (existing) return { folder: existing, reusedFolder: true };
        throw new RequestError('Esiste già un elemento con questo nome nella cartella principale.', 409);
      }
      if (error.code === 'EACCES' || error.code === 'EPERM') {
        throw new RequestError('Impossibile creare la cartella nella posizione configurata.', 403);
      }
      throw error;
    }
    return { folder: destination, reusedFolder: false };
  });

  const appearanceSync = await syncCodexAppearance(folder, true);
  const uri = `codex://new?${new URLSearchParams({ path: folder })}`;
  let chatLaunched = false;
  if (await detectCodex()) {
    try {
      await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        "$ErrorActionPreference = 'Stop'; Start-Process -FilePath $env:CODEX_HUB_CHAT_URI"], {
        env: { ...process.env, CODEX_HUB_CHAT_URI: uri }, timeout: 8000, windowsHide: true,
      });
      chatLaunched = true;
    } catch { /* The project is still available in the catalog. */ }
  }
  return { catalog: await catalog(), id: lower(name), reusedFolder, chatLaunched, appearanceSync };
}

async function checkedProjectFolder(candidate, expected, root) {
  const folder = await realpath(candidate);
  const sensitiveLocations = [hubFolder, path.resolve(path.dirname(stateFile))];
  if (!descends(folder, root) || lower(folder) !== lower(expected) ||
      sensitiveLocations.some((location) => lower(location) === lower(folder) || descends(location, folder))) {
    throw new RequestError('Questa cartella è protetta o si trova fuori dal catalogo.', 403);
  }
  return folder;
}

async function verifiedProject(input) {
  checkCatalogRoot(input);
  const project = await projectById(input.id);
  const root = await resolveRoot(state.root);
  const folder = await checkedProjectFolder(project.path, path.join(root, project.relative), root);
  return { ...project, path: folder };
}

function hasRoot(project, folder) {
  return project.roots.some((root) => lower(root.path) === lower(folder));
}

function appearanceMetadata(status) {
  const { color, icon } = codexAppearance[status];
  return { 'appearance.color': color, 'appearance.marker': JSON.stringify({ kind: 'icon', icon }) };
}

async function syncCodexAppearance(folder, registerNew = false) {
  const result = { matched: 0, updated: 0, failed: 0 };
  try {
    await enqueueChange(async () => {
      const current = catalogFor(state.root);
      const entries = await scan(state.root, current.imports);
      const byPath = new Map();
      const byOldPath = new Map();
      for (const entry of entries) {
        const project = view(entry, current);
        byPath.set(lower(project.path), project);
        for (const oldPath of project.previousPaths) byOldPath.set(lower(oldPath), project);
      }
      const target = folder && byPath.get(lower(folder));
      if (!entries.length || (folder && !target)) return;
      await withCodexProjects(async (projects, call) => {
        let registered = false;
        for (const project of projects) {
          const paths = project.roots.map((root) => lower(root.path));
          if (target && paths.includes(lower(target.path))) registered = true;
          // Codex shows one icon per project, including projects with multiple roots.
          const owner = paths.map((p) => byPath.get(p)).find(Boolean)
            ?? paths.map((p) => byOldPath.get(p)).find(Boolean);
          if (!owner || (target && owner !== target)) continue;
          result.matched++;
          const desired = appearanceMetadata(owner.status);
          const matches = (metadata) => Object.entries(desired).every(([k, v]) => metadata?.[k] === v);
          if (matches(project.metadata)) continue;
          try {
            const { project: saved } = await call('project/update', {
              projectId: project.id, metadata: { ...project.metadata, ...desired },
            });
            if (matches(saved.metadata)) result.updated++;
            else result.failed++;
          } catch { result.failed++; }
        }
        if (registerNew && target && !registered) {
          const metadata = appearanceMetadata(target.status);
          await call('project/create', { name: target.name, roots: [{ path: target.path }],
            metadata, idempotencyKey: randomUUID() });
          result.updated++;
          result.matched++;
        }
      });
    });
  } catch { result.failed++; }
  return result;
}

async function renameProject(input) {
  const name = validFolderName(input.name);
  const id = await enqueueChange(async () => {
    const project = await verifiedProject(input);
    const parent = path.dirname(project.path);
    const destination = path.join(parent, name);
    const id = lower(path.join(path.dirname(project.relative), name));
    await checkFolderFree(parent, name, project.name);
    const dotGit = await stat(path.join(project.path, '.git')).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (destination !== project.path && dotGit?.isFile()) {
      throw new RequestError('Questo progetto è collegato a un altro repository Git e va rinominato da Git.', 409);
    }

    const next = structuredClone(state);
    const current = next.catalogs[lower(next.root)] ??= emptyCatalog();
    const item = Object.hasOwn(current.items, project.id) ? current.items[project.id] : {};
    delete item.alias;
    if (destination !== project.path) {
      item.previousPaths = [...new Set([...(item.previousPaths ?? []), project.path])];
    }
    delete current.items[project.id];
    Object.defineProperty(current.items, id, { value: item, enumerable: true, configurable: true, writable: true });

    let moved = false;
    let original;
    let updated;
    try {
      await withCodexProjects(async (projects, call) => {
        const matches = projects.filter((entry) => hasRoot(entry, project.path));
        if (matches.length > 1 || projects.some((entry) => entry !== matches[0] && hasRoot(entry, destination))) {
          throw new RequestError('Più progetti Codex usano questi percorsi. Verifica le voci in Codex.', 409);
        }
        original = matches[0];
        if (destination !== project.path) {
          await rename(project.path, destination);
          moved = true;
        }
        const result = original
          ? await call('project/update', { projectId: original.id, name,
            roots: original.roots.map((root) => lower(root.path) === lower(project.path) ? { path: destination } : root) })
          : await call('project/create', { name, roots: [{ path: destination }],
            metadata: appearanceMetadata(item.status ?? project.initialStatus), idempotencyKey: randomUUID() });
        updated = result.project;
        if (updated.name !== name || !hasRoot(updated, destination)) throw new Error('Dati del progetto Codex inattesi.');
        await saveState(next);
      });
    } catch (error) {
      let restored = true;
      if (moved) {
        try { await rename(destination, project.path); } catch { restored = false; }
      }
      if (restored && updated) {
        try {
          await withCodexProjects((_, call) => original
            ? call('project/update', { projectId: original.id, name: original.name, roots: original.roots })
            : call('project/delete', { projectId: updated.id }));
        } catch { restored = false; }
      }
      if (!restored) throw new RequestError('Rinomina interrotta. Aggiorna il catalogo e verifica il percorso in Codex.', 409);
      if (error instanceof RequestError) throw error;
      if (error.code === 'EACCES' || error.code === 'EPERM' || error.code === 'EBUSY') {
        throw new RequestError('Windows non ha consentito la rinomina. Chiudi le app che usano la cartella e riprova.', 409);
      }
      throw new RequestError('Rinomina interrotta. Verifica che il catalogo locale di Codex sia disponibile e riprova.', 409);
    }
    return id;
  });
  return { catalog: await catalog(), id };
}

async function deleteProject(input) {
  const { catalogSaved, codexUpdated } = await enqueueChange(async () => {
    const project = await verifiedProject(input);
    if (input.confirmation !== project.name) throw new RequestError('Digita il nome esatto della cartella per eliminarla.');
    const root = await resolveRoot(state.root);
    const entry = { root, id: project.id, folder: project.path };
    const original = await lstat(entry.folder, { bigint: true });
    if (!original.isDirectory() || original.isSymbolicLink()) {
      throw new RequestError('Questa cartella è protetta o si trova fuori dal catalogo.', 403);
    }
    const next = structuredClone(state);
    next.pendingDeletions = [...otherDeletions(next, entry), entry];
    await saveState(next);
    try {
      const current = await lstat(entry.folder, { bigint: true });
      if (!current.isDirectory() || current.isSymbolicLink() ||
          current.dev !== original.dev || current.ino !== original.ino ||
          lower(await realpath(entry.folder)) !== lower(entry.folder)) {
        throw new RequestError('La cartella del progetto è cambiata. Aggiorna il catalogo e riprova.', 409);
      }
      await rm(project.path, { recursive: true, maxRetries: 2, retryDelay: 150 });
    } catch (error) {
      if (error instanceof RequestError) throw error;
      throw new RequestError('Eliminazione incompleta. Chiudi le app che usano la cartella, aggiorna e riprova.', 409);
    }
    return finishDeletion(entry);
  });
  return { catalog: await catalog(), catalogSaved, codexUpdated };
}

async function deletionCanFinish(entry) {
  if (!entry || typeof entry.root !== 'string' || typeof entry.folder !== 'string' ||
      !path.isAbsolute(entry.root) || !path.isAbsolute(entry.folder) ||
      !descends(entry.folder, entry.root) || lower(path.relative(entry.root, entry.folder)) !== entry.id) return false;
  const parent = path.dirname(entry.folder);
  const resolvedParent = await realpath(parent).catch(() => null);
  if (!resolvedParent || lower(resolvedParent) !== lower(parent)) return false;
  try { await lstat(entry.folder); } catch (error) { return error.code === 'ENOENT'; }
  return false;
}

function otherDeletions(snapshot, entry) {
  return (snapshot.pendingDeletions ?? []).filter((item) => lower(item.folder) !== lower(entry.folder));
}

async function finishDeletion(entry, codexAvailable = true) {
  if (!await deletionCanFinish(entry)) return { catalogSaved: false, codexUpdated: false };
  const next = structuredClone(state);
  const current = catalogFor(entry.root, next);
  delete current.items[entry.id];
  const updateCodex = codexAvailable ? withCodexProjects(async (projects, call) => {
    for (const project of projects.filter((candidate) => hasRoot(candidate, entry.folder))) {
      if (!await deletionCanFinish(entry)) throw new Error('Deleted project path is in use again');
      const roots = project.roots.filter((root) => lower(root.path) !== lower(entry.folder));
      if (roots.length) await call('project/update', { projectId: project.id, roots });
      else await call('project/delete', { projectId: project.id });
    }
  }) : undefined;
  const [saved, codex] = await Promise.allSettled([saveState(next), updateCodex]);
  const result = { catalogSaved: saved.status === 'fulfilled', codexUpdated: codexAvailable && codex.status === 'fulfilled' };
  if (result.catalogSaved && result.codexUpdated) {
    try { await saveState({ ...state, pendingDeletions: otherDeletions(state, entry) }); }
    catch { result.catalogSaved = false; }
  }
  return result;
}

function recoverDeletions(codexAvailable) {
  return enqueueChange(async () => {
    for (const entry of state.pendingDeletions ?? []) await finishDeletion(entry, codexAvailable);
  });
}

async function api(url, req) {
  const route = url.pathname;
  if (req.method === 'GET') {
    if (route === '/api/catalog') return catalog();
    if (route === '/api/update') {
      const update = await checkForUpdate(url.searchParams.get('force') === '1');
      return { version: update?.version ?? null };
    }
  }
  if (req.method === 'POST') {
    const input = await body(req);
    if (route === '/api/git') {
      if (input.trusted !== true) throw new RequestError('Conferma di fidarti di questo repository Git.', 403);
      const project = await verifiedProject(input);
      return gitInfo(project, input.root);
    }
    if (route === '/api/download-update') {
      const update = await checkForUpdate();
      if (!update || update.version !== input.version) throw new RequestError('Aggiornamento non disponibile.', 404);
      try {
        await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
          "$ErrorActionPreference = 'Stop'; Start-Process -FilePath $env:CODEX_HUB_UPDATE_URL"], {
          env: { ...process.env, CODEX_HUB_UPDATE_URL: update.url }, windowsHide: true, timeout: 5000,
        });
      } catch { throw new RequestError('Impossibile aprire il download su GitHub.', 502); }
      return { ok: true };
    }
    if (route === '/api/create-project') return createProject(input);
    if (route === '/api/rename-project') return renameProject(input);
    if (route === '/api/delete-project') return deleteProject(input);
    if (route === '/api/sync') {
      const executable = await detectCodex(input.force === true);
      if (state.pendingDeletions?.length) await recoverDeletions(!!executable);
      const [appearanceSync] = await Promise.all([
        executable ? syncCodexAppearance() : { matched: 0, updated: 0, failed: 0 },
        syncChats(input.force === true),
      ]);
      return { ...await catalog(), appearanceSync };
    }
    if (route === '/api/project') {
      if (Object.hasOwn(input, 'status') && !statuses.includes(input.status)) {
        throw new RequestError('Stato progetto non valido.');
      }
      let folder;
      await changeState(async (next) => {
        if (input.root !== undefined) checkCatalogRoot(input);
        const project = await projectById(input.id, next);
        folder = project.path;
        const current = next.catalogs[lower(next.root)] ??= emptyCatalog();
        const item = { ...(Object.hasOwn(current.items, project.id) ? current.items[project.id] : {}) };
        if (typeof input.pinned === 'boolean') item.pinned = input.pinned;
        if (statuses.includes(input.status)) item.status = input.status;
        Object.defineProperty(current.items, project.id, {
          value: item, enumerable: true, writable: true, configurable: true,
        });
      });
      if (!input.status) return catalog();
      const appearanceSync = await syncCodexAppearance(folder);
      return { ...await catalog(), appearanceSync };
    }
    if (route === '/api/root-preview') {
      const result = await rootChange(input, state);
      return { changed: result.changed, matches: result.matched.length, total: result.entries.length };
    }
    if (route === '/api/browse-folders') return browseProjectsFolders(input);
    if (route === '/api/settings') {
      const needsSetup = !state.root;
      let rootChanged = false;
      await changeState(async (next) => {
        if (Object.hasOwn(input, 'language')) {
          if (!['en', 'it'].includes(input.language)) throw new RequestError('Lingua non disponibile.');
          next.language = input.language;
        }
        if (Object.hasOwn(input, 'theme')) {
          if (!validTheme(input.theme)) throw new RequestError('Colore non disponibile.');
          next.theme = input.theme;
        }
        if (Object.hasOwn(input, 'mode')) {
          if (!['light', 'dark'].includes(input.mode)) throw new RequestError('Modalità non disponibile.');
          next.mode = input.mode;
        }
        if (Object.hasOwn(input, 'recentDays')) {
          if (!Number.isSafeInteger(input.recentDays) || input.recentDays < 1) {
            throw new RequestError('Inserisci un numero intero di giorni maggiore di zero.');
          }
          next.recentDays = input.recentDays;
        }
        if (input.root === undefined && ['recentDays', 'language', 'theme', 'mode'].some((key) => Object.hasOwn(input, key))) return;
        const result = await rootChange(input, next);
        rootChanged = result.changed;
        const target = next.catalogs[lower(result.root)] ??= emptyCatalog();
        if (input.reconnect === true) {
          for (const entry of result.matched) {
            const old = Object.hasOwn(result.previous.items, entry.id) ? result.previous.items[entry.id] : {};
            const existing = Object.hasOwn(target.items, entry.id) ? target.items[entry.id] : {};
            const previousPaths = [...new Set([
              ...(existing.previousPaths ?? []), ...(old.previousPaths ?? []),
              path.join(next.root, entry.relative),
            ])].filter((folder) => lower(folder) !== lower(entry.path));
            Object.defineProperty(target.items, entry.id, {
              value: { ...old, ...existing, previousPaths },
              enumerable: true, writable: true, configurable: true,
            });
          }
        }
        next.root = result.root;
      });
      if (!rootChanged || needsSetup) return catalog();
      const appearanceSync = await syncCodexAppearance();
      return { ...await catalog(), appearanceSync };
    }
    if (route === '/api/folder') {
      const project = await projectById(input.id);
      const child = spawn('explorer.exe', [project.path], { detached: true, stdio: 'ignore' });
      await new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
      child.unref();
      return { ok: true };
    }
  }
  throw new RequestError('Risorsa non trovata.', 404);
}

const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/fonts/fonts.css', ['fonts/fonts.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/i18n.mjs', ['i18n.mjs', 'text/javascript; charset=utf-8']],
  ['/themes.mjs', ['themes.mjs', 'text/javascript; charset=utf-8']],
  ['/project-name.mjs', ['project-name.mjs', 'text/javascript; charset=utf-8']],
  ...Object.keys(themes).map((theme) => [`/icons/${theme}.png`, [`icons/${theme}.png`, 'image/png']]),
]);
for (const font of await readdir(path.join(staticDir, 'fonts'), { withFileTypes: true })) {
  if (font.isFile() && /^[a-z0-9-]+\.woff2$/.test(font.name)) {
    staticFiles.set(`/fonts/${font.name}`, [`fonts/${font.name}`, 'font/woff2']);
  }
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

function requestFailure(res, status, message) {
  json(res, status, { error: translate(state.language, message) });
}

let openWindows = 0;
const desktopWindows = new Set();
let shutdownTimer;

function closeWhenIdle(waitMs) {
  clearTimeout(shutdownTimer);
  if (openWindows === 0 && desktopWindows.size === 0) {
    shutdownTimer = setTimeout(() => server.close(), waitMs);
  }
}

function watchWindow(res) {
  if (!followWindows) return res.writeHead(204).end();
  openWindows++;
  clearTimeout(shutdownTimer);
  res.once('close', () => {
    openWindows--;
    closeWhenIdle(5000);
  });
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  res.write(': finestra aperta\n\n');
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  const base = `http://${host}:${server.address().port}`;
  if (req.headers.host !== new URL(base).host ||
      (req.headers.origin && req.headers.origin !== base)) return requestFailure(res, 403, 'Accesso negato.');
  try {
    const url = new URL(req.url, base);
    if (req.method === 'GET' && url.pathname === '/_instance') {
      return json(res, 200, { proof: instanceProof(token), build, windowTracking: followWindows });
    }
    if (url.pathname.startsWith('/api/')) {
      if (req.headers.authorization !== `Bearer ${token}`) {
        return requestFailure(res, 401, 'Riapri Codex Hub dal launcher.');
      }
      if (req.method === 'GET' && url.pathname === '/api/window') return watchWindow(res);
      return json(res, 200, await api(url, req));
    }
    const file = staticFiles.get(url.pathname);
    if (req.method !== 'GET' || !file) return requestFailure(res, 404, 'Risorsa non trovata.');
    const contents = await readFile(path.join(staticDir, file[0]));
    res.writeHead(200, { 'Content-Type': file[1] });
    res.end(contents);
  } catch (error) {
    if (!(error instanceof RequestError)) console.error(error);
    requestFailure(res, error.status ?? 500, error.status ? error.message : 'Operazione non riuscita. Riprova.');
  }
});

function showHub(origin, secret) {
  const url = `${origin}/#${secret}`;
  console.log(`Codex Hub · ${origin}`);
  if (!followWindows) return;
  const desktop = [
    path.join(hubFolder, 'desktop', 'runtime', 'CodexHubWindow.exe'),
    path.join(process.env.LOCALAPPDATA, 'Codex Hub', 'Desktop', 'CodexHubWindow.exe'),
  ].find(existsSync);
  if (desktop) {
    const app = spawn(desktop, [url], { detached: true, stdio: 'ignore' });
    if (server.listening) {
      desktopWindows.add(app);
      clearTimeout(shutdownTimer);
    }
    app.once('error', () => showInEdge(url));
    app.once('exit', (code) => { if (code) showInEdge(url); });
    app.once('close', (code) => {
      if (desktopWindows.delete(app)) closeWhenIdle(code === 0 ? 5000 : 60000);
    });
    app.unref();
    return;
  }
  showInEdge(url);
}

function showInEdge(url) {
  const browser = [
    path.join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles ?? 'C:/Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ].find(existsSync);
  if (!browser) return;
  const app = spawn(browser, [`--app=${url}`], { detached: true, stdio: 'ignore' });
  app.on('error', () => console.error('Impossibile aprire Codex Hub in Microsoft Edge.'));
  app.unref();
}

async function findRunningHub(origin) {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) await delay(150);
    try {
      const secret = await readFile(instanceFile, 'utf8');
      if (!/^[0-9a-f]{64}$/.test(secret)) continue;
      const response = await fetch(`${origin}/_instance`, {
        redirect: 'error', signal: AbortSignal.timeout(300),
      });
      if (!response.ok) continue;
      const { proof, build, windowTracking } = await response.json();
      if (proof === instanceProof(secret)) return { secret, build, windowTracking };
    } catch { /* The first process may still be starting. */ }
  }
}

server.on('error', async (error) => {
  if (error.code === 'EADDRINUSE') {
    const origin = `http://${host}:${port}`;
    const running = await findRunningHub(origin);
    if (running && running.build !== build) {
      console.error('È aperta una versione precedente di Codex Hub. Chiudi tutte le finestre dell’hub, attendi cinque secondi e rilancia.');
    } else if (running?.windowTracking || (running && !followWindows)) return showHub(origin, running.secret);
    else if (running) console.error('Per attivare lo spegnimento automatico, chiudi il terminale del server già attivo e riavvia Codex Hub.');
    else console.error(`La porta locale ${port} è occupata. Chiudi il programma che la usa e riprova.`);
  } else console.error(error.message);
  process.exitCode = 1;
});

server.listen(port, host, async () => {
  try {
    await applyRelocations();
    await mkdir(path.dirname(instanceFile), { recursive: true });
    await writeFile(instanceFile + '.tmp', token, { mode: 0o600 });
    await rename(instanceFile + '.tmp', instanceFile);
    if (followWindows) closeWhenIdle(60000);
    showHub(`http://${host}:${server.address().port}`, token);
  } catch (error) {
    console.error(`Impossibile avviare Codex Hub: ${error.message}`);
    server.close();
    process.exitCode = 1;
  }
});
