import { test, expect } from 'vitest';
import { mkdtemp, copyFile, rm, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runWizard as actualRunWizard } from '../src/wizard.js';
import { analyzeProject } from '../src/core.js';
import { buildAndRun } from '../src/runtime.js';
import { createInteraction, runAgent } from '../src/gemini.js';
import { smoke } from '../scripts/smoke.js';

// Tests must never load the developer's real credential store.
const runWizard = options => actualRunWizard({ credentials: { supported: false, load: async () => null }, ...options });

async function fixture() {
  const folder = await mkdtemp(join(tmpdir(), 'guided application '));
  for (const file of ['package.json', 'package-lock.json', 'server.js', 'server.test.js']) await copyFile(resolve('examples/node-http', file), join(folder, file));
  return folder;
}
function answers(values, prompts = []) {
  return async (question, options) => {
    prompts.push({ question, ...options });
    if (!values.length) throw new Error('Unexpected extra question: ' + question);
    return values.shift();
  };
}

test('one guided session accepts a quoted path with spaces, applies and starts checks', async () => {
  const folder = await fixture(); let started = false; const env = {};
  try {
    const result = await runWizard({ env, log: () => {}, ask: answers(['"' + folder + '"', '2', '', '/salud', 'n', 's', '', '']),
      run: async (target, proposal, options) => {
        started = true; expect(target).toBe(folder); expect(proposal.executionMode).toBe('offline');
        expect(await readFile(join(target, 'Dockerfile'), 'utf8')).toContain('EXPOSE 3000');
        await options.waitForClose({});
      },
    });
    expect(result).toBe(0); expect(started).toBe(true); expect(env).toEqual({});
    expect(await readFile(join(folder, '.github/workflows/cd.yml'), 'utf8')).toContain('docker/login-action@');
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('declining changes preserves the application and never starts Docker', async () => {
  const folder = await fixture(); let started = false;
  try {
    await runWizard({ env: {}, log: () => {}, ask: answers([folder, '2', '', '/', 'n', 'n']), run: async () => { started = true; } });
    await expect(readFile(join(folder, 'Dockerfile'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(started).toBe(false);
    expect(JSON.parse(await readFile(join(folder, '.docker-assistant/proposal.json'))).status).toBe('ready');
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('provider outage stops without changing files, masks prompt and restores session credentials', async () => {
  const folder = await fixture(); const env = {}; const prompts = [], logs = []; let calls = 0;
  try {
    const result = await runWizard({ env, log: x => logs.push(x), ask: answers([folder, '1', 'session-credential', '', '/', '3'], prompts),
      analyze: async (_folder, options) => { calls++; expect(options.offline).toBe(false); expect(env.GEMINI_API_KEY).toBe('session-credential'); throw new Error('Gemini HTTP 503'); },
    });
    expect(result).toBe(2); expect(calls).toBe(1); expect(env).toEqual({});
    expect(prompts.find(x => x.secret)?.question).toContain('oculta');
    expect(logs.join('\n')).not.toContain('session-credential');
    expect(await readdir(folder)).not.toContain('.docker-assistant');
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('offline recovery requires an explicit choice and keeps its mode in the saved proposal', async () => {
  const folder = await fixture(); const calls = [];
  try {
    await runWizard({ env: { GEMINI_API_KEY: 'existing-session-value' }, log: () => {}, ask: answers([folder, '1', '', '/salud', '2', 'n', 'n']),
      analyze: async (target, options) => { calls.push(options.offline); if (!options.offline) throw new Error('Gemini HTTP 503'); return analyzeProject(target, options); },
    });
    expect(calls).toEqual([false, true]);
    expect(JSON.parse(await readFile(join(folder, '.docker-assistant/proposal.json'))).executionMode).toBe('offline');
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('a stored key is used without asking for it and is removed from session environment afterwards', async () => {
  const folder = await fixture(); const env = {}, prompts = [], logs = [];
  try {
    await runWizard({ env, log: x => logs.push(x), ask: answers([folder, '1', '', '/salud', 'n', 'n'], prompts),
      credentials: { load: async () => ({ apiKey: 'stored-private-value', model: 'stored-model' }) },
      analyze: async (target, options) => {
        expect(env.GEMINI_API_KEY).toBe('stored-private-value'); expect(env.GEMINI_MODEL).toBe('stored-model');
        return analyzeProject(target, { ...options, offline: true });
      },
    });
    expect(prompts.some(x => x.secret)).toBe(false);
    expect(logs.join('\n')).not.toContain('stored-private-value');
    expect(env).toEqual({});
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('new users can remember a key once without exposing it in output', async () => {
  const folder = await fixture(); let saved; const env = {};
  try {
    await runWizard({ env, log: () => {}, ask: answers([folder, '1', 'new-synthetic-value', '', '', '/salud', 'n', 'n']),
      credentials: { supported: true, load: async () => null, save: async value => { saved = value; } },
      analyze: (target, options) => analyzeProject(target, { ...options, offline: true }),
    });
    expect(saved).toEqual({ apiKey: 'new-synthetic-value', model: 'gemini-3.1-flash-lite' });
    expect(env).toEqual({});
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('an incorrect project folder can be corrected without restarting the assistant', async () => {
  const folder = await fixture(); const logs = [];
  try {
    const code = await runWizard({ env: {}, log: x => logs.push(x), ask: answers([join(folder, 'does-not-exist'), folder, '2', '', '/', 'n', 'n']) });
    expect(code).toBe(0); expect(logs.join('\n')).toContain('No pude abrir');
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('guided questions reject yes, full URLs and paths without a leading slash', async () => {
  const folder = await fixture(); const logs = [];
  try {
    await runWizard({ env: {}, log: x => logs.push(x), ask: answers([folder, '2', 'si', 'http://127.0.0.1:45179/', '3000', 'mambo', '/salud', 'n', 'n']) });
    const proposal = JSON.parse(await readFile(join(folder, '.docker-assistant/proposal.json')));
    expect(proposal.facts).toMatchObject({ port: 3000, healthPath: '/salud' });
    expect(logs.join('\n')).toContain('No escribas una dirección web');
    expect(logs.join('\n')).toContain('no crea una página nueva');
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test.each(['daily', 'zero'])('does not suggest an immediate retry for %s quota exhaustion', async quotaKind => {
  const folder = await fixture(); let calls = 0; const prompts = [];
  try {
    const code = await runWizard({ env: { GEMINI_API_KEY: 'synthetic-session-value' }, log: () => {},
      ask: answers([folder, '1', '', '/salud', '2'], prompts),
      analyze: async () => { calls++; const error = new Error('HTTP 429'); error.quotaKind = quotaKind; throw error; },
    });
    expect(code).toBe(2); expect(calls).toBe(1);
    expect(prompts.at(-1).question).toContain('revisar las cuotas');
    expect(prompts.at(-1).question).not.toContain('Reintentar');
    expect(await readdir(folder)).not.toContain('.docker-assistant');
  } finally { await rm(folder, { recursive: true, force: true }); }
});

async function runtimeFixture(callback) {
  const folder = await fixture();
  try {
    const proposal = await analyzeProject(folder, { offline: true, port: 3000, healthPath: '/salud' });
    const calls = [];
    const run = async (args, options) => {
      calls.push({ args, options });
      let stdout = '';
      if (args[0] === 'info') stdout = 'linux\n';
      if (args[0] === 'image' && args[1] === 'inspect') stdout = 'sha256:' + 'a'.repeat(64);
      if (args.includes('ps')) stdout = 'b'.repeat(64);
      if (args[0] === 'port') stdout = '127.0.0.1:32789\n';
      return { stdout, stderr: '' };
    };
    await callback({ folder, proposal, calls, run });
  } finally { await rm(folder, { recursive: true, force: true }); }
}
const passingChecks = { log: () => {}, check: async () => ({ passed: true, status: 200 }), observe: async () => ({ passed: true, favorable: 12, expected: 12 }) };

test('guided execution uses the allocated port and removes only its own Compose project and image', async () => {
  await runtimeFixture(async ({ folder, proposal, calls, run }) => {
    let visible;
    const report = await buildAndRun(folder, proposal, { ...passingChecks, run, waitForClose: async r => { visible = r.applicationUrl; } });
    expect(visible).toBe('http://127.0.0.1:32789');
    expect(report).toMatchObject({ build: 'passed', runtime: 'passed', cleanup: 'passed', analysisMode: 'offline' });
    expect(calls.find(c => c.args.includes('down')).args).toContain(report.project);
    expect(calls.at(-1).args).toEqual(['image', 'rm', report.image]);
    expect(JSON.parse(await readFile(report.reportFile))).toMatchObject({ cleanup: 'passed' });
  });
});

test('HTTP failure still closes the owned resources and records a failed runtime', async () => {
  await runtimeFixture(async ({ folder, proposal, calls, run }) => {
    await expect(buildAndRun(folder, proposal, { ...passingChecks, run, observe: async () => ({ passed: false, favorable: 11, expected: 12 }) })).rejects.toThrow('HTTP');
    expect(calls.some(c => c.args.includes('down'))).toBe(true);
    const file = (await readdir(join(folder, '.docker-assistant'))).find(x => x.startsWith('runtime-'));
    expect(JSON.parse(await readFile(join(folder, '.docker-assistant', file)))).toMatchObject({ runtime: 'failed', cleanup: 'passed' });
  });
});

test('HTTP 404 records the failed stage and status rather than claiming a build failure', async () => {
  await runtimeFixture(async ({ folder, proposal, run }) => {
    await expect(buildAndRun(folder, proposal, { ...passingChecks, run, check: url => smoke(url, {
      attempts: 1, fetchImpl: async () => ({ ok: false, status: 404, text: async () => 'Not found' }),
    }) })).rejects.toThrow('HTTP 404');
    const file = (await readdir(join(folder, '.docker-assistant'))).find(x => x.startsWith('runtime-'));
    expect(JSON.parse(await readFile(join(folder, '.docker-assistant', file)))).toMatchObject({ build: 'passed', runtime: 'failed', cleanup: 'passed', failure: { stage: 'http-check', httpStatus: 404 } });
  });
});

test('partial startup failures trigger Compose cleanup', async () => {
  await runtimeFixture(async ({ folder, proposal, calls, run }) => {
    const failStart = async (args, options) => { const result = await run(args, options); if (args.includes('up')) throw new Error('startup failed'); return result; };
    await expect(buildAndRun(folder, proposal, { ...passingChecks, run: failStart })).rejects.toThrow('startup failed');
    expect(calls.some(c => c.args.includes('down'))).toBe(true);
  });
});

test('cancelling the preview cannot cancel resource cleanup', async () => {
  await runtimeFixture(async ({ folder, proposal, calls, run }) => {
    const controller = new AbortController();
    await expect(buildAndRun(folder, proposal, { ...passingChecks, run, signal: controller.signal, waitForClose: async () => {
      controller.abort(); controller.signal.throwIfAborted();
    } })).rejects.toThrow();
    const cleanup = calls.find(c => c.args.includes('down'));
    expect(cleanup.options.signal).toBeUndefined();
    expect(calls.at(-1).args[0]).toBe('image');
  });
});

test('an already cancelled provider request never sends the credential', async () => {
  const controller = new AbortController(); controller.abort(); let fetched = false;
  await expect(createInteraction({}, { apiKey: 'unused-session-value', model: 'test', signal: controller.signal,
    fetchImpl: async () => { fetched = true; },
  })).rejects.toThrow();
  expect(fetched).toBe(false);
});

test('cancellation while waiting for the model prevents subsequent tool execution', async () => {
  const controller = new AbortController(); let proposed = false;
  await expect(runAgent({ context: {}, signal: controller.signal, propose: async () => { proposed = true; },
    request: async (_body, { signal }) => {
      expect(signal).toBe(controller.signal); controller.abort();
      return { id: 'cancelled', steps: [{ type: 'function_call', name: 'propose_files', id: 'call', arguments: {} }] };
    },
  })).rejects.toThrow();
  expect(proposed).toBe(false);
});
