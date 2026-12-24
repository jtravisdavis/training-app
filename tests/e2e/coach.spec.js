import { test, expect, fold } from './fixtures.js';

const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const start = {
  type: 'message_start',
  message: {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 1 },
  },
};
const end = (stop_reason) => [
  { type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 12 } },
  { type: 'message_stop' },
];
const textReply = (text) =>
  sse([
    start,
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    ...end('end_turn'),
  ]);
const toolReply = (input) =>
  sse([
    start,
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

/** Stand in for the Anthropic API: answers each request with the next queued reply and records what was sent. */
async function fakeAnthropic(context, replies) {
  const calls = [];
  await context.route('https://api.anthropic.com/**', async (route) => {
    const req = route.request();
    calls.push({ url: req.url(), headers: await req.allHeaders(), body: req.postDataJSON() });
    const r = replies.shift();
    if (typeof r === 'number') {
      return route.fulfill({
        status: r,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({
          type: 'error',
          error: { type: 'authentication_error', message: 'invalid x-api-key' },
        }),
      });
    }
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: { 'access-control-allow-origin': '*' },
      body: r,
    });
  });
  return calls;
}

async function saveKey(page) {
  await page.goto('/#plan');
  await fold(page, '#sa-ai');
  await page.locator('#sa-key').fill('sk-ant-api03-test-key-0123456789abcdef');
  await page.locator('#sa-keysave').click();
  await expect(page.locator('#sa-keystate')).toHaveText('On');
}

test('without a key the coach explains what is needed and photo import is hidden', async ({ page }) => {
  await page.goto('/#coach');
  await expect(page.locator('#c-msg')).toContainText('needs an Anthropic API key');
  await expect(page.locator('#c-ask')).toBeDisabled();
  await page.goto('/#today');
  await expect(page.locator('#t-impwrap')).toBeHidden();
});

test('rejects something that is not an API key', async ({ page }) => {
  await page.goto('/#plan');
  await fold(page, '#sa-ai');
  await page.locator('#sa-key').fill('hello');
  await page.locator('#sa-keysave').click();
  await expect(page.locator('#sa-keymsg')).toContainText('does not look like');
  await expect(page.locator('#sa-keystate')).toHaveText('Off');
});

test('with a key the coach asks the API and shows the streamed answer', async ({ page, context }) => {
  const calls = await fakeAnthropic(context, [textReply('Add 2.5 kg to the T-bar row.')]);
  await saveKey(page);
  await page.goto('/#coach');
  await page.locator('#c-q').fill('What should I aim for next?');
  await page.locator('#c-ask').click();
  await expect(page.locator('#c-log .ca')).toHaveText('Add 2.5 kg to the T-bar row.');
  expect(calls).toHaveLength(1);
  expect(calls[0].headers['authorization']).toBe('Bearer sk-ant-api03-test-key-0123456789abcdef');
  expect(calls[0].headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01');
  expect(calls[0].body).toMatchObject({
    model: 'claude-opus-5-5',
    stream: true,
    thinking: { type: 'adaptive' },
    fallbacks: 'default',
  });
  expect(calls[0].body.tools[0].name).toBe('exercise_history');
  expect(calls[0].body.messages[0].content[0].text).toContain('What should I aim for next?');
});

test('the coach can look up one exercise in the log before answering', async ({ page, context }) => {
  const calls = await fakeAnthropic(context, [
    toolReply({ exercise: 'T-bar row' }),
    textReply('No T-bar row sessions yet.'),
  ]);
  await saveKey(page);
  await page.goto('/#coach');
  await page.locator('#c-q').fill('How is my row going?');
  await page.locator('#c-ask').click();
  await expect(page.locator('#c-log .ca')).toHaveText('No T-bar row sessions yet.');
  expect(calls).toHaveLength(2);
  const last = calls[1].body.messages.at(-1);
  expect(last.role).toBe('user');
  expect(last.content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'toolu_1' });
  expect(calls[1].body.messages.at(-2).content[0]).toMatchObject({
    type: 'tool_use',
    input: { exercise: 'T-bar row' },
  });
});

test('a rejected key is explained and the question is kept', async ({ page, context }) => {
  await fakeAnthropic(context, [401]);
  await saveKey(page);
  await page.goto('/#coach');
  await page.locator('#c-q').fill('Review this week');
  await page.locator('#c-ask').click();
  await expect(page.locator('#c-msg')).toHaveText('The API key was not accepted. Check it on the Plan tab.');
  await expect(page.locator('#c-q')).toHaveValue('Review this week');
});

test('removing the key turns the coach off again', async ({ page }) => {
  await saveKey(page);
  await page.locator('#sa-keydel').click();
  await expect(page.locator('#sa-keystate')).toHaveText('Off');
  expect(await page.evaluate(() => localStorage.getItem('tl-ai'))).toBeNull();
});
