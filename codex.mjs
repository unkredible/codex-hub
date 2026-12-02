import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

async function withCodex(action, experimentalApi = false) {
  const child = spawn(process.env.CODEX_HUB_CODEX || 'codex.exe', ['app-server'], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const reader = createInterface({ input: child.stdout });
  let nextId = 0;
  let pending;
  let failure;
  const fail = (error) => {
    failure = error;
    pending?.reject(error);
  };
  child.on('error', fail);
  child.stdin.on('error', fail);
  child.on('exit', () => fail(new Error('Codex si è chiuso.')));
  reader.on('line', (line) => {
    let reply;
    try { reply = JSON.parse(line); } catch { return; }
    if (!pending || reply.id !== pending.id) return;
    if (reply.error) pending.reject(new Error('Codex ha rifiutato la richiesta.'));
    else pending.resolve(reply.result);
  });

  function send(message) {
    child.stdin.write(JSON.stringify(message) + '\n');
  }

  function call(method, params) {
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      pending = { id: ++nextId, resolve, reject };
      send({ id: nextId, method, params });
    });
  }

  const timeout = setTimeout(() => {
    fail(new Error('Codex non ha risposto in tempo.'));
    child.kill();
  }, 20000);

  try {
    await call('initialize', {
      capabilities: { experimentalApi },
      clientInfo: { name: 'codex-hub', title: 'Codex Hub', version: '1.0.0' },
    });
    send({ method: 'initialized' });
    return await action(call);
  } finally {
    pending = undefined;
    clearTimeout(timeout);
    reader.close();
    child.kill();
  }
}

export function withCodexProjects(action) {
  return withCodex(async (call) => {
    const projects = [];
    let cursor;
    do {
      const page = await call('project/list', { cursor, limit: 100 });
      projects.push(...page.data);
      cursor = page.nextCursor;
    } while (cursor);
    return action(projects, call);
  }, true);
}

export function listChats() {
  return withCodex(async (call) => {
    const chats = [];
    for (const archived of [false, true]) {
      let cursor;
      do {
        const page = await call('thread/list', {
          cursor, archived, limit: 100, sortKey: 'updated_at',
          sourceKinds: ['cli', 'vscode', 'appServer'],
          modelProviders: [], useStateDbOnly: true,
        });
        for (const chat of page.data) {
          if (!chat.cwd || chat.ephemeral || chat.parentThreadId) continue;
          chats.push({
            id: chat.id, cwd: chat.cwd, archived,
            title: chat.name?.trim() || chat.preview?.trim().slice(0, 130) || '',
            updated: chat.updatedAt * 1000,
          });
        }
        cursor = page.nextCursor;
      } while (cursor);
    }
    return chats;
  });
}
