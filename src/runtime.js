import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stateDirectory, containsSensitive } from './paths.js';
import { validateProposal } from './core.js';
import { smoke } from '../scripts/smoke.js';
import { monitor } from '../scripts/monitor.js';

const exec = promisify(execFile);
export async function dockerCommand(args, { folder, image, signal } = {}) {
  const env = { ...process.env, APP_IMAGE: image };
  delete env.GEMINI_API_KEY; delete env.GOOGLE_API_KEY;
  try {
    return await exec('docker', args, { cwd: folder, env, signal, windowsHide: true, timeout: 300000, maxBuffer: 12 * 1024 * 1024 });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    if (error.code === 'ENOENT') throw new Error('No se encontró Docker. Instala Docker Desktop y vuelve a iniciar el asistente.');
    // Do not print arbitrary output from an application or dependency registry.
    throw new Error('Docker no pudo completar «' + args[0] + '». Comprueba Docker Desktop y revisa los archivos propuestos.', { cause: error });
  }
}

export async function buildAndRun(folder, proposal, {
  run = dockerCommand, log = console.log, check = smoke, observe = monitor,
  waitForClose = async () => {}, signal,
} = {}) {
  validateProposal(proposal);
  const id = randomUUID();
  const image = `docker-assistant-user:${id}`;
  const project = `assistant-${id}`;
  const state = await stateDirectory(folder);
  const override = join(state, `compose-${id}.yaml`);
  const reportFile = join(state, `runtime-${id}.json`);
  const report = { schemaVersion: 1, analysisMode: proposal.executionMode, observedAt: new Date().toISOString(), image, project, build: 'not-run', runtime: 'not-run', cleanup: 'not-run', applicationUrl: null };
  const call = args => run(args, { folder, image, signal });
  const probeOptions = signal ? {
    fetchImpl: (url, options) => fetch(url, { ...options, signal: AbortSignal.any([signal, options.signal]) }),
    wait: ms => new Promise((ok, reject) => {
      signal.throwIfAborted();
      const cancel = () => { clearTimeout(timer); reject(signal.reason); };
      const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); ok(); }, ms);
      signal.addEventListener('abort', cancel, { once: true });
    }),
  } : {};
  const composeArgs = ['compose', '-p', project, '-f', join(folder, 'compose.yaml'), '-f', override];
  let attemptedStart = false;
  let primaryError;
  let stage = 'docker-check';
  const save = () => writeFile(reportFile, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  try {
    log('Comprobando Docker Desktop…');
    const info = await call(['info', '--format', '{{.OSType}}']);
    if (info.stdout.trim() !== 'linux') throw new Error('Activa el motor de contenedores Linux en Docker Desktop.');
    await call(['compose', 'version']);
    signal?.throwIfAborted();
    log('Construyendo la imagen. La primera vez puede tardar unos minutos…');
    stage = 'build';
    await call(['build', '--platform', 'linux/amd64', '-t', image, folder]);
    report.build = 'passed';
    report.imageId = (await call(['image', 'inspect', image, '--format', '{{.Id}}'])).stdout.trim();
    // Docker allocates an available host port; never stop a service to free one.
    await writeFile(override, `services:\n  app:\n    image: ${image}\n    ports: !override\n      - "127.0.0.1::${proposal.facts.port}"\n`, { flag: 'wx', mode: 0o600 });
    attemptedStart = true;
    stage = 'start';
    log('Arrancando la aplicación con Compose…');
    await call([...composeArgs, 'up', '-d', '--no-build']);
    const container = (await call([...composeArgs, 'ps', '-q', 'app'])).stdout.trim();
    if (!/^[a-f0-9]{12,64}$/.test(container)) throw new Error('No se pudo identificar el contenedor de esta prueba.');
    const mapping = (await call(['port', container, `${proposal.facts.port}/tcp`])).stdout.trim();
    const match = /^127\.0\.0\.1:(\d+)$/.exec(mapping);
    if (!match || +match[1] > 65535 || +match[1] < 1) throw new Error('No se pudo confirmar el puerto local de esta prueba.');
    report.applicationUrl = 'http://127.0.0.1:' + match[1];
    const healthUrl = report.applicationUrl + proposal.facts.healthPath;
    log('Comprobando respuesta HTTP y doce observaciones…');
    stage = 'http-check';
    report.smoke = await check(healthUrl, probeOptions);
    stage = 'monitor';
    report.monitor = await observe(healthUrl, probeOptions);
    signal?.throwIfAborted();
    if (!report.smoke.passed || !report.monitor.passed) throw new Error('La aplicación no superó las comprobaciones HTTP.');
    report.runtime = 'passed';
    stage = 'preview';
    await save();
    log(`Aplicación funcionando: ${report.applicationUrl}\nComprobaciones: ${report.monitor.favorable}/${report.monitor.expected} favorables.\nResultado guardado en ${reportFile}`);
    await waitForClose(report);
  } catch (error) {
    primaryError = error;
    report.failure = { stage, message: containsSensitive(String(error.message)) ? 'Detalle omitido por posible contenido sensible.' : String(error.message).slice(0, 2000), httpStatus: error.status ?? null };
    if (report.build !== 'passed') report.build = 'failed';
    else if (report.runtime !== 'passed') report.runtime = 'failed';
    throw error;
  } finally {
    // Cleanup has its own timeout and is not cancelled by Ctrl+C.
    try {
      if (attemptedStart) {
        log('Deteniendo únicamente el contenedor y la red de esta prueba…');
        await run([...composeArgs, 'down', '--remove-orphans'], { folder, image });
      }
      if (report.imageId) await run(['image', 'rm', image], { folder, image });
      report.cleanup = 'passed';
    } catch {
      report.cleanup = 'failed';
      log('No se pudo completar el cierre. Identificador de la prueba: ' + project);
    }
    await save();
    if (!primaryError && report.cleanup === 'failed') throw new Error('Las pruebas terminaron, pero quedó pendiente retirar los recursos de esta sesión.');
  }
  return { ...report, reportFile };
}
