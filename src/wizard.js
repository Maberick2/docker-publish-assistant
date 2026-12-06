import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { resolve } from 'node:path';
import { stdin, stdout } from 'node:process';
import { canonicalRoot, readSafe } from './paths.js';
import { analyzeProject, saveProposal, reviewProposal, applyProposal } from './core.js';
import { buildAndRun } from './runtime.js';

const yes = value => /^(s|si|sí)$/i.test(value.trim());
export function projectPath(value) {
  const trimmed = value.trim();
  const unquoted = /^(".*"|'.*')$/.test(trimmed) ? trimmed.slice(1, -1) : trimmed;
  if (!unquoted || unquoted.includes('\0')) throw new Error('Indica la carpeta donde está tu aplicación.');
  return resolve(unquoted);
}

export async function runWizard({
  ask, log = console.log, env = process.env, analyze = analyzeProject,
  apply = applyProposal, save = saveProposal, review = reviewProposal,
  run = buildAndRun, signal,
} = {}) {
  const oldKey = env.GEMINI_API_KEY, oldModel = env.GEMINI_MODEL;
  try {
    log('\nASISTENTE DOCKER\nPrepara y prueba una aplicación Node.js HTTP sencilla.\nPuedes pegar la ruta de su carpeta; no necesitas copiarla al asistente.');
    const folder = await canonicalRoot(projectPath(await ask('Carpeta de tu aplicación: ')));
    const pkg = JSON.parse(await readSafe(folder, 'package.json'));
    if (!pkg.scripts?.start || typeof pkg.scripts.start !== 'string') throw new Error('La aplicación necesita un comando start en package.json.');
    await readSafe(folder, 'package-lock.json');
    const mode = (await ask('1. Analizar con Gemini\n2. Practicar sin IA (offline)\nElige [1]: ')).trim() || '1';
    if (!['1', '2'].includes(mode)) throw new Error('Selecciona 1 o 2.');
    let offline = mode === '2';
    if (!offline) {
      env.GEMINI_MODEL ||= 'gemini-4-hydrogen';
      if (!env.GEMINI_API_KEY) env.GEMINI_API_KEY = (await ask('Clave de Gemini (oculta; solo para esta sesión): ', { secret: true })).trim();
      if (!env.GEMINI_API_KEY) throw new Error('No se indicó la clave de Gemini.');
    }
    const port = (await ask('Puerto de la aplicación (Enter para detectarlo): ')).trim();
    const healthPath = (await ask('Ruta para comprobar que responde [/]: ')).trim() || '/';
    let proposal;
    for (let attempt = 0; attempt < 3; attempt++) {
      signal?.throwIfAborted();
      log(offline ? 'Preparando una propuesta OFFLINE, sin usar IA…' : 'Gemini está analizando la aplicación…');
      try {
        proposal = await analyze(folder, { offline, ...(port ? { port } : {}), healthPath, askUser: question => ask(question + ' '), signal });
        break;
      } catch (error) {
        if (offline || !/HTTP (?:429|500|502|503|504)|timeout|timed out/i.test(error.message) || attempt === 2) throw error;
        log(error.message + '\nNo se han aplicado archivos.');
        const option = (await ask('1. Reintentar con Gemini\n2. Continuar en práctica OFFLINE, sin IA\n3. Salir\nElige [3]: ')).trim() || '3';
        if (option === '3') return 2;
        if (!['1', '2'].includes(option)) throw new Error('Opción no válida.');
        offline = option === '2';
      }
    }
    log(proposal.summary);
    if (proposal.status !== 'ready') {
      for (const question of proposal.questions || []) log(question);
      log('El proyecto aún no está preparado. No se modificaron sus archivos.');
      return 2;
    }
    const proposalFile = await save(folder, proposal);
    log(`\nModo del análisis: ${proposal.executionMode}\nPropuesta guardada: ${proposalFile}`);
    for (const file of proposal.files) log(`• ${file.path} — ${file.change}: ${file.reason}`);
    if (yes(await ask('¿Mostrar el contenido completo de los cambios? [s/N]: '))) log(await review(folder, proposal));
    if (!yes(await ask('¿Autorizar que se apliquen estos archivos a tu proyecto? [s/N]: '))) {
      log('No se aplicó la propuesta. Puedes revisarla en el archivo indicado.'); return 0;
    }
    signal?.throwIfAborted();
    const result = await apply(folder, proposal, { approve: async () => true });
    if (!result.applied) throw new Error('No se aplicaron los archivos.');
    log('Archivos aplicados. Los originales modificados cuentan con respaldo.');
    const build = (await ask('¿Construir la imagen y probarla con Docker ahora? [S/n]: ')).trim();
    if (build && !yes(build)) { log('Archivos preparados; construcción y ejecución pendientes.'); return 0; }
    await run(folder, proposal, { log, signal, waitForClose: async () => {
      await ask('Abre el enlace para ver tu aplicación. Pulsa Enter cuando quieras detener la prueba: ');
    } });
    log('Prueba terminada. Tu código y los archivos preparados se conservan.\nPara publicar, usa los workflows CI y CD separados del repositorio de tu aplicación.');
    return 0;
  } finally {
    if (oldKey === undefined) delete env.GEMINI_API_KEY; else env.GEMINI_API_KEY = oldKey;
    if (oldModel === undefined) delete env.GEMINI_MODEL; else env.GEMINI_MODEL = oldModel;
  }
}

export async function startWizard() {
  if (!stdin.isTTY) throw new Error('El asistente guiado necesita una terminal interactiva. Abre la carpeta del asistente en una terminal y ejecuta npm start.');
  let hidden = false;
  const output = new Writable({ write(chunk, encoding, callback) { if (!hidden) stdout.write(chunk, encoding); callback(); } });
  const terminal = createInterface({ input: stdin, output, terminal: true });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  terminal.on('SIGINT', cancel); terminal.on('close', cancel); process.once('SIGINT', cancel);
  const ask = async (question, { secret = false } = {}) => {
    const pending = terminal.question(question, { signal: controller.signal });
    hidden = secret;
    try { return await pending; }
    finally { hidden = false; if (secret) stdout.write('\n'); }
  };
  try { return await runWizard({ ask, signal: controller.signal }); }
  catch (error) {
    if (controller.signal.aborted) { console.log('\nPrueba cancelada.'); return 130; }
    throw error;
  } finally {
    terminal.close(); process.removeListener('SIGINT', cancel); output.end();
  }
}
