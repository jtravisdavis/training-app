// The coach, photo import and weekly reviews outside Claude.
//
// Hosted inside Claude these come for free. Standalone they need the owner's own Anthropic API key, which
// is optional: without one the app hides those three features and everything else works. The key is kept
// on this device only and requests go straight from the browser to the Anthropic API.
//
// `createSample()` returns a function with the same contract the hosted version gives the app:
//   sample(input, { onText, signal, tools, images }) -> { text, truncated }
//   sample.limits() -> { images }
// and it rejects with { code } where code is one of: bad_key, rate_limited, offline, billing, refused,
// aborted, error.

const KEY = 'tl-ai';
const MODEL = 'claude-opus-5-5';
const MAX_TOKENS = 16000;
const MAX_TURNS = 6;
const MAX_IMAGES = 4;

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

async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** The app's messages (plain strings) as API messages, with any images attached to the first one. */
export async function toApiMessages(input, images = []) {
  const list = typeof input === 'string' ? [{ role: 'user', content: input }] : input;
  const out = list.map((m) => ({ role: m.role, content: [{ type: 'text', text: String(m.content) }] }));
  const blocks = [];
  for (const img of images.slice(0, MAX_IMAGES)) {
    blocks.push({
      type: 'image',
      source: { type: 'base64', media_type: img.type || 'image/jpeg', data: await blobToBase64(img) },
    });
  }
  if (blocks.length) out[0].content = [...blocks, ...out[0].content];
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
  if (s === 401) return 'bad_key';
  if (s === 429) return 'rate_limited';
  if (s === 402 || s === 403) return 'billing';
  if (s === 529 || s === 503) return 'busy';
  if (s === undefined && /Connection|fetch|network/i.test(name + ' ' + (e?.message || ''))) return 'offline';
  return 'error';
}

/**
 * @param {object} [o]
 * @param {() => string} [o.getKey]
 * @param {(key: string) => Promise<any>} [o.makeClient] replaced in tests
 */
export function createSample({ getKey = coachKey, makeClient } = {}) {
  if (!getKey()) return null;

  makeClient ||= async (apiKey) => {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    // The key belongs to the person using the app and never leaves their device except to call the API,
    // which is the case this switch exists for.
    return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
  };

  async function sample(input, { onText, signal, tools = [], images = [] } = {}) {
    try {
      const client = await makeClient(getKey());
      const messages = await toApiMessages(input, images);
      const apiTools = tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema,
        eager_input_streaming: true,
      }));
      let done = '';
      for (let turn = 0; turn < MAX_TURNS; turn++) {
        const stream = client.beta.messages.stream(
          {
            model: MODEL,
            max_tokens: MAX_TOKENS,
            thinking: { type: 'adaptive' },
            output_config: { effort: 'medium' },
            // If the model declines a question, let the API retry it once on its default fallback model.
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            messages,
            ...(apiTools.length ? { tools: apiTools } : {}),
          },
          { signal },
        );
        stream.on('text', (_delta, snapshot) => onText?.({ text: done + snapshot }));
        const msg = await stream.finalMessage();
        const text = msg.content
          .filter((b) => b.type === 'text')
          .map((b) => b.text)
          .join('');
        done += text;
        if (msg.stop_reason === 'refusal') throw { code: 'refused' };
        if (msg.stop_reason === 'max_tokens') return { text: done, truncated: true };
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
    } catch (e) {
      if (e && typeof e === 'object' && 'code' in e && !('status' in e)) throw e;
      throw { code: toCode(e), message: e?.message || '' };
    }
  }

  sample.limits = async () => ({ images: MAX_IMAGES });
  return sample;
}
