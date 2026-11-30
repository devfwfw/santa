/* Publication automatique de cadeaux.json dans le dépôt GitHub.
   L'atelier envoie le fichier avec l'API GitHub (jeton personnel de l'organisatrice, gardé dans son navigateur).
   Le commit relance tout seul le workflow GitHub Pages, qui met le fichier en ligne avec le site. */
const API = 'https://api.github.com';

// Dépôt par défaut : injecté au build (GITHUB_REPOSITORY), sinon déduit de l'adresse « compte.github.io/depot/ »
export function defaultRepo() {
  if (window.__REPO__) return window.__REPO__;
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  const dir = location.pathname.split('/').filter(Boolean)[0];
  return m && dir ? `${m[1]}/${dir}` : 'devfwfw/santa';
}

async function gh(token, path, init = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(init.headers || {}) },
  });
  if (!res.ok) {
    const err = new Error(`GitHub ${res.status}`); err.status = res.status;
    try { err.detail = (await res.json()).message; } catch (e) {}
    throw err;
  }
  return res.json();
}

// Vérifie que le jeton ouvre bien le dépôt ; renvoie la branche par défaut
export async function checkRepo(token, repo) {
  const r = await gh(token, `/repos/${repo}`);
  return r.default_branch || 'main';
}

const utf8ToB64 = (text) => {
  const u8 = new TextEncoder().encode(text); let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
};

// Le sha actuel est lu dans la liste de la racine (la lecture directe du fichier est limitée à 1 Mo)
async function currentSha(token, repo, branch, path) {
  const list = await gh(token, `/repos/${repo}/contents/?ref=${encodeURIComponent(branch)}`);
  const f = Array.isArray(list) && list.find((x) => x.path === path);
  return f ? f.sha : undefined;
}

export async function publishFile({ token, repo, branch, path, text, message }) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const sha = await currentSha(token, repo, branch, path);
    try {
      const r = await gh(token, `/repos/${repo}/contents/${path}`, {
        method: 'PUT',
        body: JSON.stringify({ message, content: utf8ToB64(text), branch, ...(sha ? { sha } : {}) }),
      });
      return r.commit && r.commit.sha;
    } catch (e) {
      // 409 / 422 : le fichier a changé entre-temps, on relit le sha et on recommence une fois
      if (attempt === 0 && (e.status === 409 || e.status === 422)) continue;
      throw e;
    }
  }
}

// Attend que la copie publiée par GitHub Pages soit identique au fichier envoyé
export async function waitOnline(url, text, { every = 8000, max = 8 * 60000, stop = () => false } = {}) {
  const t0 = Date.now();
  while (Date.now() - t0 < max) {
    if (stop()) return false;
    try {
      const res = await fetch(`${url}?v=${Date.now()}`, { cache: 'no-store' });
      if (res.ok && (await res.text()) === text) return true;
    } catch (e) {}
    await new Promise((r) => setTimeout(r, every));
  }
  return false;
}

export function explain(e) {
  if (e.status === 401) return 'jeton refusé ou expiré : reconnectez GitHub.';
  if (e.status === 403) return "le jeton n'a pas le droit d'écrire (permission « Contents : Read and write » sur le dépôt).";
  if (e.status === 404) return "dépôt introuvable, ou jeton sans accès à ce dépôt.";
  if (e.status) return `erreur GitHub ${e.status}${e.detail ? ' (' + e.detail + ')' : ''}.`;
  return 'pas de connexion avec GitHub.';
}
