// The coach, photo import and weekly reviews outside Claude.
//
// Hosted inside Claude these come for free. Standalone they need the owner's own Anthropic API key, which
// is optional: without one the app hides those three features and everything else works. The key is kept
// on this device only and requests go straight from the browser to the Anthropic API.
//
// `createSample()` returns a function with the same contract the hosted version gives the app:
//   sample(input, { onText, signal, tools, images, task, web }) -> { text, truncated }
//   sample.limits() -> { images }
// and it rejects with { code } where code is one of: bad_key, rate_limited, offline, billing, busy,
// refused, aborted, error. `task` is only read here: the hosted version picks its own model. So is `web`,
// which lets Claude look something up online, and `images` on a message, for photos later in a conversation.

const KEY = 'tl-ai';
const USE = 'tl-aiuse';
const MAX_TURNS = 6;
const MAX_IMAGES = 4;
/** Searches one question may use, and what each costs in US dollars. Checked 26 Dec 2026. */
const MAX_SEARCHES = 2;
const SEARCH_PRICE = 0.01;

/** Which model does which job, how hard it thinks, and the longest answer (its thinking counts too). */
export const TASKS = {
  review: { model: 'claude-fable-5-2', effort: 'high', max: 32000 },
  ask: { model: 'claude-opus-5-6', effort: 'medium', max: 16000 },
  photos: { model: 'claude-opus-5-6', effort: 'medium', max: 16000 },
  explain: { model: 'claude-opus-5-6', effort: 'low', max: 8000 },
  // A photo or a sentence he added somewhere, turned into a note or into numbers in the boxes.
  read: { model: 'claude-opus-5-6', effort: 'medium', max: 16000 },
};
/**
 * The model every job used before. The newer ones need an account that keeps requests for 30 days, and any
 * model can be overloaded: the question then goes to this one instead of failing.
 */
export const SAFE = { model: 'claude-opus-5-5', effort: 'medium' };
/** US dollars per million tokens: input, output, cache read, cache write. Checked 24 Dec 2026. */
const PRICE = {
  'claude-fable-5-2': [8, 40, 0.2, 10],
  'claude-opus-5-6': [4, 20, 0.2, 5],
  'claude-opus-5-5': [4, 20, 0.2, 5],
  'claude-opus-5': [5, 25, 0.5, 6.25],
  'claude-opus-4-8': [5, 25, 0.5, 6.25],
};

export function coachKey(storage = globalThis.localStorage) {
  try {
    return storage?.getItem(KEY) || '';
  } catch {
    return '';
  }
}

export function setCoachKey(key, storage = globalThis.localStorage) {
  key = String(key || '').trim();
  if (key) storage?.setItem(KEY, key);
  else storage?.removeItem(KEY);
}

/** About what one answer cost, in US dollars. An unknown model is priced as the one that was asked. */
export function costOf(model, usage, asked = SAFE.model) {
  const p = PRICE[model] || PRICE[asked] || PRICE[SAFE.model],
    n = (k) => Number(usage?.[k]) || 0;
  return (
    (n('input_tokens') * p[0] +
      n('output_tokens') * p[1] +
      n('cache_read_input_tokens') * p[2] +
      n('cache_creation_input_tokens') * p[3]) /
      1e6 +
    (Number(usage?.server_tool_use?.web_search_requests) || 0) * SEARCH_PRICE
  );
}

const monthOf = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
const noUse = (month) => ({ month, calls: 0, cost: 0, safe: 0, by: {} });
/**
 * What Claude has cost on this device this month: { month, calls, cost, safe, by: { task: cost } }.
 * `safe` counts the answers that came from the older model.
 */
export function aiUse(storage = globalThis.localStorage, now = new Date()) {
  const month = monthOf(now);
  try {
    const u = JSON.parse(storage?.getItem(USE) || 'null');
    if (u?.month === month) return { ...noUse(month), ...u };
  } catch {}
  return noUse(month);
}
function addUse(storage, change) {
  const u = aiUse(storage);
  change(u);
  try {
    storage?.setItem(USE, JSON.stringify(u));
  } catch {}
}

async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function imageBlocks(images) {
  const blocks = [];
  for (const img of images.slice(0, MAX_IMAGES)) {
    blocks.push({
      type: 'image',
      source: { type: 'base64', media_type: img.type || 'image/jpeg', data: await blobToBase64(img) },
    });
  }
  return blocks;
}

/**
 * The app's messages (plain strings) as API messages. Photos stand before the words they came with: `images`
 * with the first message, and a message's own `images` with that message.
 */
export async function toApiMessages(input, images = []) {
  const list = typeof input === 'string' ? [{ role: 'user', content: input }] : input;
  const out = [];
  for (const [i, m] of list.entries()) {
    const pics = [...(i === 0 ? images : []), ...(m.images || [])];
    out.push({
      role: m.role,
      content: [...(await imageBlocks(pics)), { type: 'text', text: String(m.content) }],
    });
  }
  return out;
}

/** Check a tool input against the small JSON-schema subset the app's tools use. Returns an error or ''. */
export function checkInput(schema, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'input must be an object';
  for (const k of schema?.required || []) if (!(k in input)) return `missing "${k}"`;
  for (const [k, v] of Object.entries(input)) {
    const want = schema?.properties?.[k]?.type;
    if (!want) continue;
    const got = Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v;
    if (got !== want && !(want === 'integer' && Number.isInteger(v))) return `"${k}" must be ${want}`;
  }
  return '';
}

/** Turn an SDK or network failure into the { code } shape the app shows messages for. */
export function toCode(e) {
  const name = e?.constructor?.name || e?.name || '';
  if (name === 'APIUserAbortError' || e?.name === 'AbortError') return 'aborted';
  const s = e?.status;
  if (/credit balance/i.test(e?.message || '')) return 'billing';
  if (e?.type === 'overloaded_error') return 'busy';
  if (s === 401) return 'bad_key';
  if (s === 429) return 'rate_limited';
  if (s === 402 || s === 403) return 'billing';
  if (s === 529 || s === 503) return 'busy';
  if (s === undefined && /Connection|fetch|network/i.test(name + ' ' + (e?.message || ''))) return 'offline';
  return 'error';
}

/** The newer model cannot be used here, or has no room right now. Not for a wrong key or an empty balance. */
function useSafe(e, turns) {
  const code = toCode(e);
  if (code === 'busy') return true;
  return turns === 0 && [400, 403, 404].includes(e?.status) && !/credit balance/i.test(e?.message || '');
}

/**
 * @param {object} [o]
 * @param {() => string} [o.getKey]
 * @param {(key: string) => Promise<any>} [o.makeClient] replaced in tests
 * @param {Storage} [o.storage] where the running cost is kept
 */
export function createSample({ getKey = coachKey, makeClient, storage = globalThis.localStorage } = {}) {
  if (!getKey()) return null;

  makeClient ||= async (apiKey) => {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    // The key belongs to the person using the app and never leaves their device except to call the API,
    // which is the case this switch exists for.
    return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
  };

  /** One whole answer from one model, tool calls included. `seen.turns` counts the replies that came back. */
  async function run(client, use, task, first, { onText, signal, tools, web }, seen) {
    const messages = [...first];
    const apiTools = tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema,
      eager_input_streaming: true,
    }));
    if (web) apiTools.push({ type: 'web_search_20260318', name: 'web_search', max_uses: MAX_SEARCHES });
    let done = '',
      container;
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const stream = client.beta.messages.stream(
        {
          model: use.model,
          max_tokens: use.max || TASKS.ask.max,
          thinking: { type: 'adaptive' },
          output_config: { effort: use.effort },
          // If the model declines a question, let the API retry it once on its default fallback model.
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          messages,
          // Looking something up sends the whole conversation again: read the part already sent from the cache.
          ...(apiTools.length ? { tools: apiTools, cache_control: { type: 'ephemeral' } } : {}),
          ...(container ? { container } : {}),
        },
        { signal },
      );
      stream.on('text', (_delta, snapshot) => onText?.({ text: done + snapshot }));
      const msg = await stream.finalMessage();
      seen.turns++;
      const cost = costOf(msg.model, msg.usage, use.model);
      addUse(storage, (u) => {
        if (seen.turns === 1) u.calls++;
        u.cost += cost;
        u.by = { ...u.by, [task]: (u.by[task] || 0) + cost };
      });
      const text = msg.content
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('');
      done += text;
      if (msg.stop_reason === 'refusal') throw { code: 'refused' };
      if (msg.stop_reason === 'max_tokens') return { text: done, truncated: true };
      if (msg.container?.id) container = msg.container.id;
      if (msg.stop_reason === 'pause_turn') {
        // A search can stop half-way. Sent back as it is, it goes on from there.
        messages.push({ role: 'assistant', content: msg.content });
        continue;
      }
      if (msg.stop_reason !== 'tool_use') return { text: done, truncated: false };

      // Keep the whole assistant turn (thinking included) and answer every tool call in one message.
      messages.push({ role: 'assistant', content: msg.content });
      const results = [];
      for (const b of msg.content) {
        if (b.type !== 'tool_use') continue;
        const tool = tools.find((t) => t.name === b.name);
        let content;
        let isError = false;
        try {
          if (!tool) throw new Error('Unknown tool');
          const bad = checkInput(tool.inputSchema, b.input);
          if (bad) throw new Error('INVALID_JSON: ' + bad);
          content = JSON.stringify(await tool.execute(b.input));
        } catch (e) {
          isError = true;
          content = String(e?.message || 'Tool failed');
        }
        results.push({
          type: 'tool_result',
          tool_use_id: b.id,
          content,
          ...(isError ? { is_error: true } : {}),
        });
      }
      messages.push({ role: 'user', content: results });
      if (done) done += '\n\n';
    }
    return { text: done.trim(), truncated: true };
  }

  async function sample(input, { onText, signal, tools = [], images = [], task = 'ask', web = false } = {}) {
    try {
      const client = await makeClient(getKey());
      const first = await toApiMessages(input, images);
      const best = TASKS[task] || TASKS.ask;
      const opts = { onText, signal, tools };
      const seen = { turns: 0 };
      try {
        return await run(client, best, task, first, { ...opts, web }, seen);
      } catch (e) {
        if (!useSafe(e, seen.turns)) throw e;
        // Searching can be switched off for an account. That is no reason to leave the better model.
        if (web && toCode(e) !== 'busy') {
          try {
            return await run(client, best, task, first, opts, seen);
          } catch (e2) {
            if (!useSafe(e2, seen.turns)) throw e2;
          }
        }
      }
      // The whole question again: the older model cannot read what the newer one was thinking.
      onText?.({ text: '' });
      const r = await run(client, { ...best, ...SAFE }, task, first, opts, seen);
      addUse(storage, (u) => u.safe++);
      return r;
    } catch (e) {
      if (e && typeof e === 'object' && 'code' in e && !('status' in e)) throw e;
      throw { code: toCode(e), message: e?.message || '' };
    }
  }

  sample.limits = async () => ({ images: MAX_IMAGES });
  return sample;
}
