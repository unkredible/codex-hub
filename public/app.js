import { folderName } from './project-name.mjs';
import { translate } from './i18n.mjs';
import { themes, validTheme } from './themes.mjs';

const get = (id) => document.getElementById(id);
const query = get('query');
const order = get('order');
const statusFilter = get('status-filter');
const list = get('projects');
const detail = get('detail');
const dialog = get('settings-dialog');
const setupDialog = get('setup-dialog');
const createDialog = get('create-project-dialog');
const manageDialog = get('manage-project-dialog');
const newProject = get('new-project');
let token = location.hash.slice(1);
if (/^[0-9a-f]{64}$/.test(token)) {
  sessionStorage.setItem('hub-token', token);
  history.replaceState(null, '', location.pathname + location.search);
} else token = sessionStorage.getItem('hub-token') || '';

const glyphs = {
  folder: 'E8B7', recent: 'E823', all: 'E80A', settings: 'E713', sync: 'E72C',
  search: 'E721', pin: 'E718', plus: 'E710', open: 'E8A7', close: 'E8BB', chat: 'E8BD',
};
const statusNames = { active: 'Attivo', lts: 'LTS', portfolio: 'Portfolio', paused: 'In pausa', archived: 'Archiviato' };
const views = {
  recent: 'Attività recenti',
  all: 'Tutti i progetti',
};
const dateFormat = (language) => new Intl.DateTimeFormat(language, {
  day: 'numeric', month: 'short', year: 'numeric',
});
const nameOrder = (language) => new Intl.Collator(language, { numeric: true, sensitivity: 'base' });
let language = 'en';
let formatDate = dateFormat(language);
let collator = nameOrder(language);
const t = (message, values) => translate(language, message, values);
const mobile = matchMedia('(max-width: 850px)');
let data = { root: '', projects: [], chatState: 'idle' };
let view = 'recent';
let selected = null;
let detailKey = '';
let lastRow;
let loaded = false;
let syncing = false;
let updating = false;
let startupError = '';
let toastTimer;
let rootPreview;
let managedProject;
let settingsRevision = 0;
let updateVersion;
const updateNotice = get('update-notice');
const downloadUpdate = get('download-update');
const settingsForm = get('settings-form');
const themeInputs = new Map(Object.entries(themes).map(([id, [label]]) => {
  const input = el('input');
  Object.assign(input, { type: 'radio', name: 'theme', value: id });
  const dot = el('span', 'swatch-dot');
  dot.dataset.color = id;
  const swatch = el('label', 'swatch', input, dot);
  get('theme').append(swatch);
  return [id, { input, swatch, label }];
}));

function renderLanguage() {
  const next = data.language === 'it' ? 'it' : 'en';
  if (document.documentElement.lang === next && get('sync').textContent) return;
  document.documentElement.lang = language = next;
  formatDate = dateFormat(language);
  collator = nameOrder(language);
  detailKey = '';
  for (const element of document.querySelectorAll('[data-i18n]')) {
    element.textContent = t(element.dataset.i18n);
  }
  for (const attribute of ['title', 'aria-label', 'placeholder']) {
    for (const element of document.querySelectorAll(`[data-i18n-${attribute}]`)) {
      element.setAttribute(attribute, t(element.getAttribute(`data-i18n-${attribute}`)));
    }
  }
  get('sync').replaceChildren(icon('sync'), t('Aggiorna'));
  for (const { input, swatch, label } of themeInputs.values()) {
    swatch.title = t(label);
    input.setAttribute('aria-label', t(label));
  }
  renderUpdate();
}

function renderUpdate() {
  updateNotice.hidden = !updateVersion;
  get('update-message').textContent = updateVersion
    ? t('Versione {version} disponibile', { version: updateVersion })
    : '';
}

async function refreshUpdate(force = false) {
  try {
    updateVersion = (await api(force ? '/api/update?force=1' : '/api/update')).version;
    renderUpdate();
  } catch { /* The library remains usable if an update check is unavailable. */ }
}

downloadUpdate.addEventListener('click', async () => {
  downloadUpdate.disabled = true;
  try {
    await api('/api/download-update', { version: updateVersion });
  } catch (error) {
    toast(error.message, true);
    refreshUpdate();
  } finally { downloadUpdate.disabled = false; }
});

function renderTheme() {
  const theme = validTheme(data.theme) ? data.theme : 'orange';
  document.documentElement.dataset.mode = data.mode === 'dark' ? 'dark' : 'light';
  if (document.documentElement.dataset.theme === theme) return;
  document.documentElement.dataset.theme = theme;
  const image = `/icons/${theme}.png`;
  get('hub-mark').src = image;
  get('hub-favicon').href = image;
  document.querySelector('meta[name="theme-color"]').content = themes[theme][1];
  window.chrome?.webview?.postMessage(theme);
}

function el(tag, className = '', ...children) {
  const item = document.createElement(tag);
  item.className = className;
  item.append(...children);
  return item;
}

function icon(name) {
  const item = el('span', 'icon', String.fromCharCode(parseInt(glyphs[name], 16)));
  item.setAttribute('aria-hidden', 'true');
  return item;
}

function button(label, type, click, glyph) {
  const item = el('button', type, ...(glyph ? [icon(glyph)] : []), ...(label ? [label] : []));
  item.type = 'button';
  if (click) item.addEventListener('click', click);
  return item;
}

function iconButton(label, glyph, click) {
  const item = button('', 'icon-button', click, glyph);
  item.title = label;
  item.setAttribute('aria-label', label);
  return item;
}

function link(label, type, href, glyph) {
  const item = el('a', type, icon(glyph), label);
  item.href = href;
  return item;
}

async function api(url, payload) {
  const headers = { Authorization: `Bearer ${token}` };
  const options = { headers };
  if (payload !== undefined) {
    options.method = 'POST';
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(payload);
  }
  let response;
  try { response = await fetch(url, options); }
  catch { throw new Error(t('Connessione all’Hub interrotta. Riapri Codex Hub dal launcher.')); }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function toast(message, error = false) {
  const target = get('toast');
  target.textContent = message;
  target.classList.toggle('error', error);
  target.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { target.hidden = true; }, 4500);
}

function nameOf(project) {
  return project.alias || project.name;
}

function day(timestamp) {
  return timestamp ? formatDate.format(timestamp) : '—';
}

function inView(project, target) {
  if (target === 'all') return true;
  const age = Date.now() - project.activity;
  return Number.isFinite(project.activity) && age >= 0 && age <= (data.recentDays ?? 14) * 86400000 &&
    (project.status === 'active' || project.status === 'lts' || (project.status === 'paused' && project.pinned));
}

function closeDetail(restoreFocus = false) {
  document.body.classList.remove('detail-open');
  if (restoreFocus) (lastRow?.isConnected ? lastRow : query).focus();
}

function setView(value) {
  view = value;
  query.value = '';
  statusFilter.value = '';
  closeDetail();
  render();
  get('views').querySelector('[aria-current]')?.focus();
}

function projectRow(id) {
  return list.querySelector(`[data-project-id="${CSS.escape(id)}"]`);
}

function projectStatus(project, fromList = false) {
  const control = el('select', `${fromList ? 'row-status' : 'detail-status'} ${project.status}`);
  for (const [value, label] of Object.entries(statusNames)) control.append(new Option(t(label), value));
  control.value = project.status;
  control.addEventListener('change', async () => {
    const ok = await patchProject(project, { status: control.value }, t('Stato del progetto aggiornato'), control);
    if (!ok) {
      control.value = project.status;
      control.focus();
      return;
    }
    const updated = fromList
      ? projectRow(project.id)?.querySelector('.row-status')
      : selected === project.id ? get('project-state') : null;
    if (updated) updated.focus({ preventScroll: true });
    else {
      closeDetail();
      statusFilter.focus();
    }
  });
  return control;
}

function row(project) {
  const subtitle = view === 'recent' && !query.value.trim()
    ? project.chats[0]?.title || project.relative
    : project.relative;
  const meta = el('span', 'project-meta', subtitle);
  meta.title = subtitle;
  const item = button('', 'project', () => {
    selected = project.id;
    document.body.classList.add('detail-open');
    render();
    lastRow = list.querySelector('[aria-pressed=true]');
    if (mobile.matches) detail.focus();
    else lastRow?.focus({ preventScroll: true });
  });
  item.append(el('b', '', nameOf(project)));
  item.title = nameOf(project);
  item.setAttribute('aria-pressed', project.id === selected);
  const rename = button('', 'row-rename', () => openManageProject('rename', project));
  rename.append(get('rename-icon').content.cloneNode(true));
  rename.title = t('Rinomina');
  rename.setAttribute('aria-label', t('Rinomina {name}', { name: nameOf(project) }));
  const status = projectStatus(project, true);
  status.setAttribute('aria-label', t('Stato di {name}', { name: nameOf(project) }));
  const text = el('div', 'project-text', el('div', 'project-title', item, rename,
    ...(project.pinned ? [icon('pin')] : [])), meta);
  const entry = el('li', 'project-row', el('div', 'project-cell', el('span', 'folder-icon', icon('folder')), text), status,
    el('span', 'project-date', day(project.activity)));
  entry.dataset.projectId = project.id;
  entry.addEventListener('click', (event) => {
    if (!event.target.closest('button, select')) item.click();
  });
  return entry;
}

function render() {
  renderLanguage();
  renderTheme();
  const terms = query.value.trim().toLocaleLowerCase(language).split(/\s+/).filter(Boolean);
  const projects = data.projects.filter((project) => {
    if (statusFilter.value && project.status !== statusFilter.value) return false;
    if (!terms.length) return inView(project, view);
    const searchable = `${project.name} ${project.alias} ${project.path}`.toLocaleLowerCase(language);
    return terms.every((term) => searchable.includes(term));
  });
  projects.sort((a, b) => {
    const byName = collator.compare(nameOf(a), nameOf(b));
    if (order.value === 'name') return byName;
    return Number(b.pinned) - Number(a.pinned) || (b.activity ?? 0) - (a.activity ?? 0) || byName;
  });

  get('root').replaceChildren(icon('folder'), el('span', '', data.root || t('Cartella principale')));
  get('root').title = data.root || t('Cambia cartella principale');
  newProject.disabled = !loaded || data.needsSetup || !!data.rootError;
  const days = data.recentDays ?? 14;
  const periodLabel = days === 1 ? t('nelle ultime 24 ore') : t('negli ultimi {days} giorni', { days });
  get('heading').textContent = terms.length ? t('Risultati') : t(views[view]);
  get('description').textContent = terms.length ? t('Ricerca in tutte le cartelle, archivio incluso.')
    : view === 'recent' ? t('Progetti con attività in chat {period}.', { period: periodLabel }) : t('Cerca e organizza le cartelle della tua libreria.');
  get('views').replaceChildren(...Object.entries(views).map(([id, label]) => {
    const item = button(t(label), 'nav-item', () => setView(id), id);
    item.append(el('span', 'nav-count', String(data.projects.filter((project) => inView(project, id)).length)));
    if (id === view && !terms.length) item.setAttribute('aria-current', 'page');
    return item;
  }));

  const current = projects.find((project) => project.id === selected) ?? projects[0];
  selected = current?.id ?? null;
  list.replaceChildren(...projects.map(row));
  const empty = get('empty');
  empty.hidden = projects.length > 0;
  if (!projects.length) {
    const message = startupError || t(data.rootError ?? '') || (!loaded ? t('Caricamento dei progetti…')
      : terms.length ? t('Nessun progetto corrisponde alla ricerca.')
      : statusFilter.value ? t('Nessun progetto con lo stato selezionato.')
      : view === 'recent' ? t('Nessun progetto con attività in chat {period}.', { period: periodLabel })
      : t('Nessun progetto in questa vista.'));
    empty.replaceChildren(el('p', '', message));
    if (loaded && !terms.length && (view === 'recent' || data.rootError)) {
      empty.append(data.rootError
        ? button(t('Impostazioni'), 'button secondary', openSettings, 'settings')
        : button(t('Vedi tutti i progetti'), 'button secondary', () => setView('all'), 'all'));
    }
  }
  get('result-count').textContent = loaded ? `${projects.length} ${projects.length === 1 ? t('risultato') : t('risultati')}` : '';
  get('library-total').textContent = loaded ? data.projects.length : '—';
  const connection = get('connection');
  const label = syncing ? t('Sincronizzazione…') : {
    idle: t('Chat da sincronizzare'), ready: t('Codex collegato'),
    stale: t('Chat non aggiornate'), error: t('Chat non disponibili'),
  }[data.chatState];
  connection.textContent = label;
  connection.className = `connection ${data.chatState === 'stale' ? 'error' : data.chatState}`;
  renderDetail(current);
}

const chatURL = (chat) => `codex://threads/${encodeURIComponent(chat.id)}`;

function chatList(chats) {
  const target = el('ul', 'chat-list');
  for (const chat of chats) {
    const content = el('span', '', chat.title || t('Chat senza titolo'), el('small', '', day(chat.updated)));
    target.append(el('li', '', link(content, 'chat-link', chatURL(chat), 'chat')));
    target.lastChild.firstChild.append(icon('open'));
  }
  return target;
}

function renderDetail(project) {
  const identity = project ? JSON.stringify([project, data.chatState]) : '';
  if (detailKey === identity && detail.childNodes.length) return;
  detailKey = identity;
  if (!project) {
    closeDetail();
    detail.replaceChildren(el('div', 'detail-content', el('p', 'label', t('Scheda progetto')),
      el('div', 'empty', t('Seleziona un progetto dalla libreria.'))));
    return;
  }
  const selectedChat = project.chats.find((chat) => !chat.archived);
  const archived = project.chats.filter((chat) => chat.archived);
  const active = project.chats.filter((chat) => !chat.archived);
  const pin = iconButton(project.pinned ? t('Rimuovi dai preferiti') : t('Fissa tra i preferiti'), 'pin',
    () => patchProject(project, { pinned: !project.pinned }, project.pinned ? t('Progetto rimosso dai preferiti') : t('Progetto fissato'), pin));
  pin.setAttribute('aria-pressed', project.pinned);
  const folder = iconButton(t('Apri in Esplora file'), 'folder', async () => {
    try { await api('/api/folder', { id: project.id }); }
    catch (error) { toast(error.message, true); }
  });
  const close = iconButton(t('Chiudi scheda'), 'close', () => closeDetail(true));
  close.classList.add('close-detail');
  const actions = el('div', 'detail-actions');
  if (selectedChat) actions.append(link(t('Riprendi in Codex'), 'button primary', chatURL(selectedChat), 'open'));
  actions.append(link(t('Nuova chat'), `button ${selectedChat ? 'secondary' : 'primary'}`,
    `codex://new?${new URLSearchParams({ path: project.path })}`, 'plus'));

  const chatItems = el('div', 'detail-chats-scroll');
  const chatSection = el('section', 'detail-section detail-chats', el('h3', '', t('Chat Codex')), chatItems);
  if (!active.length) chatItems.append(el('p', 'muted',
    data.chatState === 'idle' ? t('Sincronizzazione in corso…') :
      data.chatState === 'error' ? t('Cronologia non disponibile. Riprova con Aggiorna.') :
        t('Nessuna chat attiva per questa cartella.')));
  else chatItems.append(chatList(active.slice(0, 5)));
  if (active.length > 5) chatItems.append(el('details', '', el('summary', '', t('Altre chat ({count})', { count: active.length - 5 })), chatList(active.slice(5))));
  if (archived.length) chatItems.append(el('details', '', el('summary', '', t('Chat archiviate ({count})', { count: archived.length })), chatList(archived)));

  const status = projectStatus(project);
  status.id = 'project-state';
  const statusLabel = el('label', 'state-label', t('Stato'));
  statusLabel.htmlFor = status.id;
  const settings = el('section', 'detail-section manage-actions',
    button(t('Elimina dal disco'), 'button danger', () => openManageProject('delete', project)));
  const info = el('div', 'detail-content',
    el('div', 'detail-caption', el('div', 'state-control', statusLabel, status), close),
    el('div', 'detail-heading', el('h2', '', nameOf(project)), el('div', 'detail-tools', folder, pin)),
    el('code', 'detail-path', project.path), actions);
  if (project.git) {
    const target = el('p', 'git-info');
    target.hidden = true;
    const control = button(t('Controlla stato Git'), 'button secondary', async () => {
      if (!confirm(t('La configurazione del repository può eseguire comandi. Continuare solo se ti fidi di questo repository.'))) return;
      control.disabled = true;
      target.textContent = t('Lettura stato Git…');
      target.hidden = false;
      try {
        const git = await api('/api/git', { root: data.root, id: project.id, trusted: true });
        target.replaceChildren(...(git?.branch ? [
          el('span', '', git.branch), el('span', git.dirty ? 'dirty' : '', git.dirty ? t('Modifiche locali') : t('Nessuna modifica')),
        ] : [t(git?.error || 'Stato Git non disponibile')]));
      } catch (error) {
        target.textContent = error.message;
      } finally {
        control.disabled = false;
      }
    });
    actions.append(control);
    info.append(target);
  }
  info.append(chatSection, settings);
  detail.replaceChildren(info);
}

async function patchProject(project, change, message, control) {
  if (updating) return false;
  updating = true;
  control.disabled = true;
  try {
    const next = await api('/api/project', { root: data.root, id: project.id, ...change });
    if (change.status && next.projects.find((item) => item.id === project.id)?.status !== change.status) {
      throw new Error(t('Stato non salvato. Chiudi tutte le finestre di Codex Hub e riaprilo dal launcher.'));
    }
    data = next;
    render();
    if (change.status && !next.appearanceSync) {
      toast(t('Stato salvato. Riapri Codex Hub dal launcher per sincronizzare le icone.'), true);
    } else if (next.appearanceSync?.failed) {
      toast(t('Stato salvato. Premi Aggiorna per riprovare a sincronizzare l’icona in Codex.'), true);
    } else toast(message);
    return true;
  } catch (error) {
    toast(error.message, true);
    return false;
  } finally {
    updating = false;
    control.disabled = false;
  }
}

async function refresh(force) {
  if (syncing || updating) return;
  if (force) refreshUpdate(true);
  syncing = true;
  const control = get('sync');
  const revision = settingsRevision;
  control.disabled = true;
  render();
  try {
    const next = await api('/api/sync', { force });
    if (revision !== settingsRevision) return;
    data = next;
    if (force) detailKey = '';
    if (force || data.appearanceSync?.failed) {
      const issues = [];
      if (data.chatState !== 'ready') issues.push(t('Chat non aggiornate.'));
      if (data.appearanceSync?.failed) issues.push(t('Premi Aggiorna per riprovare a sincronizzare le icone in Codex.'));
      if (!data.appearanceSync) issues.push(t('Riapri Codex Hub dal launcher per sincronizzare le icone.'));
      toast(issues.join(' ') || t('Catalogo, chat e icone aggiornati'), issues.length > 0);
    }
  } catch (error) {
    if (force) toast(error.message, true);
  } finally {
    syncing = false;
    control.disabled = false;
    render();
  }
}

function openSettings() {
  get('root-input').value = data.root;
  get('recent-days').value = data.recentDays ?? 14;
  get('language').value = language;
  themeInputs.get(validTheme(data.theme) ? data.theme : 'orange').input.checked = true;
  settingsForm.elements.mode.value = data.mode === 'dark' ? 'dark' : 'light';
  const chatLink = get('settings-chat-link');
  chatLink.hidden = !data.supportChat;
  if (data.supportChat) chatLink.href = data.supportChat;
  get('settings-error').textContent = '';
  const version = get('hub-version');
  version.hidden = !data.version;
  version.textContent = data.version ? t('Versione {version}', { version: data.version }) : '';
  renderSettingsStatus();
  invalidatePreview();
  dialog.showModal();
}


const folderDialog = get('folder-dialog');
const folderPath = get('folder-path');
const folderParent = get('folder-parent');
const folderList = get('folder-list');
const folderError = get('folder-error');
const selectFolder = get('select-folder');
let folderSelection;
let chooseFolder;
let folderRequest = 0;

async function showFolder(path) {
  const request = ++folderRequest;
  folderSelection = null;
  selectFolder.disabled = folderParent.disabled = true;
  folderList.replaceChildren();
  folderError.textContent = '';
  try {
    const result = await api('/api/browse-folders', { path });
    if (request !== folderRequest || !folderDialog.open) return;
    folderSelection = result;
    folderPath.value = result.folder;
    selectFolder.disabled = false;
    folderParent.disabled = !result.parent;
    folderList.replaceChildren(...result.folders.map((folder) =>
      el('li', '', button(folder.name, '', () => showFolder(folder.path), 'folder'))));
    if (!result.folders.length) folderList.append(el('li', 'muted', t('Nessuna sottocartella')));
  } catch (error) {
    if (request === folderRequest) folderError.textContent = error.message;
  }
}

function browseFolder(field, afterSelect) {
  folderPath.value = field.value.trim();
  chooseFolder = (path) => {
    field.value = path;
    afterSelect?.();
  };
  folderDialog.showModal();
  showFolder(folderPath.value);
}

const closeFolder = get('close-folder');
closeFolder.append(icon('close'));
closeFolder.addEventListener('click', () => folderDialog.close());
folderDialog.addEventListener('close', () => {
  if (folderDialog.open) return;
  folderRequest++;
  chooseFolder = null;
});
folderPath.addEventListener('input', () => {
  selectFolder.disabled = folderPath.value.trim() !== folderSelection?.folder;
});
get('folder-navigation').addEventListener('submit', (event) => {
  event.preventDefault();
  showFolder(folderPath.value.trim());
});
folderParent.addEventListener('click', () => showFolder(folderSelection?.parent));
selectFolder.addEventListener('click', () => {
  if (!folderSelection) return;
  chooseFolder?.(folderSelection.folder);
  folderDialog.close();
});

const setupRoot = get('setup-root');
const setupError = get('setup-error');
const browseSetup = get('browse-setup-root');
const completeSetup = get('complete-setup');

browseSetup.addEventListener('click', () => browseFolder(setupRoot));
setupDialog.addEventListener('cancel', (event) => event.preventDefault());
get('setup-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (completeSetup.disabled || browseSetup.disabled) return;
  setupError.textContent = '';
  completeSetup.disabled = browseSetup.disabled = setupRoot.disabled = true;
  try {
    data = await api('/api/settings', { root: setupRoot.value.trim() });
    setupDialog.close();
    view = 'all';
    render();
    refresh(false);
  } catch (error) {
    setupError.textContent = error.message;
  } finally {
    completeSetup.disabled = browseSetup.disabled = setupRoot.disabled = false;
  }
});

newProject.prepend(icon('plus'));
function renderCreateDestination(value) {
  const name = folderName(value);
  const existing = data.projects.find((project) => project.id === name);
  get('create-folder-name').textContent = existing?.name ?? name;
  get('reuse-project-notice').hidden = !existing;
  get('create-project').textContent = t(existing ? 'Usa cartella e apri in Codex' : 'Crea e apri in Codex');
}

newProject.addEventListener('click', () => {
  get('project-name').value = '';
  get('create-project-root').textContent = data.root.endsWith('\\') ? data.root : data.root + '\\';
  renderCreateDestination('');
  get('create-project-error').textContent = '';
  createDialog.showModal();
});

get('project-name').addEventListener('input', (event) => {
  renderCreateDestination(event.target.value);
});

const createControl = get('create-project');
const cancelProject = get('cancel-project');
cancelProject.addEventListener('click', () => createDialog.close());
createDialog.addEventListener('cancel', (event) => {
  if (createControl.disabled) event.preventDefault();
});
get('create-project-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (createControl.disabled) return;
  const field = get('project-name');
  const errorLabel = get('create-project-error');
  const controls = [field, createControl, cancelProject];
  const request = { name: field.value, root: data.root };
  errorLabel.textContent = '';
  controls.forEach((control) => { control.disabled = true; });
  try {
    const result = await api('/api/create-project', request);
    data = result.catalog;
    createDialog.close();
    view = 'all';
    selected = result.id;
    query.value = '';
    statusFilter.value = '';
    document.body.classList.add('detail-open');
    render();
    lastRow = list.querySelector('[aria-pressed=true]');
    if (mobile.matches) detail.focus();
    else lastRow?.focus();
    let message = result.chatLaunched
      ? t(result.reusedFolder ? 'Cartella esistente usata. Apertura in Codex.' : 'Progetto creato. Apertura in Codex.')
      : t(result.reusedFolder ? 'Cartella esistente usata. Aprila in Codex da «Nuova chat».' : 'Cartella creata. Usa «Nuova chat» per aprirla in Codex.');
    if (result.appearanceSync?.failed) message += ' ' + t('Icona da sincronizzare con Aggiorna.');
    toast(message, !result.chatLaunched || !!result.appearanceSync?.failed);
  } catch (error) {
    errorLabel.textContent = error.message;
  } finally {
    controls.forEach((control) => { control.disabled = false; });
    if (createDialog.open) field.focus();
  }
});

const manageControl = get('manage-project-submit');
const manageField = get('manage-project-name');
const cancelManage = get('cancel-manage-project');

function renderManageInput() {
  const deleting = managedProject.action === 'delete';
  get('rename-folder-name').textContent = deleting ? '' : folderName(manageField.value);
  manageControl.disabled = deleting ? manageField.value !== managedProject.project.name : !folderName(manageField.value);
}

function openManageProject(action, project) {
  managedProject = { action, project, root: data.root };
  const deleting = action === 'delete';
  get('manage-project-title').textContent = deleting ? t('Elimina progetto dal disco') : t('Rinomina progetto');
  get('manage-project-message').textContent = deleting
    ? t('La cartella e tutti i suoi file saranno eliminati definitivamente, senza passare dal Cestino.')
    : t('Il nuovo nome verrà usato per la cartella, nell’hub e nel catalogo locale di Codex.');
  get('manage-project-path').textContent = project.path;
  get('manage-project-label').textContent = deleting ? t('Digita {name} per confermare', { name: project.name }) : t('Nuovo nome');
  get('rename-folder-preview').hidden = deleting;
  get('manage-project-error').textContent = '';
  manageField.value = deleting ? '' : project.name;
  manageControl.textContent = deleting ? t('Elimina definitivamente') : t('Rinomina');
  manageControl.className = `button ${deleting ? 'danger' : 'primary'}`;
  renderManageInput();
  manageDialog.showModal();
  if (!deleting) manageField.select();
}

manageField.addEventListener('input', renderManageInput);
cancelManage.addEventListener('click', () => manageDialog.close());
manageDialog.addEventListener('cancel', (event) => {
  if (cancelManage.disabled) event.preventDefault();
});
get('manage-project-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (manageControl.disabled || updating) return;
  const { action, project, root } = managedProject;
  const deleting = action === 'delete';
  const value = manageField.value;
  const errorLabel = get('manage-project-error');
  errorLabel.textContent = '';
  updating = true;
  for (const control of [manageField, manageControl, cancelManage]) control.disabled = true;
  try {
    const result = await api(`/api/${action}-project`, { id: project.id, root,
      [deleting ? 'confirmation' : 'name']: value });
    data = result.catalog;
    manageDialog.close();
    closeDetail();
    if (deleting) selected = null;
    else if (selected === project.id) selected = result.id;
    render();
    if (!deleting && !projectRow(result.id)) {
      query.value = result.catalog.projects.find((entry) => entry.id === result.id)?.name ?? '';
      render();
    }
    lastRow = list.querySelector('[aria-pressed=true]');
    if (deleting) (lastRow ?? statusFilter).focus();
    else (projectRow(result.id)?.querySelector('.row-rename') ?? query).focus();
    if (!deleting) toast(t('Cartella rinominata e catalogo locale di Codex aggiornato.'));
    else if (!result.catalogSaved || !result.codexUpdated) {
      toast(t('Cartella eliminata. Aggiornamento del catalogo o della sidebar incompleto.'), true);
    } else toast(t('Progetto eliminato dal disco.'));
  } catch (error) {
    errorLabel.textContent = error.message;
  } finally {
    updating = false;
    manageField.disabled = false;
    cancelManage.disabled = false;
    renderManageInput();
    if (manageDialog.open) manageField.focus();
  }
});


let settingsWrites = Promise.resolve();
let pendingSettings = 0;

function renderSettingsStatus() {
  get('settings-status').textContent = t(pendingSettings ? 'Salvataggio…' : 'Salvataggio automatico');
}

function invalidatePreview() {
  rootPreview = undefined;
  get('root-preview').hidden = true;
  get('settings-error').textContent = '';
}

function saveSettings(change, restore) {
  pendingSettings++;
  get('settings-error').textContent = '';
  renderSettingsStatus();
  const operation = settingsWrites.then(async () => {
    const next = await api('/api/settings', change);
    if (data.root !== next.root) {
      selected = null;
      detailKey = '';
      closeDetail();
    }
    settingsRevision++;
    data = next;
    render();
    if (next.appearanceSync?.failed) toast(t('Impostazioni salvate. Premi Aggiorna per sincronizzare le icone in Codex.'), true);
  }).catch((error) => {
    restore?.();
    get('settings-error').textContent = error.message;
    if (!dialog.open) toast(error.message, true);
  }).finally(() => {
    pendingSettings--;
    renderSettingsStatus();
  });
  settingsWrites = operation;
  return operation;
}

const rootInput = get('root-input');
const confirmRoot = get('confirm-root');
const browseSettings = get('browse-settings-root');
browseSettings.addEventListener('click', () => browseFolder(rootInput, previewRoot));

async function previewRoot() {
  const root = rootInput.value.trim();
  invalidatePreview();
  if (root === data.root || !rootInput.reportValidity()) return;
  try {
    const preview = await api('/api/root-preview', { root });
    if (rootInput.value.trim() !== root || !dialog.open) return;
    if (!preview.changed) {
      rootInput.value = data.root;
      return;
    }
    rootPreview = root;
    get('reconnect').checked = preview.matches > 0;
    get('reconnect').disabled = preview.matches === 0;
    get('migration-summary').textContent = t('{total} progetti nella nuova cartella. {matches} con lo stesso percorso relativo.', preview);
    get('root-preview').hidden = false;
  } catch (error) {
    if (rootInput.value.trim() === root) get('settings-error').textContent = error.message;
  }
}

rootInput.addEventListener('input', invalidatePreview);
rootInput.addEventListener('change', previewRoot);
rootInput.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  previewRoot();
});
confirmRoot.addEventListener('click', async () => {
  const root = rootPreview;
  if (!root || root !== rootInput.value.trim()) return;
  confirmRoot.disabled = rootInput.disabled = browseSettings.disabled = true;
  await saveSettings({ root, reconnect: get('reconnect').checked });
  confirmRoot.disabled = rootInput.disabled = browseSettings.disabled = false;
  if (data.root === root || !get('settings-error').textContent) {
    rootInput.value = data.root;
    invalidatePreview();
  }
});

settingsForm.addEventListener('submit', (event) => event.preventDefault());
settingsForm.addEventListener('change', (event) => {
  const field = event.target;
  const key = field.id === 'recent-days' ? 'recentDays' : field.name || field.id;
  if (!['recentDays', 'language', 'theme', 'mode'].includes(key) || !field.reportValidity()) return;
  const value = key === 'recentDays' ? field.valueAsNumber : field.value;
  saveSettings({ [key]: value }, () => {
    if (field.type === 'radio' && field.checked) settingsForm.elements[key].value = data[key];
    else if (field.type !== 'radio' && field.value === String(value)) field.value = data[key];
  });
});

get('root').addEventListener('click', openSettings);
get('settings').append(icon('settings'));
get('settings-chat-link').prepend(icon('open'));
get('settings').addEventListener('click', openSettings);
get('close-settings').append(icon('close'));
get('close-settings').addEventListener('click', () => dialog.close());
get('sync').addEventListener('click', () => refresh(true));
get('search-icon').append(icon('search'));
order.addEventListener('change', render);
statusFilter.addEventListener('change', () => {
  if (statusFilter.value) view = 'all';
  closeDetail();
  render();
});
query.addEventListener('input', () => { closeDetail(); render(); });
query.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') list.querySelector('.project')?.click();
});
document.addEventListener('keydown', (event) => {
  if (folderDialog.open || setupDialog.open || dialog.open || createDialog.open || manageDialog.open) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    closeDetail();
    query.focus();
    query.select();
  }
  if (event.key === 'Escape' && document.body.classList.contains('detail-open')) closeDetail(true);
});

let windowConnection;

async function watchWindow() {
  const controller = new AbortController();
  windowConnection = controller;
  while (!controller.signal.aborted) {
    try {
      const response = await fetch('/api/window', {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      if (response.status !== 200 || !response.body) return;
      await response.body.pipeTo(new WritableStream());
    } catch {
      if (controller.signal.aborted) return;
    }
    if (!controller.signal.aborted) await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

addEventListener('pagehide', () => windowConnection?.abort());
addEventListener('pageshow', (event) => { if (event.persisted) watchWindow(); });
watchWindow();

render();
refreshUpdate();
setInterval(refreshUpdate, 5 * 60 * 1000);
try {
  data = await api('/api/catalog');
  loaded = true;
  render();
  if (data.needsSetup) {
    const detection = get('setup-codex');
    detection.classList.toggle('detected', data.codexAvailable);
    detection.textContent = t(data.codexAvailable ? 'Codex rilevato' : 'Codex non rilevato. Puoi comunque aprire la libreria.');
    setupDialog.showModal();
  } else refresh(false);
} catch (error) {
  startupError = error.message;
  render();
}
