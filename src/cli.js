#!/usr/bin/env node
import { promises as fs } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { pathToFileURL } from 'node:url';
import { analyzeProject, applyProposal, saveProposal, reviewProposal } from './core.js';
import { explainReport } from './gemini.js';
import { startWizard } from './wizard.js';
import { credentialStore } from './credentials.js';

function argumentsFor(args) {
  const positional = [], flags = {};
  const values = new Set(['--port', '--start', '--health-path', '--proposal', '--report', '--output']);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (values.has(arg)) {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Falta un valor para ${arg}`);
      flags[arg] = args[++i];
    } else if (['--offline', '--yes', '--help'].includes(arg)) flags[arg] = true;
    else if (arg.startsWith('--')) throw new Error(`Opción desconocida: ${arg}`);
    else positional.push(arg);
  }
  return { positional, flags };
}
export async function main(args = process.argv.slice(2)) {
  const { positional, flags } = argumentsFor(args);
  const [command, folder] = positional;
  if (command === 'config') return startWizard({ configureOnly: true });
  if (command === 'forget-key') {
    await credentialStore.remove(); console.log('Clave guardada eliminada de este equipo.'); return 0;
  }
  if ((!command && !flags['--help']) || command === 'wizard') return startWizard();
  if (flags['--help']) {
    console.log('Asistente Docker local\n\n  npm start / wizard: inicio guiado, preparación y prueba Docker\n  config: guardar o reemplazar la clave protegida\n  forget-key: eliminar la clave guardada\n  analyze <carpeta> [--offline] [--port 3000] [--health-path /salud] [--start "npm start"]\n  apply <carpeta> --proposal <archivo.json> [--yes]\n  explain --report <informe.json> [--output <archivo.txt>]\n\nGemini: usa config para guardar la clave en Windows o configura GEMINI_API_KEY y GEMINI_MODEL en el entorno. --offline no utiliza IA.\nanalyze y apply no construyen imágenes. El inicio guiado puede construir y ejecutar con aprobación; la publicación se realiza en CD.');
    return 0;
  }
  let terminal;
  async function ask(question) {
    if (!stdin.isTTY) return null;
    terminal ||= createInterface({ input: stdin, output: stdout });
    return terminal.question(question + ' ');
  }
  try {
    if (command === 'analyze') {
      if (!folder) throw new Error('Indica la carpeta de la aplicación');
      const proposal = await analyzeProject(folder, { offline: Boolean(flags['--offline']), port: flags['--port'], startCommand: flags['--start'], healthPath: flags['--health-path'], askUser: stdin.isTTY ? ask : undefined });
      const destination = await saveProposal(folder, proposal);
      console.log(JSON.stringify({ status: proposal.status, provider: proposal.provider, executionMode: proposal.executionMode, summary: proposal.summary, questions: proposal.questions, facts: proposal.facts, proposal: destination, verification: proposal.verification }, null, 2));
      if (proposal.files.length) console.log('\nComparación ANTES / DESPUÉS (todavía no aplicada):\n' + await reviewProposal(folder, proposal));
      return proposal.status === 'ready' ? 0 : 2;
    }
    if (command === 'apply') {
      if (!folder || !flags['--proposal']) throw new Error('Indica carpeta y --proposal');
      const proposal = JSON.parse(await fs.readFile(flags['--proposal'], 'utf8'));
      console.log(await reviewProposal(folder, proposal));
      const result = await applyProposal(folder, proposal, { approve: async () => flags['--yes'] === true || (await ask('¿Autorizar los cambios mostrados? Escribe APLICAR para confirmar:')) === 'APLICAR' });
      console.log(JSON.stringify(result, null, 2));
      return result.applied ? 0 : 2;
    }
    if (command === 'explain') {
      if (!flags['--report']) throw new Error('Indica --report');
      const report = JSON.parse(await fs.readFile(flags['--report'], 'utf8'));
      const text = await explainReport(report);
      if (flags['--output']) await fs.writeFile(flags['--output'], text + '\n');
      console.log(text);
      return 0;
    }
    throw new Error('Comando desconocido. Usa --help');
  } finally { terminal?.close(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(code => { process.exitCode = code; }).catch(error => { console.error('Error: ' + error.message); process.exitCode = 1; });
}
