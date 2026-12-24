// A stand-in for the Anthropic API in browser tests. Nothing leaves the machine and no key is needed.

const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const start = (model) => ({
  type: 'message_start',
  message: {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model,
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 10_000, output_tokens: 1 },
  },
});
const end = (stop_reason) => [
  { type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 1000 } },
  { type: 'message_stop' },
];

/** A whole answer in words. `{model}` is filled in with the one that was asked. */
export const textReply = (text) => (model) =>
  sse([
    start(model),
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    ...end('end_turn'),
  ]);

/** The coach looking up one lift before it answers. */
export const toolReply = (input) => (model) =>
  sse([
    start(model),
    {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'tool_use', id: 'toolu_1', name: 'exercise_history', input: {} },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) },
    },
    { type: 'content_block_stop', index: 0 },
    ...end('tool_use'),
  ]);

const ERROR = {
  400: ['invalid_request_error', 'this model needs 30-day data retention'],
  401: ['authentication_error', 'invalid x-api-key'],
};

/**
 * Answers each request with the next queued reply, or with an error when that is a number, and records what
 * was sent. A reply can be a promise, to hold an answer back. With nothing left in the queue it answers "Fine.".
 */
export async function fakeAnthropic(context, replies = []) {
  const calls = [];
  await context.route('https://api.anthropic.com/**', async (route) => {
    const req = route.request(),
      body = req.postDataJSON();
    calls.push({ url: req.url(), headers: await req.allHeaders(), body });
    const r = replies.length ? replies.shift() : textReply('Fine.');
    if (typeof r === 'number') {
      const [type, message] = ERROR[r] || ['api_error', 'no'];
      return route.fulfill({
        status: r,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ type: 'error', error: { type, message } }),
      });
    }
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: { 'access-control-allow-origin': '*' },
      body: await r(body.model),
    });
  });
  return calls;
}

/** Everything a request says to Claude, as one text. */
export const said = (call) =>
  call.body.messages.map((m) => m.content.map((c) => c.text || c.content || '').join('\n')).join('\n');
