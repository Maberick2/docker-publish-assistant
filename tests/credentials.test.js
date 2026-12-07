import { test, expect } from 'vitest';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { createCredentialStore } from '../src/credentials.js';
import { createInteraction, describeProviderError } from '../src/gemini.js';

// Portable fake of the OS boundary. The real Windows DPAPI round trip is
// checked separately on the user's computer, not represented by these mocks.
function encryptedBoundary() {
  const key = randomBytes(32);
  return async (bytes, operation) => {
    if (operation === 'protect') {
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
      const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]);
    }
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
  };
}

test('a new process can load a protected credential without a plaintext file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gemini-vault-test-'));
  const transform = encryptedBoundary();
  try {
    const first = createCredentialStore({ directory, platform: 'win32', transform });
    expect(await first.load()).toBeNull();
    await first.save({ apiKey: 'synthetic-session-value', model: 'test-model' });
    expect(await readFile(first.file, 'utf8')).not.toContain('synthetic-session-value');
    const restarted = createCredentialStore({ directory, platform: 'win32', transform });
    expect(await restarted.load()).toEqual({ apiKey: 'synthetic-session-value', model: 'test-model' });
    await restarted.save({ apiKey: 'replacement-value', model: 'other-model' });
    expect((await first.load()).apiKey).toBe('replacement-value');
    await restarted.remove(); expect(await first.load()).toBeNull();
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('another OS identity cannot decrypt the credential; errors do not disclose it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gemini-vault-test-'));
  try {
    const first = createCredentialStore({ directory, platform: 'win32', transform: encryptedBoundary() });
    await first.save({ apiKey: 'synthetic-private-value', model: 'test-model' });
    const other = createCredentialStore({ directory, platform: 'win32', transform: encryptedBoundary() });
    await expect(other.load()).rejects.toThrow('npm start -- config');
    await expect(other.load()).rejects.not.toThrow('synthetic-private-value');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('damaged vault data is rejected without passing it to the provider', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gemini-vault-test-'));
  try {
    const store = createCredentialStore({ directory, platform: 'win32', transform: encryptedBoundary() });
    await writeFile(store.file, '{broken');
    await expect(store.load()).rejects.toThrow('No se pudo abrir');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('unsupported operating systems never fall back to storing plaintext', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gemini-vault-test-'));
  try {
    const store = createCredentialStore({ directory, platform: 'linux' });
    await expect(store.save({ apiKey: 'synthetic-value', model: 'test' })).rejects.toThrow('Windows');
    await expect(readFile(store.file)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('Gemini automatically uses stored credentials and retries a temporary 503', async () => {
  let calls = 0; const waits = [];
  const result = await createInteraction({ input: 'test' }, {
    apiKey: '', model: '', credentials: { load: async () => ({ apiKey: 'stored-synthetic-value', model: 'stored-model' }) },
    waitForRetry: async ms => waits.push(ms), fetchImpl: async (_url, options) => {
      expect(options.headers['x-goog-api-key']).toBe('stored-synthetic-value');
      expect(JSON.parse(options.body).model).toBe('stored-model');
      calls++;
      return calls < 3 ? { ok: false, status: 503 } : { ok: true, json: async () => ({ id: 'recovered', steps: [] }) };
    },
  });
  expect(result.id).toBe('recovered'); expect(calls).toBe(3); expect(waits).toEqual([1000, 2000]);
});

test('a continuing provider outage stops after three requests', async () => {
  let calls = 0;
  await expect(createInteraction({}, { apiKey: 'test', model: 'test', waitForRetry: async () => {}, fetchImpl: async () => {
    calls++; return { ok: false, status: 503 };
  } })).rejects.toThrow('HTTP 503');
  expect(calls).toBe(3);
});

test.each([401, 403, 429])('does not retry credential or quota rejection HTTP %s', async status => {
  let calls = 0;
  await expect(createInteraction({}, { apiKey: 'test', model: 'test', waitForRetry: async () => { throw new Error('Unexpected retry'); }, fetchImpl: async () => {
    calls++; return { ok: false, status };
  } })).rejects.toThrow('HTTP ' + status);
  expect(calls).toBe(1);
});

test.each([
  ['Rate limit exceeded (limit: 0 requests per day on Free Tier)', 'zero'],
  ['Quota exceeded for RequestsPerDayPerProjectPerModel', 'daily'],
  ['Quota exceeded for RequestsPerMinute', 'minute'],
  ['Resource exhausted', 'unknown'],
])('classifies the provider quota cause: %s', async (message, kind) => {
  const error = await describeProviderError({ status: 429, json: async () => ({ error: { message } }) }, 'test-model');
  expect(error.quotaKind).toBe(kind);
  expect(error.message).toContain('HTTP 429');
  expect(error.message).toContain('https://aistudio.google.com/rate-limit');
});

test('structured quota violations identify zero quota even without a provider message', async () => {
  const error = await describeProviderError({ status: 429, json: async () => ({ error: { details: [{ violations: [{ quotaValue: '0' }] }] } }) }, 'test-model');
  expect(error.quotaKind).toBe('zero');
});

test('provider response text is never printed, including a reflected credential', async () => {
  const error = await describeProviderError({ status: 429, json: async () => ({ error: { message: 'synthetic-private-key requests per minute' } }) }, 'test-model');
  expect(error.message).not.toContain('synthetic-private-key');
  expect(error.quotaKind).toBe('minute');
});
