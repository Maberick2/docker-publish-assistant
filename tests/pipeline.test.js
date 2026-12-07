import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { selectAcceptedRun, verifyCI } from '../scripts/ci-gate.js';
import { classifySamples, monitor } from '../scripts/monitor.js';
import { smoke } from '../scripts/smoke.js';
import { generateConsumerFiles } from '../scripts/consumer-templates.js';

const context = { repository: 'owner/project', sha: 'a'.repeat(40), branch: 'main' };
const goodRun = { id: 12, head_sha: context.sha, head_branch: 'main', head_repository: { full_name: context.repository }, repository: { full_name: context.repository }, path: '.github/workflows/ci.yml', event: 'push', status: 'completed', conclusion: 'success', html_url: 'https://github.com/owner/project/actions/runs/12' };

describe('CD requires exact, trusted and current CI', () => {
  it('accepts completed success for same revision', () => expect(selectAcceptedRun([goodRun], context).id).toBe(12));
  it.each([
    { head_sha: 'b'.repeat(40) }, { head_branch: 'other' }, { head_repository: { full_name: 'attacker/fork' } },
    { repository: { full_name: 'attacker/fork' } }, { event: 'pull_request' }, { path: '.github/workflows/fake.yml' },
    { conclusion: 'failure' }, { conclusion: 'cancelled' }, { status: 'in_progress' },
  ])('rejects unsupported run properties %j', alteration => expect(() => selectAcceptedRun([{ ...goodRun, ...alteration }], context)).toThrow());
  it('does not accept an old success after a newer failure', () => expect(() => selectAcceptedRun([goodRun, { ...goodRun, id: 13, conclusion: 'failure' }], context)).toThrow());
  it('fails closed on API rejection', async () => {
    await expect(verifyCI({ ...context, token: 'test', fetchImpl: async () => ({ ok: false, status: 403 }) })).rejects.toThrow('403');
  });
  it('reads later pages before choosing the latest trustworthy run', async () => {
    let calls = 0;
    const fake = async () => ({ ok: true, json: async () => ({ workflow_runs: ++calls === 1 ? Array.from({ length: 100 }, (_, id) => ({ ...goodRun, id, head_sha: 'b'.repeat(40) })) : [goodRun] }) });
    const result = await verifyCI({ ...context, token: 'test', fetchImpl: fake });
    expect(result.id).toBe(12); expect(calls).toBe(2);
  });
});

describe('supervision keeps failure and missing observations separate', () => {
  it('explains that a 404 is a missing route and retains the checked URL', async () => {
    let calls = 0;
    try {
      await smoke('http://localhost:3000/prueba', { attempts: 2, wait: async () => {}, fetchImpl: async () => {
        calls++; return { ok: false, status: 404, text: async () => 'Not found' };
      } });
      throw new Error('Expected a failure');
    } catch (error) {
      expect(error.status).toBe(404); expect(error.url).toBe('http://localhost:3000/prueba');
      expect(error.message).toContain('Esa ruta no existe'); expect(calls).toBe(2);
    }
  });
  it('requires all twelve favorable observations', () => expect(classifySamples(Array.from({ length: 12 }, () => ({ status: 'ok' })))).toMatchObject({ passed: true, critical: false, missing: 0 }));
  it('one failure fails acceptance without declaring a critical sequence', () => expect(classifySamples([{ status: 'failed' }, ...Array.from({ length: 11 }, () => ({ status: 'ok' }))])).toMatchObject({ passed: false, critical: false }));
  it('three consecutive confirmed failures raise a critical flag', () => expect(classifySamples(Array.from({ length: 12 }, () => ({ status: 'failed' })))).toMatchObject({ passed: false, critical: true }));
  it('missing is not a favorable observation or a confirmed failure', () => expect(classifySamples([{ status: 'failed' }, { status: 'failed' }, { status: 'missing' }, { status: 'failed' }])).toMatchObject({ passed: false, critical: false, missing: 9 }));
  it('a network exception is preserved as a failed request', async () => {
    const result = await monitor('http://localhost/salud', { expected: 3, intervalMs: 0, fetchImpl: async () => { throw new Error('No network'); }, wait: async () => {} });
    expect(result).toMatchObject({ passed: false, critical: true, favorable: 0 });
    expect(result.samples).toHaveLength(3);
  });
  it('body disposal failure never duplicates an observation', async () => {
    const result = await monitor('http://localhost', { expected: 1, fetchImpl: async () => ({ ok: true, status: 200, body: { cancel: async () => { throw new Error('Already closed'); } } }) });
    expect(result).toMatchObject({ passed: true, observed: 1, favorable: 1 });
    expect(result.samples).toHaveLength(1);
  });
  it('does not retry indefinitely when startup fails', async () => {
    let attempts = 0;
    await expect(smoke('http://localhost', { attempts: 2, fetchImpl: async () => { attempts++; return { ok: false, text: async () => 'error' }; }, wait: async () => {} })).rejects.toThrow();
    expect(attempts).toBe(2);
  });
  it('the demo smoke rejects a different service returning HTTP 200', async () => {
    await expect(smoke('http://localhost', { expectedApplication: 'docker-assistant-example', attempts: 1, fetchImpl: async () => ({ ok: true, status: 200, text: async () => '{"status":"ok","application":"other"}' }) })).rejects.toThrow();
  });
});

describe('separate workflows and independently usable generated consumers', () => {
  const ci = parse(readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'));
  const cd = parse(readFileSync(new URL('../.github/workflows/cd.yml', import.meta.url), 'utf8'));
  it('CI does not contain registry login or push', () => {
    expect(ci.on).toHaveProperty('pull_request');
    expect(JSON.stringify(ci)).not.toContain('docker/login-action');
    expect(JSON.stringify(ci)).not.toContain('docker push');
    expect(ci.defaults.run.shell).toBe('bash');
    expect(cd.defaults.run.shell).toBe('bash');
  });
  it('CD is manual and its execute job depends on publish', () => {
    expect(Object.keys(cd.on)).toEqual(['workflow_dispatch']);
    expect(cd.jobs.execute.needs).toBe('publish');
    const steps = cd.jobs.publish.steps;
    expect(steps.findIndex(x => x.name?.includes('Exigir CI'))).toBeLessThan(steps.findIndex(x => x.uses?.startsWith('docker/login-action')));
    expect(steps.filter(x => x.run?.includes('docker build'))).toHaveLength(1);
    expect(steps.find(x => x.id === 'publish').run).toContain('local-image-id.txt');
  });
  it('the actual CD gate and observer embed the same functions covered by unit tests', () => {
    const source = readFileSync(new URL('../scripts/ci-gate.js', import.meta.url), 'utf8');
    const gateFunctions = ('function selectAcceptedRun' + source.split('export function selectAcceptedRun')[1].split('\nif (process.argv[1]')[0]).replace('export async function', 'async function').trim();
    const inline = cd.jobs.publish.steps.find(x => x.name?.includes('Exigir CI')).run;
    expect(inline.replaceAll('\r\n', '\n')).toContain(gateFunctions.replaceAll('\r\n', '\n'));
    const monitorSource = readFileSync(new URL('../scripts/monitor.js', import.meta.url), 'utf8');
    const monitorFunctions = ('function classifySamples' + monitorSource.split('export function classifySamples')[1].split('\nif (process.argv[1]')[0]).replace('export async function', 'async function').trim();
    const observe = cd.jobs.execute.steps.find(x => x.name?.includes('doce muestras')).run;
    expect(observe.replaceAll('\r\n', '\n')).toContain(monitorFunctions.replaceAll('\r\n', '\n'));
  });
  it('generated workflows do not require scripts from our assistant', () => {
    const files = generateConsumerFiles({ port: 3210, healthPath: '/health' });
    expect(files).toHaveLength(3);
    for (const file of files) { expect(file.content).not.toContain('__PORT__'); expect(file.content).not.toContain('__HEALTH_PATH__'); expect(file.content).not.toContain('node scripts/'); expect(() => parse(file.content)).not.toThrow(); }
    expect(files[2].content).toContain('18080}:3210');
  });
});
