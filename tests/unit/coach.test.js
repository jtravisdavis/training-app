import { describe, it, expect } from 'vitest';
import {
  createSample,
  checkInput,
  toCode,
  toApiMessages,
  aiUse,
  costOf,
  TASKS,
  SAFE,
} from '../../src/platform/coach.js';
import { syncLine } from '../../src/standalone.js';

/** A stand-in for the SDK client: replies with the queued messages, one per request. */
function fakeClient(replies) {
  const requests = [];
  return {
    requests,
    beta: {
      messages: {
        stream(body) {
          requests.push(structuredClone(body));
          const msg = replies.shift();
          const handlers = [];
          return {
            on: (ev, cb) => ev === 'text' && handlers.push(cb),
            async finalMessage() {
              if (msg instanceof Error) throw msg;
              const text = msg.content
                .filter((b) => b.type === 'text')
                .map((b) => b.text)
                .join('');
              if (text) handlers.forEach((cb) => cb(text, text));
              return msg;
            },
          };
        },
      },
    },
  };
}
/** Storage that forgets, so that no test sees another one's running cost. */
function memory() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
}
const sampleWith = (client, storage = memory()) =>
  createSample({ getKey: () => 'sk-ant-test', makeClient: async () => client, storage });
const says = (text, more = {}) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }], ...more });
const apiError = (status, message = 'x') => Object.assign(new Error(message), { status, name: 'APIError' });

describe('coach adapter', () => {
  it('is off without a key', () => expect(createSample({ getKey: () => '' })).toBeNull());

  it('asks the current model and returns the answer', async () => {
    const client = fakeClient([
      {
        stop_reason: 'end_turn',
        content: [
          { type: 'thinking', thinking: '' },
          { type: 'text', text: 'Add 2.5 kg.' },
        ],
      },
    ]);
    const seen = [];
    const r = await sampleWith(client)([{ role: 'user', content: 'What next?' }], {
      onText: (t) => seen.push(t.text),
    });
    expect(r).toEqual({ text: 'Add 2.5 kg.', truncated: false });
    expect(seen).toEqual(['Add 2.5 kg.']);
    expect(client.requests[0]).toMatchObject({ model: 'claude-opus-5-6', thinking: { type: 'adaptive' } });
    expect(client.requests[0].tools).toBeUndefined();
  });

  it('runs a tool the model asks for and sends the result back with the whole turn', async () => {
    const first = {
      stop_reason: 'tool_use',
      content: [
        { type: 'thinking', thinking: '', signature: 'sig' },
        { type: 'tool_use', id: 'tu_1', name: 'exercise_history', input: { exercise: 'Back squat' } },
      ],
    };
    const client = fakeClient([
      first,
      { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Squat is up.' }] },
    ]);
    const tools = [
      {
        name: 'exercise_history',
        description: 'd',
        inputSchema: { type: 'object', properties: { exercise: { type: 'string' } }, required: ['exercise'] },
        execute: ({ exercise }) => ({ exercise, sessions: ['2026-12-01: 100 × 5'] }),
      },
    ];
    const r = await sampleWith(client)('How is my squat?', { tools });
    expect(r.text).toBe('Squat is up.');
    const second = client.requests[1].messages;
    expect(second[1]).toEqual({ role: 'assistant', content: first.content });
    expect(second[2].content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'tu_1' });
    expect(second[2].content[0].content).toContain('100 × 5');
    expect(client.requests[0].tools[0]).toMatchObject({
      name: 'exercise_history',
      input_schema: tools[0].inputSchema,
    });
  });

  it('reports a bad tool input or a failing tool to the model instead of crashing', async () => {
    const call = (input) => ({
      stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: 'x', name: 't', input }],
    });
    const client = fakeClient([
      call({}),
      call({ exercise: 'nope' }),
      { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] },
    ]);
    const tools = [
      {
        name: 't',
        description: 'd',
        inputSchema: { type: 'object', properties: { exercise: { type: 'string' } }, required: ['exercise'] },
        execute: () => {
          throw new Error('No exercise with that name');
        },
      },
    ];
    await sampleWith(client)('q', { tools });
    expect(client.requests[1].messages.at(-1).content[0]).toMatchObject({
      is_error: true,
      content: 'INVALID_JSON: missing "exercise"',
    });
    expect(client.requests[2].messages.at(-1).content[0]).toMatchObject({
      is_error: true,
      content: 'No exercise with that name',
    });
  });

  it('flags a cut-off answer and a declined one', async () => {
    const cut = fakeClient([{ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'Part' }] }]);
    expect(await sampleWith(cut)('q')).toEqual({ text: 'Part', truncated: true });
    const no = fakeClient([{ stop_reason: 'refusal', content: [] }]);
    await expect(sampleWith(no)('q')).rejects.toEqual({ code: 'refused' });
  });

  it('turns API failures into the codes the app has messages for', async () => {
    const err = (status, name = 'APIError') => Object.assign(new Error('x'), { status, name });
    expect(toCode(err(401))).toBe('bad_key');
    expect(toCode(err(429))).toBe('rate_limited');
    expect(toCode(err(403))).toBe('billing');
    expect(toCode(err(529))).toBe('busy');
    expect(toCode(err(500))).toBe('error');
    expect(
      toCode(
        Object.assign(new Error('Connection error.'), { status: undefined, name: 'APIConnectionError' }),
      ),
    ).toBe('offline');
    expect(toCode(Object.assign(new Error('aborted'), { name: 'AbortError' }))).toBe('aborted');
    const client = fakeClient([err(401)]);
    await expect(sampleWith(client)('q')).rejects.toMatchObject({ code: 'bad_key' });
  });

  it('attaches photos to the first message as base64 images', async () => {
    const img = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
    const m = await toApiMessages('Read this', [img]);
    expect(m[0].content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: 'AQID' },
    });
    expect(m[0].content[1]).toEqual({ type: 'text', text: 'Read this' });
  });

  it('checks tool input against its schema', () => {
    const schema = { type: 'object', properties: { exercise: { type: 'string' } }, required: ['exercise'] };
    expect(checkInput(schema, { exercise: 'RDL' })).toBe('');
    expect(checkInput(schema, { exercise: 5 })).toMatch(/must be string/);
    expect(checkInput(schema, null)).toMatch(/object/);
  });
});

describe('which model answers', () => {
  it('uses the strongest model for the review and says how hard to think', async () => {
    const client = fakeClient([says('r'), says('p'), says('e'), says('q')]);
    const sample = sampleWith(client);
    for (const task of ['review', 'photos', 'explain', 'something new']) await sample('q', { task });
    expect(client.requests.map((r) => [r.model, r.output_config.effort])).toEqual([
      ['claude-fable-5-2', 'high'],
      ['claude-opus-5-6', 'medium'],
      ['claude-opus-5-6', 'low'],
      ['claude-opus-5-6', 'medium'],
    ]);
    expect(client.requests[0].max_tokens).toBe(TASKS.review.max);
  });

  it('asks the older model when the account cannot use the newer one', async () => {
    for (const status of [400, 403, 404]) {
      const client = fakeClient([apiError(status, 'data retention'), says('From the older one.')]);
      const store = memory();
      const r = await sampleWith(client, store)('q', { task: 'review' });
      expect(r).toEqual({ text: 'From the older one.', truncated: false });
      expect(client.requests.map((x) => x.model)).toEqual(['claude-fable-5-2', SAFE.model]);
      expect(client.requests[1].output_config.effort).toBe('medium');
      expect(client.requests[1].messages).toEqual(client.requests[0].messages);
      expect(aiUse(store)).toMatchObject({ calls: 1, safe: 1 });
    }
  });

  it('starts the question again when the newer model is overloaded halfway', async () => {
    const client = fakeClient([
      {
        stop_reason: 'tool_use',
        content: [
          { type: 'text', text: 'Looking.' },
          { type: 'tool_use', id: 'x', name: 't', input: {} },
        ],
      },
      apiError(529),
      says('Done.'),
    ]);
    const seen = [];
    const tools = [{ name: 't', description: 'd', inputSchema: { type: 'object' }, execute: () => 1 }];
    const r = await sampleWith(client)('q', { tools, onText: (t) => seen.push(t.text) });
    expect(r.text).toBe('Done.');
    expect(client.requests[2].messages).toEqual(client.requests[0].messages);
    // What the first model had written so far is taken off the screen.
    expect(seen).toEqual(['Looking.', '', 'Done.']);
  });

  it('does not ask twice for a wrong key, an empty balance, no connection or a stop', async () => {
    const cases = [
      [apiError(401), 'bad_key'],
      [apiError(400, 'Your credit balance is too low'), 'billing'],
      [apiError(429), 'rate_limited'],
      [Object.assign(new Error('Connection error.'), { name: 'APIConnectionError' }), 'offline'],
      [Object.assign(new Error('aborted'), { name: 'AbortError' }), 'aborted'],
    ];
    for (const [e, code] of cases) {
      const client = fakeClient([e, says('no')]);
      const store = memory();
      await expect(sampleWith(client, store)('q')).rejects.toMatchObject({ code });
      expect(client.requests).toHaveLength(1);
      expect(aiUse(store).calls).toBe(0);
    }
  });

  it('says what went wrong when both models fail', async () => {
    const client = fakeClient([apiError(403), apiError(403)]);
    await expect(sampleWith(client)('q')).rejects.toMatchObject({ code: 'billing' });
  });
});

describe('running cost', () => {
  const usage = {
    input_tokens: 1000,
    output_tokens: 2000,
    cache_read_input_tokens: 10000,
    cache_creation_input_tokens: 4000,
  };
  it('prices each kind of token, and an unknown model as the one that was asked', () => {
    expect(costOf('claude-fable-5-2', usage)).toBeCloseTo(0.008 + 0.08 + 0.002 + 0.04, 6);
    expect(costOf('claude-opus-5-6', usage)).toBeCloseTo(0.004 + 0.04 + 0.002 + 0.02, 6);
    expect(costOf('something-new', usage, 'claude-fable-5-2')).toBe(costOf('claude-fable-5-2', usage));
    expect(costOf('claude-opus-5-6', undefined)).toBe(0);
  });

  it('adds up every reply of an answer, by job, and starts again each month', async () => {
    const store = memory();
    const client = fakeClient([
      {
        stop_reason: 'tool_use',
        model: 'claude-fable-5-2',
        usage,
        content: [{ type: 'tool_use', id: 'x', name: 't', input: {} }],
      },
      says('r', { model: 'claude-fable-5-2', usage }),
      says('a', { model: 'claude-opus-5-6', usage }),
    ]);
    const sample = sampleWith(client, store);
    const tools = [{ name: 't', description: 'd', inputSchema: { type: 'object' }, execute: () => 1 }];
    await sample('q', { task: 'review', tools });
    await sample('q');
    const u = aiUse(store);
    expect(u.calls).toBe(2);
    expect(u.by.review).toBeCloseTo(2 * costOf('claude-fable-5-2', usage), 6);
    expect(u.by.ask).toBeCloseTo(costOf('claude-opus-5-6', usage), 6);
    expect(u.cost).toBeCloseTo(u.by.review + u.by.ask, 6);
    const now = new Date();
    expect(aiUse(store, new Date(now.getFullYear(), now.getMonth() + 1, 15))).toMatchObject({
      calls: 0,
      cost: 0,
    });
  });

  it('keeps working when storage is blocked or holds something else', async () => {
    const broken = {
      getItem: () => '{oops',
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(aiUse(broken).calls).toBe(0);
    expect((await sampleWith(fakeClient([says('ok')]), broken)('q')).text).toBe('ok');
  });
});

describe('backup status wording', () => {
  it('nags only once there is something to lose', () => {
    expect(syncLine({ state: 'off' }, { sessions: 0 }).tag).toBe('');
    expect(syncLine({ state: 'off' }, { sessions: 3 }).tag).toBe('Not backed up');
  });
  it('shows what is waiting, and failures in red', () => {
    expect(syncLine({ state: 'idle', pending: 2, repo: 'a/b' }).today).toContain('2 changes waiting');
    expect(syncLine({ state: 'offline', pending: 1, repo: 'a/b' }).line).toContain('1 change waiting');
    expect(syncLine({ state: 'auth', pending: 1, message: 'Token expired' })).toMatchObject({
      cls: 'red',
      line: 'Token expired',
    });
  });
  it('is quiet when everything is backed up', () => {
    const v = syncLine({ state: 'idle', pending: 0, last: Date.now(), repo: 'a/b' });
    expect(v.tag).toBe('');
    expect(v.line).toMatch(/^Backed up at .* · a\/b$/);
  });
});

describe('photos and searches', () => {
  const photo = () => new Blob(['x'], { type: 'image/jpeg' });
  const kinds = (m) => m.content.map((c) => c.type);

  it('sends a photo with the message it was added to', async () => {
    const m = await toApiMessages([
      { role: 'user', content: 'First' },
      { role: 'assistant', content: 'Yes.' },
      { role: 'user', content: 'And this?', images: [photo(), photo()] },
    ]);
    expect(m.map(kinds)).toEqual([['text'], ['text'], ['image', 'image', 'text']]);
  });

  it('goes on after a search that stopped half-way, and counts what the search cost', async () => {
    const half = [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'x' } }],
      client = fakeClient([
        { stop_reason: 'pause_turn', content: half, container: { id: 'box' } },
        says('{"machine":"A"}'),
      ]);
    const r = await sampleWith(client)('Q', { task: 'read', web: true });
    expect(r.text).toBe('{"machine":"A"}');
    expect(client.requests[0].tools).toMatchObject([{ name: 'web_search', max_uses: 2 }]);
    expect(client.requests[1].messages.at(-1)).toEqual({ role: 'assistant', content: half });
    expect(client.requests[1].container).toBe('box');
    const u = { input_tokens: 0, output_tokens: 0 };
    expect(costOf(TASKS.read.model, { ...u, server_tool_use: { web_search_requests: 2 } })).toBeCloseTo(0.02);
  });

  it('asks again without searching when the account does not allow it', async () => {
    const client = fakeClient([apiError(400), says('Fine.')]);
    expect((await sampleWith(client)('Q', { task: 'read', web: true })).text).toBe('Fine.');
    expect(client.requests.map((r) => [r.model, !!r.tools])).toEqual([
      [TASKS.read.model, true],
      [TASKS.read.model, false],
    ]);
  });

  it('still falls back to the older model after that', async () => {
    const client = fakeClient([apiError(400), apiError(400), says('Fine.')]);
    expect((await sampleWith(client)('Q', { task: 'read', web: true })).text).toBe('Fine.');
    expect(client.requests.at(-1).model).toBe(SAFE.model);
    expect(client.requests.at(-1).tools).toBeUndefined();
  });
});
