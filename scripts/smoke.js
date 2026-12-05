import { fileURLToPath } from 'node:url';

export async function smoke(url, { attempts = 30, intervalMs = 1000, expectedApplication, fetchImpl = fetch, wait = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(3000) });
      const text = await response.text();
      if (response.ok && text.length > 0) {
        if (expectedApplication) {
          const data = JSON.parse(text);
          if (data.status !== 'ok' || data.application !== expectedApplication) throw new Error('La respuesta corresponde a otra aplicación.');
        }
        return { passed: true, attempt, status: response.status };
      }
    } catch { /* Startup may still be in progress; a final failure is mandatory. */ }
    if (attempt < attempts) await wait(intervalMs);
  }
  throw new Error('La aplicación no respondió satisfactoriamente durante el plazo de arranque.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await smoke(process.argv[2], { expectedApplication: process.argv[3] ?? 'docker-assistant-example' }))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
