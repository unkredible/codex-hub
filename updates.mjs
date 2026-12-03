const repository = 'unkredible/codex-hub';
const latestRelease = `https://api.github.com/repos/${repository}/releases/latest`;
const hour = 60 * 60 * 1000;

function versionParts(value) {
  const match = typeof value === 'string' && /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  return parts.every(Number.isSafeInteger) ? parts : null;
}

function installerFor(release, installed) {
  const available = versionParts(release?.tag_name);
  if (!installed || !available || release.draft || release.prerelease) return null;
  const firstDifference = available.findIndex((part, index) => part !== installed[index]);
  if (firstDifference < 0 || available[firstDifference] < installed[firstDifference]) return null;

  const version = available.join('.');
  const name = `CodexHub-Setup-${version}-windows-x64.exe`;
  const url = `https://github.com/${repository}/releases/download/${release.tag_name}/${name}`;
  const asset = Array.isArray(release.assets) && release.assets.find((item) =>
    item?.name === name && item.state === 'uploaded' && item.browser_download_url === url);
  return asset ? { version, url } : null;
}

export function createUpdateChecker(version, fetchRelease = fetch) {
  const installed = versionParts(version);
  let latest = null;
  let nextCheck = 0;
  let pending;
  return function checkForUpdate(force = false) {
    if (pending) return pending;
    if (!force && Date.now() < nextCheck) return Promise.resolve(latest);
    const started = Date.now();
    pending = Promise.resolve().then(async () => {
      try {
        const response = await fetchRelease(latestRelease, {
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Codex-Hub' },
          redirect: 'error',
          signal: AbortSignal.timeout(6000),
        });
        if (response.status === 404) latest = null;
        else {
          if (!response.ok) throw new Error('Release lookup failed');
          latest = installerFor(await response.json(), installed);
        }
        nextCheck = started + hour;
      } catch {
        nextCheck = Date.now() + 5 * 60 * 1000;
      }
      return latest;
    }).finally(() => { pending = undefined; });
    return pending;
  };
}
