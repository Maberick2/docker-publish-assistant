import { test, expect } from 'vitest';
import { mkdtemp, mkdir, copyFile, readdir, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createDemo } from '../scripts/demo-server.js';

test('local demonstration rejects unauthorised mutations and applies only in order', async () => {
  const root = await mkdtemp(join(tmpdir(), 'assistant-demo-test-'));
  await mkdir(join(root, 'scripts'));
  await mkdir(join(root, 'examples/node-http'), { recursive: true });
  await copyFile(resolve('scripts/demo-ui.html'), join(root, 'scripts/demo-ui.html'));
  for (const file of ['package.json', 'package-lock.json', 'server.js', 'server.test.js']) {
    await copyFile(resolve('examples/node-http', file), join(root, 'examples/node-http', file));
  }
  const demo = await createDemo({ root, port: 0, credentials: { load: async () => ({ apiKey: 'synthetic-dashboard-value', model: 'test-model' }) } });
  const post = (action, headers = {}, body = {}) => fetch(demo.url + '/api/' + action, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const settled = async () => {
    for (let i = 0; i < 100 && demo.state.busy; i++) await new Promise(r => setTimeout(r, 10));
    expect(demo.state.busy).toBe(false);
  };
  try {
    expect((await post('prepare')).status).toBe(403);
    expect((await post('prepare', { 'x-demo-token': demo.token, origin: 'https://other.example' })).status).toBe(403);
    expect(demo.state.stage).toBe('initial');
    expect((await post('apply', { 'x-demo-token': demo.token }, { approve: true })).status).toBe(202);
    await settled();
    expect(demo.state.error).toContain('autorización');
    expect((await post('prepare', { 'x-demo-token': demo.token })).status).toBe(202);
    await settled();
    expect(demo.state.error).toBeNull();
    expect(demo.state.stage).toBe('prepared');
    const folders = await readdir(join(root, '.demo'));
    expect(await readdir(join(root, '.demo', folders[0]))).toEqual(['package-lock.json', 'package.json', 'server.js', 'server.test.js']);
    const response = await fetch(demo.url + '/api/state');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const state = await response.json();
    expect(state.configured).toBe(true);
    expect(JSON.stringify(state)).not.toContain(demo.token);
    expect(JSON.stringify(state)).not.toContain('synthetic-dashboard-value');
    const html = await (await fetch(demo.url)).text();
    expect(html).not.toContain('__TOKEN__');
    expect(html).toContain('Gemini real');
    await mkdir(join(root, 'evidence/live'), { recursive: true });
    for (const file of ['gemini-live-c01.json', 'gemini-fixture-sha256.json']) await copyFile(resolve('evidence/live', file), join(root, 'evidence/live', file));
    const manifest = JSON.parse(await readFile(resolve('evidence/live/gemini-fixture-sha256.json'), 'utf8'));
    for (const file of Object.keys(manifest)) {
      const dest = join(root, 'examples/gemini-prepared', file);
      await mkdir(join(dest, '..'), { recursive: true });
      await copyFile(resolve('examples/gemini-prepared', file), dest);
    }
    const dockerfile = join(root, 'examples/gemini-prepared/Dockerfile');
    const original = await readFile(dockerfile);
    await writeFile(dockerfile, 'alterado');
    await post('verified', { 'x-demo-token': demo.token }); await settled();
    expect(demo.state.error).toContain('modificada');
    expect(demo.state.stage).toBe('prepared');
    await writeFile(dockerfile, original);
    await post('verified', { 'x-demo-token': demo.token }); await settled();
    expect(demo.state.error).toBeNull();
    expect(demo.state.provider).toBe('archived-live-provider');
    expect(demo.state.stage).toBe('applied');
    expect(demo.state.files).toHaveLength(5);
    // Once a run has stopped, another fixture can be prepared without stale results.
    demo.state.stage = 'stopped';
    await post('prepare', { 'x-demo-token': demo.token }); await settled();
    expect(demo.state.stage).toBe('prepared');
    expect(demo.state.files).toEqual([]);
    expect(demo.state.result).toBeNull();
    expect(await readdir(join(root, '.demo'))).toHaveLength(2);
  } finally {
    await new Promise(r => demo.server.close(r));
    await rm(root, { recursive: true, force: true });
  }
});
