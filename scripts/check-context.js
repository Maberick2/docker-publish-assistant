import { mkdtemp, mkdir, copyFile, writeFile, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generateFiles } from '../src/templates.js';

const fixturePrefix = 'docker-context-isolation-';

function docker(args, timeout = 30000) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout, maxBuffer: 20 * 1024 * 1024, shell: false, windowsHide: true });
  if (result.error || result.status !== 0) {
    const error = new Error(`Docker no completó ${args[0]}: ${result.error?.message ?? result.stderr?.trim() ?? `código ${result.status}`}`);
    error.dockerStatus = result.status;
    throw error;
  }
  return result.stdout;
}

/** Real Docker integration: filename exclusion is checked inside an actual image. */
export async function checkContext({ output = 'evidence/context-isolation.json' } = {}) {
  const runId = randomUUID();
  const image = `docker-assistant-context-check:${runId}`;
  const container = `docker-assistant-context-check-${runId}`;
  const tempParent = await realpath(tmpdir());
  const fixture = await mkdtemp(join(tempParent, fixturePrefix));
  const report = {
    schemaVersion: 1, test: 'docker-context-isolation', observedAt: new Date().toISOString(),
    provider: 'real-docker', imageTag: image, platform: 'linux/amd64',
    fictionalCanaries: ['credentials.json', 'id_rsa', 'nested/.env'],
    requiredFiles: ['package.json', 'server.js'], passed: false,
    scope: 'Exclusión de tres nombres conocidos en una imagen real; no detecta secretos con nombres arbitrarios.',
  };
  let imageBuilt = false;
  try {
    const example = new URL('../examples/node-http/', import.meta.url);
    for (const file of ['package.json', 'package-lock.json', 'server.js']) {
      await copyFile(fileURLToPath(new URL(file, example)), join(fixture, file));
    }
    await mkdir(join(fixture, 'nested'));
    await writeFile(join(fixture, 'credentials.json'), '{"fictionalCanary":"NOT_A_REAL_CREDENTIAL"}\n');
    await writeFile(join(fixture, 'id_rsa'), 'FICTIONAL_CANARY_NOT_A_PRIVATE_KEY\n');
    await writeFile(join(fixture, 'nested/.env'), 'FICTIONAL_CANARY=NOT_A_REAL_SECRET\n');
    const generated = generateFiles({ port: 3000, startCommand: 'npm start', healthPath: '/salud' });
    for (const name of ['Dockerfile', '.dockerignore']) {
      const file = generated.find(entry => entry.path === name);
      if (!file) throw new Error(`La generación no produjo ${name}.`);
      await writeFile(join(fixture, name), file.content);
    }
    report.inputs = {};
    for (const file of [...report.fictionalCanaries, ...report.requiredFiles]) {
      report.inputs[file] = (await readFile(join(fixture, file))).length > 0;
    }
    report.dockerVersion = docker(['version', '--format', '{{.Server.Version}}']).trim();
    docker(['build', '--platform', 'linux/amd64', '-t', image, fixture], 300000);
    imageBuilt = true;
    report.imageId = docker(['image', 'inspect', image, '--format', '{{.Id}}']).trim();
    const probe = `const fs = require('node:fs');
const candidates = ['credentials.json','id_rsa','nested/.env','package.json','server.js'];
const present = Object.fromEntries(candidates.map(name => [name, fs.existsSync('/app/' + name)]));
console.log(JSON.stringify(present));`;
    const result = docker(['run', '--rm', '--name', container, '--platform', 'linux/amd64', '--entrypoint', 'node', image, '-e', probe]);
    report.imageContents = JSON.parse(result.trim());
    report.passed = report.fictionalCanaries.every(file => report.imageContents[file] === false)
      && report.requiredFiles.every(file => report.imageContents[file] === true);
    if (!report.passed) throw new Error('La imagen contiene un canario excluido o perdió archivos necesarios.');
  } catch (error) {
    report.error = error.message;
    report.passed = false;
  } finally {
    // A timed-out run can leave this explicitly named container behind.
    const removeContainer = spawnSync('docker', ['rm', '-f', container], { encoding: 'utf8', timeout: 30000, shell: false, windowsHide: true });
    report.cleanup = { containerRemovedOrAlreadyAbsent: removeContainer.status === 0 || /No such container/i.test(removeContainer.stderr ?? '') };
    if (imageBuilt) {
      try { docker(['image', 'rm', image]); report.cleanup.imageRemoved = true; }
      catch (error) { report.cleanup.imageRemoved = false; report.cleanup.imageError = error.message; }
    }
    // Resolve both paths and verify the exact generated leaf before recursive removal.
    const absoluteFixture = await realpath(fixture);
    if (dirname(absoluteFixture) !== tempParent || !basename(absoluteFixture).startsWith(fixturePrefix)) {
      report.cleanup.fixtureRemoved = false;
      report.error = 'El directorio temporal no superó la comprobación previa a su limpieza.';
      report.passed = false;
    } else {
      await rm(absoluteFixture, { recursive: true, force: true });
      report.cleanup.fixtureRemoved = true;
    }
    if (!report.cleanup.containerRemovedOrAlreadyAbsent || report.cleanup.imageRemoved === false) report.passed = false;
    const target = resolve(output);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, JSON.stringify(report, null, 2) + '\n');
  }
  return report;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const report = await checkContext();
    console.log(JSON.stringify({ test: report.test, passed: report.passed, imageContents: report.imageContents, evidence: 'evidence/context-isolation.json', error: report.error }));
    if (!report.passed) process.exitCode = 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
