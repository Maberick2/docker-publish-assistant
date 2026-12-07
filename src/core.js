import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { canonicalRoot, listSafe, readSafe, readCurrent, safePath, sha256, allowedOutputs, stateDirectory, containsSensitive } from './paths.js';
import { generateFiles, validateFacts } from './templates.js';
import { runAgent } from './gemini.js';

const databasePackages = new Set(['pg', 'mysql', 'mysql2', 'mongodb', 'mongoose', 'sqlite3', 'better-sqlite3', 'redis', 'prisma', '@prisma/client', 'sequelize', 'typeorm']);
const questions = { port: '¿Qué puerto utiliza la aplicación HTTP?', healthPath: '¿Qué ruta HTTP devuelve una respuesta 2xx para comprobar el servicio? (por ejemplo /salud)' };
export async function analyzeProject(folder, options = {}) {
  if (options.port !== undefined && (!Number.isInteger(Number(options.port)) || Number(options.port) < 1 || Number(options.port) > 65535)) throw new Error('Puerto inválido');
  if (options.healthPath !== undefined) validateFacts({ startCommand: 'npm start', port: 1, healthPath: options.healthPath });
  const root = await canonicalRoot(folder);
  const files = await listSafe(root);
  const snapshots = new Map();
  let totalRead = 0;
  async function trackedRead(name) {
    if (!files.includes(name)) throw new Error('Archivo fuera del inventario permitido');
    const content = await readSafe(root, name);
    totalRead += Buffer.byteLength(content);
    if (totalRead > 262144) throw new Error('Límite de lectura de 256 KiB alcanzado');
    snapshots.set(name, sha256(content));
    return content;
  }
  const base = { schemaVersion: 1, provider: options.offline ? 'offline' : 'gemini', executionMode: options.offline ? 'offline' : options.request ? 'mocked-provider' : 'live-provider', createdAt: new Date().toISOString(), projectRoot: root, status: 'needs-input', summary: '', questions: [], facts: {}, files: [], verification: { build: 'not-run', runtime: 'not-run', login: 'not-run', push: 'not-run' } };
  if (!files.includes('package.json')) return { ...base, status: 'unsupported', summary: 'Solo se admiten aplicaciones Node.js HTTP sencillas con package.json.' };
  const pkg = JSON.parse(await trackedRead('package.json'));
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  if (deps.some(x => databasePackages.has(x))) return { ...base, status: 'unsupported', summary: 'Esta aplicación declara una base de datos o persistencia fuera del alcance inicial.' };
  if (!pkg.scripts || typeof pkg.scripts.start !== 'string' || !pkg.scripts.start.trim()) return { ...base, summary: 'Falta scripts.start. Configura y comprueba cómo inicia tu aplicación antes de preparar Docker.', questions: ['¿Qué comando de inicio debe declararse en scripts.start?'] };
  if (!files.includes('package-lock.json')) return { ...base, summary: 'Falta package-lock.json para una instalación con npm ci.', questions: ['Genera y revisa package-lock.json con npm antes de continuar.'] };
  await trackedRead('package-lock.json');
  if (options.startCommand && options.startCommand !== 'npm start') throw new Error('El primer prototipo admite --start "npm start"; el comando real se configura en package.json');
  const sourcePorts = new Set();
  for (const name of files.filter(n => /\.(m?js|cjs|ts)$/.test(n)).slice(0, 12)) {
    try {
      const text = await trackedRead(name);
      for (const match of text.matchAll(/(?:\.listen\(\s*|process\.env\.PORT\s*(?:\|\||\?\?)\s*)(\d{2,5})\b/g)) sourcePorts.add(Number(match[1]));
    } catch (error) { if (error.message.includes('Límite de lectura')) throw error; }
  }
  const facts = { startCommand: 'npm start', port: options.port === undefined ? sourcePorts.size === 1 ? [...sourcePorts][0] : null : Number(options.port), healthPath: options.healthPath || '/' };
  const evidence = { startCommand: 'package.json scripts.start', port: options.port !== undefined ? 'confirmado por --port' : sourcePorts.size === 1 ? 'literal encontrado en fuente; verificar al ejecutar' : 'sin confirmar', healthPath: options.healthPath ? 'confirmado por --health-path' : 'ruta / elegida para el piloto; debe responder 2xx' };
  async function ask(field) {
    if (!Object.hasOwn(questions, field)) throw new Error('Pregunta fuera de los datos autorizados');
    if (facts[field] !== null && facts[field] !== undefined && facts[field] !== '') return { field, value: facts[field], source: evidence[field], alreadyKnown: true };
    for (let attempt = 0; attempt < 3; attempt++) {
      const hint = attempt ? field === 'port' ? ' Respuesta inválida: escribe solo un número entre 1 y 65535, por ejemplo 3000.' : ' Respuesta inválida: escribe una ruta existente que comience con /, por ejemplo /salud.' : '';
      const response = options.askUser ? await options.askUser(questions[field] + hint, field) : null;
      if (response === null || response === undefined || String(response).trim() === '') return { field, pending: true, question: questions[field] };
      const value = field === 'port' ? Number(response) : String(response).trim();
      try { validateFacts({ startCommand: 'npm start', port: field === 'port' ? value : facts.port || 1, healthPath: field === 'healthPath' ? value : facts.healthPath }); }
      catch { if (attempt === 2) throw new Error('No se pudo confirmar un valor válido para ' + field + '.'); continue; }
      facts[field] = value;
      evidence[field] = 'respuesta explícita del usuario';
      return { field, value: facts[field] };
    }
  }
  async function propose(args = {}) {
    if (args.port !== undefined && args.port !== facts.port) throw new Error('El puerto propuesto no coincide con una fuente o confirmación del usuario');
    if (args.healthPath !== undefined && args.healthPath !== facts.healthPath) throw new Error('La ruta HTTP propuesta requiere confirmación del usuario');
    validateFacts(facts);
    const generated = generateFiles(facts);
    const prepared = [];
    for (const file of generated) {
      const old = await readCurrent(root, file.path);
      prepared.push({ ...file, originalSha256: old === null ? null : sha256(old), change: old === null ? 'create' : old === file.content ? 'unchanged' : 'modify' });
    }
    return { ...base, status: 'ready', summary: typeof args.summary === 'string' ? args.summary.slice(0, 3000) : 'Configuración preparada con plantillas controladas. Falta construir, ejecutar y comprobar la imagen.', questions: [], facts, evidence, inputSha256: Object.fromEntries(snapshots), files: prepared };
  }
  if (options.offline) {
    if (!facts.port) await ask('port');
    if (!facts.port) return { ...base, facts, questions: [questions.port], summary: 'No se pudo confirmar un único puerto. Usa --port o responde a la pregunta.' };
    return propose({ summary: 'Modo offline determinista: configuración preparada sin llamada a IA. Las operaciones Docker siguen pendientes.' });
  }
  if (!facts.port && !options.askUser) return { ...base, facts, questions: [questions.port], summary: 'Confirma el puerto con --port antes de solicitar el análisis de IA no interactivo.' };
  const result = await runAgent({ context: { inventory: files, facts, evidence, scope: 'Node HTTP stateless, npm start, package-lock.json', generatedFiles: [...allowedOutputs] }, readFile: trackedRead, askUser: ask, propose, request: options.request, signal: options.signal });
  return { ...result.proposal, audit: result.audit, interactionId: result.interactionId };
}

export function validateProposal(proposal) {
  if (!proposal || proposal.schemaVersion !== 1 || proposal.status !== 'ready' || !['offline', 'gemini'].includes(proposal.provider)) throw new Error('Se requiere una propuesta lista de schemaVersion 1');
  validateFacts(proposal.facts);
  const expected = generateFiles(proposal.facts);
  if (!Array.isArray(proposal.files) || proposal.files.length !== expected.length) throw new Error('La propuesta debe contener exactamente los cinco archivos permitidos');
  const names = new Set();
  for (const item of proposal.files) {
    if (!item || !allowedOutputs.has(item.path) || names.has(item.path)) throw new Error('Destino no permitido o duplicado');
    names.add(item.path);
    const template = expected.find(x => x.path === item.path);
    if (item.content !== template.content) throw new Error('El contenido difiere de las plantillas controladas; se requiere generar una propuesta nueva');
    if (item.originalSha256 !== null && !/^[a-f0-9]{64}$/.test(item.originalSha256)) throw new Error('Huella del archivo original inválida');
  }
  if (!proposal.inputSha256 || typeof proposal.inputSha256 !== 'object' || !Object.hasOwn(proposal.inputSha256, 'package.json')) throw new Error('Faltan las huellas de las entradas');
  return proposal;
}

async function atomicWrite(file, content) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  await fs.writeFile(temporary, content, { flag: 'wx', mode: 0o600 });
  try { await fs.rename(temporary, file); } finally { await fs.rm(temporary, { force: true }); }
}
export async function saveProposal(folder, proposal) {
  const root = await canonicalRoot(folder);
  const state = await stateDirectory(root);
  const file = path.join(state, 'proposal.json');
  await atomicWrite(file, JSON.stringify(proposal, null, 2) + '\n');
  return file;
}

export async function applyProposal(folder, proposal, { approve = async () => false } = {}) {
  validateProposal(proposal);
  const root = await canonicalRoot(folder);
  if (proposal.projectRoot !== root) throw new Error('La propuesta pertenece a otra carpeta. Analiza esta carpeta de nuevo.');
  async function preflight() {
    for (const [name, hash] of Object.entries(proposal.inputSha256)) {
      if (sha256(await readSafe(root, name)) !== hash) throw new Error(`La entrada cambió desde el análisis: ${name}`);
    }
    const result = [];
    for (const item of proposal.files) {
      const full = await safePath(root, item.path, { output: true });
      const old = await readCurrent(root, item.path);
      if ((old === null ? null : sha256(old)) !== item.originalSha256) throw new Error(`El destino cambió desde el análisis: ${item.path}`);
      result.push({ ...item, full, old });
    }
    return result;
  }
  await preflight();
  if (!(await approve(proposal))) return { applied: false, reason: 'El usuario no autorizó cambios', files: [] };
  const plan = await preflight();
  const state = await stateDirectory(root);
  const runId = new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8);
  const backups = path.join(state, 'backup-' + runId);
  await fs.mkdir(backups);
  const written = [];
  try {
    for (const item of plan) {
      if (item.old === item.content) continue;
      await safePath(root, item.path, { output: true });
      if (item.old !== null) await fs.writeFile(path.join(backups, item.path.replaceAll('/', '__')), item.old, { flag: 'wx', mode: 0o600 });
      await fs.mkdir(path.dirname(item.full), { recursive: true });
      await safePath(root, item.path, { output: true });
      const current = await readCurrent(root, item.path);
      if ((current === null ? null : sha256(current)) !== item.originalSha256) throw new Error(`El destino cambió durante la aplicación: ${item.path}`);
      await atomicWrite(item.full, item.content);
      written.push(item);
    }
  } catch (error) {
    const rollbackErrors = [];
    for (const item of written.reverse()) {
      try {
        await safePath(root, item.path, { output: true });
        if (sha256(await readCurrent(root, item.path)) !== sha256(item.content)) throw new Error('Se detectó una edición concurrente; no se reemplaza');
        if (item.old === null) await fs.unlink(item.full); else await atomicWrite(item.full, item.old);
      } catch { rollbackErrors.push(item.path); }
    }
    await atomicWrite(path.join(state, 'apply-' + runId + '.json'), JSON.stringify({ applied: false, error: error.message, rollbackErrors }, null, 2));
    throw new Error(`${error.message}${rollbackErrors.length ? '; revisar respaldos: restauración incompleta' : '; cambios revertidos'}`);
  }
  const result = { applied: true, runId, provider: proposal.provider, executionMode: proposal.executionMode, files: written.map(x => x.path), backupDirectory: backups, verification: proposal.verification };
  await atomicWrite(path.join(state, 'apply-' + runId + '.json'), JSON.stringify(result, null, 2) + '\n');
  return result;
}

export function proposalDiff(proposal, originals = {}) {
  return proposal.files.map(file => {
    const original = originals[file.path];
    const before = original === undefined ? '(original no cargado; aplicar volverá a comprobar su huella)' : original === null ? '(archivo nuevo)' : containsSensitive(original) ? '(contenido original omitido: posible credencial)' : original.split('\n').map(line => '-' + line).join('\n');
    return `--- ANTES: ${file.path} (${file.originalSha256 ? 'SHA-256: ' + file.originalSha256 : 'archivo nuevo'})\n${before}\n+++ DESPUÉS: ${file.path}\n${file.content.split('\n').map(line => '+' + line).join('\n')}`;
  }).join('\n\n');
}
export async function reviewProposal(folder, proposal) {
  validateProposal(proposal);
  const root = await canonicalRoot(folder);
  if (proposal.projectRoot !== root) throw new Error('La propuesta pertenece a otra carpeta');
  const originals = {};
  for (const file of proposal.files) originals[file.path] = await readCurrent(root, file.path);
  return proposalDiff(proposal, originals);
}
