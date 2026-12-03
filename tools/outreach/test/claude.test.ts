import assert from 'node:assert/strict';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { makeBrief } from '../src/site/brief.ts';
import { generateWithClaude } from '../src/site/claude.ts';
import { testConfig } from './helpers.ts';

// A stand-in for the Messages API that streams a fixed reply, so the request
// shape and the streaming/refusal handling are tested without a real key.
let reply: { text: string; stopReason: string };
let seen:
  { path: string; headers: IncomingHttpHeaders; body: Record<string, unknown> } | undefined;
const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c: Buffer) => (raw += c.toString()));
  req.on('end', () => {
    seen = {
      path: req.url ?? '',
      headers: req.headers,
      body: JSON.parse(raw) as Record<string, unknown>,
    };
    const events: [string, unknown][] = [
      [
        'message_start',
        {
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
        },
      ],
      [
        'content_block_start',
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'text', text: '' },
        },
      ],
      [
        'content_block_delta',
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: reply.text },
        },
      ],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      [
        'message_delta',
        {
          type: 'message_delta',
          delta: { stop_reason: reply.stopReason, stop_sequence: null },
          usage: { output_tokens: 20 },
        },
      ],
      ['message_stop', { type: 'message_stop' }],
    ];
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(''));
  });
});

before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.ANTHROPIC_API_KEY = 'test-key';
});
after(() => new Promise<void>((r) => server.close(() => r())));

const brief = makeBrief(
  {
    id: 'x',
    name: 'Acme Dental',
    source: 'manual',
    status: 'extracted',
    history: [],
    createdAt: '',
    updatedAt: '',
    phone: '+1 555 0100',
  },
  { images: ['assets/img-1.jpg'] },
  'en',
);

test('claude: streams the page, asks for adaptive thinking and server-side fallbacks', async () => {
  reply = {
    text: 'Here you go:\n```html\n<!DOCTYPE html><html><body>Acme</body></html>\n```',
    stopReason: 'end_turn',
  };
  const html = await generateWithClaude(brief, testConfig());
  assert.equal(html, '<!DOCTYPE html><html><body>Acme</body></html>\n');
  assert.ok(seen);
  assert.match(seen.path, /^\/v1\/messages/);
  assert.match(String(seen.headers['anthropic-beta']), /server-side-fallback-2026-07-01/);
  assert.equal(seen.body.model, 'claude-opus-5-5');
  assert.equal(seen.body.fallbacks, 'default');
  assert.deepEqual(seen.body.thinking, { type: 'adaptive' });
  assert.deepEqual(seen.body.output_config, { effort: 'high' });
  assert.equal(seen.body.stream, true);
  const prompt = JSON.stringify(seen.body.messages);
  assert.ok(prompt.includes('Acme Dental') && prompt.includes('assets/img-1.jpg'));
});

test('claude: a refusal or a cut-off page is an error, so the build falls back to the template', async () => {
  reply = { text: '', stopReason: 'refusal' };
  await assert.rejects(generateWithClaude(brief, testConfig()), /declined/);
  reply = { text: '<!DOCTYPE html><html><body>half', stopReason: 'max_tokens' };
  await assert.rejects(generateWithClaude(brief, testConfig()), /cut off/);
});
