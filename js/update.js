// Vérification et installation des mises à jour de la PWA, sans dépendance DOM.
(function (global) {
  'use strict';

  const VERSION_URL = './version.json';

  function parseVersion(value) {
    const match = String(value == null ? '' : value).trim().match(/^v?(\d+)\.(\d+)\.(\d+)$/);
    return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
  }

  function compareVersions(a, b) {
    const left = parseVersion(a), right = parseVersion(b);
    if (!left || !right) return null;
    for (let i = 0; i < 3; i++) {
      if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
    }
    return 0;
  }

  async function fetchLatestVersion(fetchImpl, url) {
    if (typeof fetchImpl !== 'function') throw new Error('Fetch indisponible');
    const response = await fetchImpl(url || VERSION_URL, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!response || !response.ok) {
      throw new Error('HTTP ' + (response ? response.status : 'sans réponse'));
    }
    const data = await response.json();
    const version = typeof data === 'string' ? data : data && data.version;
    if (!parseVersion(version)) throw new Error('Version distante invalide');
    return String(version);
  }

  // Le caller a déjà confirmé qu'une version plus récente existe. On attend le
  // worker trouvé par registration.update(), puis on recharge une seule fois.
  // Sans worker en cours, le worker a pu être activé avant l'appel : le
  // rechargement reste donc nécessaire et suffisant.
  function installUpdate(registration, reload, options) {
    const opts = options || {};
    const timeoutMs = opts.timeoutMs == null ? 20000 : opts.timeoutMs;
    const noWorkerDelayMs = opts.noWorkerDelayMs == null ? 250 : opts.noWorkerDelayMs;
    if (!registration) {
      reload();
      return Promise.resolve({ reloaded: true, activated: false });
    }

    return new Promise((resolve, reject) => {
      let worker = null, settled = false, timer = null, onUpdateFound = null;

      const cleanup = () => {
        if (timer !== null) clearTimeout(timer);
        if (worker && worker.removeEventListener) {
          worker.removeEventListener('statechange', onState);
        }
        if (onUpdateFound && registration.removeEventListener) {
          registration.removeEventListener('updatefound', onUpdateFound);
        }
      };
      const finish = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) { reject(error); return; }
        try {
          reload();
          resolve({ reloaded: true, activated: !!worker });
        } catch (e) { reject(e); }
      };
      const onState = () => {
        if (!worker || settled) return;
        if (worker.state === 'activated') { finish(); return; }
        if (worker.state === 'redundant') {
          finish(new Error('Le worker de mise à jour est devenu redondant'));
          return;
        }
        if (worker.state === 'installed' && registration.waiting === worker &&
            typeof worker.postMessage === 'function') {
          worker.postMessage({ type: 'SKIP_WAITING' });
        }
      };
      const watch = (next) => {
        if (!next || next === worker || settled) return;
        if (worker && worker.removeEventListener) {
          worker.removeEventListener('statechange', onState);
        }
        worker = next;
        if (worker.addEventListener) worker.addEventListener('statechange', onState);
        onState();
      };

      onUpdateFound = () => watch(registration.installing);
      if (registration.addEventListener) {
        registration.addEventListener('updatefound', onUpdateFound);
      }
      watch(registration.installing || registration.waiting);
      if (settled) return;

      timer = setTimeout(() => finish(new Error('Délai de mise à jour dépassé')), timeoutMs);
      Promise.resolve()
        .then(() => registration.update())
        .then(() => {
          if (worker || settled) return;
          // updatefound peut être délivré juste après la promesse update().
          setTimeout(() => { if (!worker) finish(); }, noWorkerDelayMs);
        })
        .catch((e) => finish(e instanceof Error ? e : new Error(String(e))));
    });
  }

  const api = {
    VERSION_URL, parseVersion, compareVersions, fetchLatestVersion, installUpdate,
  };
  global.SandyUpdate = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
