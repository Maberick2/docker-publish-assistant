import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { resolve } from 'node:path';
import { stdin, stdout } from 'node:process';
import { canonicalRoot, readSafe } from './paths.js';
import { analyzeProject, saveProposal, reviewProposal, applyProposal } from './core.js';
import { buildAndRun } from './runtime.js';
import { credentialStore, DEFAULT_GEMINI_MODEL } from './credentials.js';

const yes = value => /^(s|si|sí)$/i.test(value.trim());
async function askValid(ask, log, question, valid, hint) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const value = (await ask(question)).trim();
    if (valid(value)) return value;
    log(hint);
  }
  throw new Error('No se pudo confirmar la configuración. ' + hint);
}
async function chooseProject(ask, log) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const folder = await canonicalRoot(projectPath(await ask('Carpeta de tu aplicación: ')));
      const pkg = JSON.parse(await readSafe(folder, 'package.json'));
      if (!pkg.scripts?.start || typeof pkg.scripts.start !== 'string' || !pkg.scripts.start.trim()) throw new Error('La aplicación necesita un comando start en package.json.');
      await readSafe(folder, 'package-lock.json');
      return folder;
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code) && !(error instanceof SyntaxError) && !error.message.startsWith('Indica la carpeta')) throw error;
      log('No pude abrir una aplicación válida en esa ruta. Elige la carpeta que contiene package.json y package-lock.json; no un archivo ni un enlace de GitHub.');
      if (attempt === 2) throw new Error('No se seleccionó una aplicación válida. Vuelve a abrir el asistente cuando tengas su carpeta.');
    }
  }
}

export async function configureCredentials({ ask, log = console.log, credentials = credentialStore } = {}) {
  log('Configurar Gemini para este usuario de Windows. La clave se guardará cifrada fuera del proyecto.');
  const apiKey = (await ask('Nueva clave de Gemini (oculta): ', { secret: true })).trim();
  const model = (await ask(`Modelo [${DEFAULT_GEMINI_MODEL}]: `)).trim() || DEFAULT_GEMINI_MODEL;
  await credentials.save({ apiKey, model });
  log('Configuración guardada. Ya puedes abrir el asistente sin volver a introducir la clave.');
  return 0;
}
export function projectPath(value) {
  const trimmed = value.trim();
  const unquoted = /^(".*"|'.*')$/.test(trimmed) ? trimmed.slice(1, -1) : trimmed;
  if (!unquoted || unquoted.includes('\0')) throw new Error('Indica la carpeta donde está tu aplicación.');
  return resolve(unquoted);
}

export async function runWizard({
  ask, log = console.log, env = process.env, analyze = analyzeProject,
  apply = applyProposal, save = saveProposal, review = reviewProposal,
  run = buildAndRun, signal, credentials = credentialStore,
} = {}) {
  const oldKey = env.GEMINI_API_KEY, oldModel = env.GEMINI_MODEL;
  try {
    log('\nASISTENTE DOCKER\nPrepara y prueba una aplicación Node.js HTTP sencilla.\nPuedes pegar la ruta de su carpeta; no necesitas copiarla al asistente.');
    const folder = await chooseProject(ask, log);
    const mode = (await ask('1. Analizar con Gemini\n2. Practicar sin IA (offline)\nElige [1]: ')).trim() || '1';
    if (!['1', '2'].includes(mode)) throw new Error('Selecciona 1 o 2.');
    let offline = mode === '2';
    if (!offline) {
      if (!env.GEMINI_API_KEY) {
        const saved = await credentials.load();
        if (saved) {
          env.GEMINI_API_KEY = saved.apiKey;
          env.GEMINI_MODEL ||= saved.model;
          log('Configuración guardada de Gemini cargada automáticamente.');
        }
      }
      env.GEMINI_MODEL ||= DEFAULT_GEMINI_MODEL;
      if (!env.GEMINI_API_KEY) {
        env.GEMINI_API_KEY = (await ask('Clave de Gemini (oculta): ', { secret: true })).trim();
        if (env.GEMINI_API_KEY && credentials.supported) {
          const remember = (await ask('¿Recordar la clave de forma protegida en este equipo? [S/n]: ')).trim();
          if (!remember || yes(remember)) {
            await credentials.save({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL });
            log('Clave guardada de forma protegida para las próximas sesiones.');
          }
        }
      }
      if (!env.GEMINI_API_KEY) throw new Error('No se indicó la clave de Gemini.');
      log('Modelo de Gemini: ' + env.GEMINI_MODEL);
    }
    const port = await askValid(ask, log, 'Puerto: escribe solo el número, por ejemplo 3000 (Enter para detectarlo): ',
      value => value === '' || /^\d+$/.test(value) && +value >= 1 && +value <= 65535,
      'El puerto debe ser un número entre 1 y 65535, por ejemplo 3000. No escribas una dirección web ni «sí».');
    log('La ruta de comprobación debe existir en tu aplicación; no crea una página nueva. En el ejemplo de tareas puedes usar /salud o /.');
    const healthPath = await askValid(ask, log, 'Ruta existente para comprobar la aplicación [/]: ',
      value => value === '' || /^\/[A-Za-z0-9/_-]*$/.test(value) && value.length <= 100,
      'Escribe una ruta que comience con /, por ejemplo /salud, o pulsa Enter para usar la página principal /.') || '/';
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
        if (['zero', 'daily'].includes(error.quotaKind)) {
          const decision = (await ask('1. Continuar en práctica OFFLINE, sin IA\n2. Salir y revisar las cuotas de Gemini\nElige [2]: ')).trim() || '2';
          if (decision === '2') return 2;
          if (decision !== '1') throw new Error('Opción no válida.');
          offline = true; continue;
        }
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
    for (const file of proposal.files) log(`• ${file.path} — ${{ create: 'crear', modify: 'modificar', unchanged: 'sin cambios' }[file.change] || file.change}: ${file.reason}`);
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

export async function startWizard({ configureOnly = false } = {}) {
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
  try { return await (configureOnly ? configureCredentials({ ask }) : runWizard({ ask, signal: controller.signal })); }
  catch (error) {
    if (controller.signal.aborted) { console.log('\nPrueba cancelada.'); return 130; }
    throw error;
  } finally {
    terminal.close(); process.removeListener('SIGINT', cancel); output.end();
  }
}
