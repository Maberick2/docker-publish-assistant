import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { app } from './server.js';
test('health endpoint returns an actual HTTP result', async () => {
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/salud`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, 'ok');
    assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/missing`)).status, 404);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
