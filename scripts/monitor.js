import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export function classifySamples(samples, expected = 12) {
  let consecutive = 0, critical = false;
  for (const sample of samples) {
    consecutive = sample.status === 'failed' ? consecutive + 1 : 0;
    if (consecutive >= 3) critical = true;
  }
  return { expected, observed: samples.length, favorable: samples.filter(x => x.status === 'ok').length,
    missing: Math.max(0, expected - samples.length) + samples.filter(x => x.status === 'missing').length,
    critical, passed: samples.length === expected && samples.every(x => x.status === 'ok') };
}

export async function monitor(url, { expected = 12, intervalMs = 1000, fetchImpl = fetch, wait = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('URL de comprobación no válida.');
  const samples = [];
  for (let i = 0; i < expected; i++) {
    const started = Date.now();
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(5000) });
      samples.push({ index: i + 1, observedAt: new Date(started).toISOString(), durationMs: Date.now() - started, status: response.ok ? 'ok' : 'failed', httpStatus: response.status });
      try { await response.body?.cancel(); } catch { /* Body disposal does not create another observation. */ }
    } catch { samples.push({ index: i + 1, observedAt: new Date(started).toISOString(), durationMs: Date.now() - started, status: 'failed', error: 'Solicitud sin respuesta válida' }); }
    if (i + 1 < expected) await wait(intervalMs);
  }
  return { url, ...classifySamples(samples, expected), samples };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const result = await monitor(process.argv[2]);
    const output = process.argv[3] ?? 'evidence/monitor.json';
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify(result, null, 2));
    console.log(JSON.stringify({ favorable: result.favorable, expected: result.expected, critical: result.critical, passed: result.passed }));
    if (!result.passed) process.exitCode = 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
