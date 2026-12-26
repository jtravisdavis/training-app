// Photos that Claude reads in the background, and what waits for a connection.

const KEEP_MS = 7 * 864e5;
/**
 * A line of photos, read one after another while he goes on training. With no connection they wait on this
 * device, also when the app is closed.
 *
 * @param {object} o
 * @param {(snap:Snap)=>Promise<any>} o.read   rejects with { code }
 * @param {(snap:Snap, result:any)=>void} o.done
 * @param {(snap:Snap|null)=>void} o.changed   something to show
 * @param {()=>boolean} o.ready                there is a key and a connection
 * @param {(e:any)=>string} o.explain
 * @param {()=>number} [o.now]
 *
 * @typedef {{id:string, kind:string, about:object, images:{type:string, bytes:ArrayBuffer}[], at:number,
 *   st:'wait'|'read'|'fail', msg?:string}} Snap
 */
export function createLine({ read, done, changed, ready, explain, now = Date.now }) {
  let list = [],
    keep = null,
    busy = false,
    n = 0;
  const store = () => keep?.set(list.map((s) => ({ ...s }))).catch(() => {});
  async function run() {
    if (busy) return;
    busy = true;
    try {
      let s;
      while (ready() && (s = list.find((x) => x.st === 'wait'))) {
        s.st = 'read';
        changed(s);
        try {
          const r = await read(s);
          // Dropped while it was being read: the answer is not wanted any more.
          if (!list.includes(s)) continue;
          list = list.filter((x) => x !== s);
          store();
          done(s, r);
        } catch (e) {
          if (e?.code === 'offline') {
            s.st = 'wait';
            changed(s);
            break;
          }
          s.st = 'fail';
          s.msg = explain(e);
          store();
          changed(s);
        }
      }
    } finally {
      busy = false;
    }
  }
  return {
    run,
    /** @param {Blob[]} blobs */
    async add(kind, about, blobs) {
      const images = [];
      for (const b of blobs) images.push({ type: b.type, bytes: await b.arrayBuffer() });
      const s = { id: now() + '-' + ++n, kind, about, images, at: now(), st: 'wait' };
      list.push(s);
      store();
      changed(s);
      run();
      return s;
    },
    again(id) {
      const s = list.find((x) => x.id === id);
      if (!s) return;
      s.st = 'wait';
      changed(s);
      run();
    },
    drop(id) {
      list = list.filter((x) => x.id !== id);
      store();
      changed(null);
    },
    find: (kind, test) => list.filter((s) => s.kind === kind && test(s.about)),
    /** Take up what was waiting when the app was last closed. */
    async open(k) {
      keep = k;
      const old = (await k.get().catch(() => null)) || [];
      list = [
        ...old
          .filter((s) => now() - s.at < KEEP_MS)
          .map((s) => ({ ...s, st: s.st === 'read' ? 'wait' : s.st })),
        ...list,
      ];
      if (list.length) changed(null);
      run();
    },
  };
}
export const blobsOf = (s) => s.images.map((x) => new Blob([x.bytes], { type: x.type }));
