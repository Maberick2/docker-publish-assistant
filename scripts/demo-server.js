import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, mkdtemp, copyFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { analyzeProject, applyProposal, saveProposal } from '../src/core.js';
import { smoke } from './smoke.js';
import { monitor } from './monitor.js';
import { credentialStore, DEFAULT_GEMINI_MODEL } from '../src/credentials.js';

const execute = promisify(execFile);
export async function createDemo({ root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), port = 45179, credentials = credentialStore } = {}) {
  const token = randomBytes(24).toString('hex');
  const id = randomBytes(6).toString('hex');
  const image = `docker-assistant-visible:${id}`;
  const project = `docker-assistant-visible-${id}`;
  const base = join(root, '.demo');
  await mkdir(base, { recursive: true });
  let folder, proposal;
  const saved = process.env.GEMINI_API_KEY ? null : await credentials.load();
  const state = { busy: false, stage: 'initial', configured: Boolean(process.env.GEMINI_API_KEY || saved?.apiKey), model: process.env.GEMINI_MODEL || saved?.model || DEFAULT_GEMINI_MODEL, files: [], audit: [], events: [], appUrl: null, error: null, result: null };
  const record = message => state.events.push({ time: new Date().toISOString(), message });
  async function docker(args) {
    const env = { ...process.env, APP_IMAGE: image, APP_HOST_PORT: '45180' }; delete env.GEMINI_API_KEY; delete env.GOOGLE_API_KEY;
    return execute('docker', args, { cwd: folder || root, env, windowsHide: true, timeout: 300000, maxBuffer: 12 * 1024 * 1024 });
  }
  const compose = args => docker(['compose', '-p', project, '-f', join(folder, 'compose.yaml'), ...args]);
  async function action(name, body) {
    if (name === 'prepare') {
      if (folder && state.stage !== 'stopped') throw new Error('Detén la aplicación antes de preparar otra prueba.');
      folder = await mkdtemp(join(base, 'app-'));
      proposal = undefined;
      state.files = []; state.audit = []; state.provider = null; state.result = null; state.imageId = null; state.appUrl = null;
      for (const f of ['package.json', 'package-lock.json', 'server.js', 'server.test.js']) await copyFile(join(root, 'examples/node-http', f), join(folder, f));
      state.stage = 'prepared'; state.sourceFiles = ['package.json', 'package-lock.json', 'server.js', 'server.test.js'];
      record('Aplicación de prueba creada con cuatro archivos y sin configuración Docker.');
    } else if (name === 'analyze') {
      if (!folder || !['prepared', 'analyzed'].includes(state.stage)) throw new Error('Primero prepara la aplicación.');
      if (!state.configured) throw new Error('Configura GEMINI_API_KEY y GEMINI_MODEL en el entorno del servidor.');
      record('Solicitando análisis a Gemini real. No se usa el modo offline.');
      proposal = await analyzeProject(folder, { port: 3000, healthPath: '/salud' });
      if (proposal.executionMode !== 'live-provider' || proposal.status !== 'ready') throw new Error('Gemini no entregó una propuesta válida.');
      await saveProposal(folder, proposal);
      state.files = proposal.files.map(f => ({ path: f.path, content: f.content, change: f.change, reason: f.reason }));
      state.audit = proposal.audit; state.provider = proposal.executionMode; state.stage = 'analyzed';
      record('Gemini respondió; cinco archivos propuestos. Todavía no se han escrito.');
    } else if (name === 'verified') {
      if (!folder || state.stage !== 'prepared') throw new Error('Primero prepara la aplicación sin archivos Docker.');
      const proof = JSON.parse(await readFile(join(root, 'evidence/live/gemini-live-c01.json'), 'utf8'));
      if (proof.executionMode !== 'live-provider' || proof.status !== 'ready') throw new Error('No hay prueba real verificada.');
      const manifest = JSON.parse(await readFile(join(root, 'evidence/live/gemini-fixture-sha256.json'), 'utf8'));
      const { createHash } = await import('node:crypto');
      const checked = [];
      for (const [file, hash] of Object.entries(manifest)) {
        if (!['package.json', 'package-lock.json', 'server.js', 'server.test.js', 'Dockerfile', '.dockerignore', 'compose.yaml', '.github/workflows/ci.yml', '.github/workflows/cd.yml'].includes(file)) throw new Error('Archivo de prueba no permitido.');
        const content = await readFile(join(root, 'examples/gemini-prepared', file));
        if (createHash('sha256').update(content).digest('hex') !== hash) throw new Error('La prueba archivada fue modificada: ' + file);
        if (state.sourceFiles.includes(file) && !content.equals(await readFile(join(folder, file)))) throw new Error('La aplicación no coincide con la prueba archivada.');
        checked.push({ file, content });
      }
      if (checked.length !== 9) throw new Error('La prueba archivada está incompleta.');
      state.files = [];
      for (const { file, content } of checked) {
        if (state.sourceFiles.includes(file)) continue;
        await mkdir(dirname(join(folder, file)), { recursive: true });
        await writeFile(join(folder, file), content);
        state.files.push({ path: file, content: content.toString('utf8'), change: 'prueba archivada', reason: 'Archivo obtenido en la ejecución real anterior; no es una respuesta nueva de Gemini.' });
      }
      state.audit = proof.audit; state.provider = 'archived-live-provider'; state.stage = 'applied';
      record('Se cargó la prueba real ANTERIOR de Gemini tras verificar nueve huellas SHA-256. Esta acción no llamó a la IA. Construcción y ejecución se comprobarán de nuevo ahora.');
    } else if (name === 'apply') {
      if (state.stage !== 'analyzed' || body.approve !== true) throw new Error('Se requiere una propuesta y autorización explícita.');
      const applied = await applyProposal(folder, proposal, { approve: async () => true });
      if (!applied.applied) throw new Error('No se aplicaron los cambios.');
      state.stage = 'applied'; record('Cinco archivos aplicados con autorización y comprobación de huellas.');
    } else if (name === 'build') {
      if (state.stage !== 'applied') throw new Error('Primero revisa y aplica los archivos.');
      record('Construyendo una imagen real con el Dockerfile propuesto.');
      const log = await docker(['build', '--platform', 'linux/amd64', '-t', image, folder]);
      await writeFile(join(folder, 'build.log'), log.stdout + log.stderr);
      state.imageId = (await docker(['image', 'inspect', image, '--format', '{{.Id}}'])).stdout.trim();
      state.stage = 'built'; record('Construcción completada. Imagen identificada.');
    } else if (name === 'run') {
      if (state.stage !== 'built') throw new Error('Construye la imagen antes de ejecutarla.');
      // Override only the host port; use the generated Compose service and network.
      const override = join(folder, 'demo-override.yaml');
      await writeFile(override, 'services:\n  app:\n    image: ' + image + '\n    ports: !override\n      - "127.0.0.1:45180:3000"\n');
      await docker(['compose', '-p', project, '-f', join(folder, 'compose.yaml'), '-f', override, 'up', '-d', '--no-build']);
      state.appUrl = 'http://127.0.0.1:45180';
      record('Contenedor arrancado con Compose. Comprobando HTTP y doce observaciones.');
      const check = await smoke(state.appUrl + '/salud', { expectedApplication: 'docker-assistant-example' });
      const observation = await monitor(state.appUrl + '/salud');
      state.result = { smoke: check, monitor: observation };
      await writeFile(join(folder, 'runtime.json'), JSON.stringify(state.result, null, 2));
      if (!observation.passed) throw new Error('La ejecución no cumplió el criterio de doce respuestas favorables.');
      state.stage = 'running'; record('Doce de doce respuestas favorables. La aplicación sigue abierta para que la veas.');
    } else if (name === 'stop') {
      if (!folder || !state.appUrl) throw new Error('No hay aplicación de esta sesión para detener.');
      await compose(['down', '--remove-orphans']); state.stage = 'stopped'; state.appUrl = null;
      record('Servicio y red de esta sesión retirados. Los archivos quedan disponibles para revisarlos.');
    } else throw new Error('Acción no permitida.');
  }
  const html = (await readFile(join(root, 'scripts/demo-ui.html'), 'utf8')).replace('__TOKEN__', token);
  const server = createServer(async (req, res) => {
    const host = `127.0.0.1:${server.address().port}`;
    if (req.headers.host !== host) { res.writeHead(403); res.end(); return; }
    if (req.method === 'GET' && req.url === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); return; }
    if (req.method === 'GET' && req.url === '/api/state') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(state)); return; }
    if (req.method !== 'POST' || !/^\/api\/[a-z]+$/.test(req.url || '')) { res.writeHead(404); res.end(); return; }
    if (req.headers['x-demo-token'] !== token || (req.headers.origin && req.headers.origin !== 'http://' + host)) { res.writeHead(403); res.end(); return; }
    if (state.busy) { res.writeHead(409); res.end('Hay una operación en curso.'); return; }
    let raw = ''; for await (const chunk of req) { raw += chunk; if (raw.length > 1024) { res.writeHead(413); res.end(); return; } }
    let body; try { body = JSON.parse(raw || '{}'); } catch { res.writeHead(400); res.end(); return; }
    state.busy = true; state.error = null;
    res.writeHead(202, { 'content-type': 'application/json' }); res.end('{"accepted":true}');
    try { await action(req.url.slice(5), body); }
    catch (error) { state.error = String(error.message).replaceAll(process.env.GEMINI_API_KEY || '\0', '[REDACTADO]').slice(0, 2000); record('Operación detenida: ' + state.error); }
    finally { state.busy = false; }
  });
  await new Promise((ok, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', ok); });
  return { server, state, token, url: `http://127.0.0.1:${server.address().port}` };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createDemo().then(x => console.log('Demostración disponible en ' + x.url)).catch(e => { console.error(e.message); process.exitCode = 1; });
}
