// An in-memory stand-in for the few GitHub REST endpoints the app uses, shared by unit and browser tests.
import { createHash } from 'node:crypto';

const sha = (text) => createHash('sha1').update(text).digest('hex');
const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');

export function createFakeGithub({
  owner = 'someone',
  repo = 'training-data',
  token = 'github_pat_good',
  isPrivate = true,
} = {}) {
  const files = new Map(); // path -> text
  const log = []; // every request, for assertions
  const state = { offline: false, token, isPrivate, failNextWrite: 0 };

  const json = (status, body) => ({ status, body });

  /** @param {{method:string,url:string,headers:Record<string,string>,body?:string}} req */
  function handle(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    log.push({ method: req.method, path });
    if (state.offline) return null; // caller turns this into a network failure
    const auth = req.headers.authorization || req.headers.Authorization || '';
    if (auth !== `Bearer ${state.token}`) return json(401, { message: 'Bad credentials' });
    if (path === '/user') return json(200, { login: owner });
    const base = `/repos/${owner}/${repo}`;
    if (!path.startsWith(base)) return json(404, { message: 'Not Found' });
    const rest = path.slice(base.length);
    if (rest === '') return json(200, { private: state.isPrivate, default_branch: 'main' });
    if (rest.startsWith('/git/trees/')) {
      if (!files.size) return json(409, { message: 'Git Repository is empty.' });
      return json(200, { tree: [...files].map(([p, text]) => ({ path: p, type: 'blob', sha: sha(text) })) });
    }
    if (rest.startsWith('/git/blobs/')) {
      const want = rest.slice('/git/blobs/'.length);
      for (const text of files.values())
        if (sha(text) === want) return json(200, { content: b64(text), encoding: 'base64' });
      return json(404, { message: 'Not Found' });
    }
    if (rest.startsWith('/contents/') && req.method === 'PUT') {
      const file = decodeURIComponent(rest.slice('/contents/'.length));
      const body = JSON.parse(req.body || '{}');
      const current = files.has(file) ? sha(files.get(file)) : undefined;
      if (state.failNextWrite > 0) {
        state.failNextWrite--;
        return json(409, { message: 'is at a different sha' });
      }
      if (current !== body.sha) return json(current ? 409 : 422, { message: 'sha does not match' });
      const text = Buffer.from(body.content, 'base64').toString('utf8');
      files.set(file, text);
      return json(current ? 200 : 201, { content: { path: file, sha: sha(text) } });
    }
    return json(404, { message: 'Not Found' });
  }

  return {
    files,
    log,
    state,
    handle,
    /** Parsed JSON of a file in the fake repository. */
    read: (file) => JSON.parse(files.get(file)),
    /** A fetch() replacement for unit tests. */
    fetch: async (url, init = {}) => {
      const r = handle({ method: init.method || 'GET', url, headers: init.headers || {}, body: init.body });
      if (!r) throw new TypeError('Failed to fetch');
      return new Response(r.status === 204 ? null : JSON.stringify(r.body), { status: r.status });
    },
    writes: () => log.filter((l) => l.method === 'PUT').map((l) => l.path.split('/contents/')[1]),
  };
}
