import { describe, it, expect } from 'vitest';
import { createSample, checkInput, toCode, toApiMessages } from '../../src/platform/coach.js';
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
const sampleWith = (client) => createSample({ getKey: () => 'sk-ant-test', makeClient: async () => client });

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
    expect(client.requests[0]).toMatchObject({ model: 'claude-opus-5-5', thinking: { type: 'adaptive' } });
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
