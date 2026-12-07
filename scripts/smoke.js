import { fileURLToPath } from 'node:url';

export async function smoke(url, { attempts = 30, intervalMs = 1000, expectedApplication, fetchImpl = fetch, wait = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  let lastStatus = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let received = false;
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(3000) });
      received = true; lastStatus = response.status;
      const text = await response.text();
      if (response.ok && text.length > 0) {
        if (expectedApplication) {
          const data = JSON.parse(text);
          if (data.status !== 'ok' || data.application !== expectedApplication) throw new Error('La respuesta corresponde a otra aplicación.');
        }
        return { passed: true, attempt, status: response.status };
      }
    } catch { if (!received) lastStatus = null; /* Startup may still be in progress. */ }
    if (attempt < attempts) await wait(intervalMs);
  }
  const message = lastStatus === 404 ? `El servidor respondió HTTP 404 al comprobar ${url}. Esa ruta no existe. Selecciona una ruta real de la aplicación, como / o /salud si están disponibles.`
    : lastStatus !== null ? `El servidor respondió HTTP ${lastStatus} al comprobar ${url}, pero la comprobación no fue satisfactoria.`
      : `La aplicación no respondió satisfactoriamente durante el plazo de arranque. Dirección comprobada: ${url}`;
  const error = new Error(message);
  error.status = lastStatus; error.url = url;
  throw error;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await smoke(process.argv[2], { expectedApplication: process.argv[3] ?? 'docker-assistant-example' }))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
