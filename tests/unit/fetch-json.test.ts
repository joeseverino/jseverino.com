import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import { fetchJson } from '../../src/lib/fetch-json.ts';
import { listen } from './helpers/listen.ts';

// /headers never answers, /body sends a header and half a body, /error answers 503.
const server = createServer((req, res) => {
  if (req.url === '/headers') return;
  if (req.url === '/body') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.write('{');
    return;
  }
  res.writeHead(req.url === '/error' ? 503 : 200);
  res.end('{"ok":true}');
});
const base = await listen(server);

after(() => {
  server.close();
  server.closeAllConnections();
});

const timedOut = (error: Error) => ['TimeoutError', 'AbortError'].includes(error.name);

test('returns the parsed body of a 200', async () => {
  assert.deepEqual(await fetchJson(base), { ok: true });
});

test('rejects an HTTP error with its status', async () => {
  await assert.rejects(fetchJson(`${base}/error`), /HTTP 503/);
});

// A deadline well under any other timeout, so a wait the 50 ms did not end fails.
const deadline = { timeout: 5_000 };

test('times out a server that never sends its headers', deadline, async () => {
  await assert.rejects(fetchJson(`${base}/headers`, {}, 50), timedOut);
});

test('times out a body that stalls after the headers', deadline, async () => {
  await assert.rejects(fetchJson(`${base}/body`, {}, 50), timedOut);
});

test("honors the caller's abort signal", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(fetchJson(base, { signal: controller.signal }), { name: 'AbortError' });
});
