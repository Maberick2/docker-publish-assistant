import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { analyzeProject, applyProposal, validateProposal, saveProposal, reviewProposal } from '../src/core.js';
import { canonicalRoot, readSafe, safePath, listSafe } from '../src/paths.js';
import { runAgent, createInteraction, explainReport } from '../src/gemini.js';

let folder;
beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'docker-assistant-test-'));
  await fs.writeFile(path.join(folder, 'package.json'), JSON.stringify({ name: 'test-app', scripts: { start: 'node server.js' } }));
  await fs.writeFile(path.join(folder, 'package-lock.json'), JSON.stringify({ name: 'test-app', lockfileVersion: 3, packages: { '': { name: 'test-app' } } }));
  await fs.writeFile(path.join(folder, 'server.js'), 'import http from "node:http"; const port=process.env.PORT || 3000; http.createServer().listen(port);');
  folder = await canonicalRoot(folder);
});
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(folder, { recursive: true, force: true }); });
const offline = () => analyzeProject(folder, { offline: true, healthPath: '/salud' });

describe('preparación y confirmación', () => {
  test('prepara cinco archivos sin escribirlos ni afirmar que Docker pasó', async () => {
    const proposal = await offline();
    expect(proposal.status).toBe('ready');
    expect(proposal.provider).toBe('offline');
    expect(proposal.facts.port).toBe(3000);
    expect(proposal.files).toHaveLength(5);
    expect(proposal.verification.build).toBe('not-run');
    await expect(fs.stat(path.join(folder, 'Dockerfile'))).rejects.toThrow();
    expect(validateProposal(proposal)).toBe(proposal);
  });
  test('no aplica sin autorización y aplica con autorización explícita', async () => {
    const proposal = await offline();
    expect((await applyProposal(folder, proposal)).applied).toBe(false);
    expect((await applyProposal(folder, proposal, { approve: async () => true })).applied).toBe(true);
    expect(await fs.readFile(path.join(folder, 'Dockerfile'), 'utf8')).toContain('USER node');
  });
  test('conserva respaldo de archivo existente al reemplazarlo', async () => {
    await fs.writeFile(path.join(folder, 'Dockerfile'), 'FROM original\n');
    const p = await offline();
    expect(p.files.find(x => x.path === 'Dockerfile').change).toBe('modify');
    const comparison = await reviewProposal(folder, p);
    expect(comparison).toContain('-FROM original');
    expect(comparison).toContain('+FROM node:24-alpine');
    const result = await applyProposal(folder, p, { approve: async () => true });
    expect(await fs.readFile(path.join(result.backupDirectory, 'Dockerfile'), 'utf8')).toBe('FROM original\n');
  });
  test('rechaza una edición del destino posterior al análisis sin tocarla', async () => {
    const p = await offline();
    await fs.writeFile(path.join(folder, 'Dockerfile'), 'cambio del usuario');
    await expect(applyProposal(folder, p, { approve: async () => true })).rejects.toThrow('destino cambió');
    expect(await fs.readFile(path.join(folder, 'Dockerfile'), 'utf8')).toBe('cambio del usuario');
  });
  test('rechaza entradas que cambiaron después del análisis', async () => {
    const p = await offline();
    await fs.writeFile(path.join(folder, 'server.js'), 'otra aplicación');
    await expect(applyProposal(folder, p, { approve: async () => true })).rejects.toThrow('entrada cambió');
  });
  test('comprueba de nuevo después de mostrar la aprobación', async () => {
    const p = await offline();
    await expect(applyProposal(folder, p, { approve: async () => { await fs.writeFile(path.join(folder, '.dockerignore'), 'editado'); return true; } })).rejects.toThrow('destino cambió');
  });
  test('guarda una propuesta inspeccionable', async () => {
    const p = await offline();
    expect(JSON.parse(await fs.readFile(await saveProposal(folder, p), 'utf8')).provider).toBe('offline');
  });
  test('revierte archivos escritos si una operación posterior falla', async () => {
    await fs.writeFile(path.join(folder, 'Dockerfile'), 'FROM original\n');
    const p = await offline();
    const rename = fs.rename.bind(fs);
    let failed = false;
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (!failed && to === path.join(folder, '.dockerignore')) { failed = true; throw new Error('Fallo de escritura controlado'); }
      return rename(from, to);
    });
    await expect(applyProposal(folder, p, { approve: async () => true })).rejects.toThrow('cambios revertidos');
    expect(await fs.readFile(path.join(folder, 'Dockerfile'), 'utf8')).toBe('FROM original\n');
    await expect(fs.stat(path.join(folder, '.dockerignore'))).rejects.toThrow();
    const logFile = (await fs.readdir(path.join(folder, '.docker-assistant'))).find(x => x.startsWith('apply-'));
    expect(JSON.parse(await fs.readFile(path.join(folder, '.docker-assistant', logFile), 'utf8')).applied).toBe(false);
  });
});

describe('datos faltantes y alcance', () => {
  test('no vuelve a preguntar datos que ya conoce aunque el modelo lo solicite', async () => {
    const askUser = vi.fn(() => { throw new Error('Pregunta duplicada'); });
    let calls = 0;
    const p = await analyzeProject(folder, { port: 3000, healthPath: '/salud', askUser, request: async body => {
      expect(body.generation_config.tool_choice).toBe('any');
      if (calls++ === 0) return { id: 'known', steps: [
        { type: 'function_call', id: 'port', name: 'ask_user', arguments: { field: 'port' } },
        { type: 'function_call', id: 'path', name: 'ask_user', arguments: { field: 'healthPath' } },
      ] };
      return { id: 'proposal', steps: [{ type: 'function_call', id: 'files', name: 'propose_files', arguments: { summary: 'Configuración propuesta', port: 3000, healthPath: '/salud' } }] };
    } });
    expect(p.status).toBe('ready'); expect(askUser).not.toHaveBeenCalled();
    expect(p.facts).toMatchObject({ port: 3000, healthPath: '/salud' });
  });
  test('explica y permite corregir un puerto inválido antes de aceptarlo', async () => {
    await fs.writeFile(path.join(folder, 'server.js'), 'server.listen(process.env.PORT)');
    const responses = ['si', 'http://127.0.0.1:45179/', '3000']; const prompts = [];
    const p = await analyzeProject(folder, { offline: true, healthPath: '/salud', askUser: async question => { prompts.push(question); return responses.shift(); } });
    expect(p.facts.port).toBe(3000); expect(prompts).toHaveLength(3);
    expect(prompts[1]).toContain('escribe solo un número');
  });
  test('pregunta cuando el puerto no puede confirmarse', async () => {
    await fs.writeFile(path.join(folder, 'server.js'), 'server.listen(process.env.PORT)');
    const p = await offline();
    expect(p.status).toBe('needs-input'); expect(p.files).toEqual([]);
    expect((await analyzeProject(folder, { offline: true, askUser: async () => '8080' })).facts.port).toBe(8080);
  });
  test('no inventa puerto cuando dos fuentes discrepan', async () => {
    await fs.writeFile(path.join(folder, 'otro.js'), 'server.listen(8080)');
    expect((await offline()).status).toBe('needs-input');
  });
  test('señala falta de script de inicio', async () => {
    await fs.writeFile(path.join(folder, 'package.json'), '{}');
    expect((await offline()).status).toBe('needs-input');
  });
  test('rechaza dependencia de base de datos del alcance inicial', async () => {
    await fs.writeFile(path.join(folder, 'package.json'), JSON.stringify({ scripts: { start: 'node server.js' }, dependencies: { pg: '*' } }));
    expect((await offline()).status).toBe('unsupported');
  });
  test('requiere lockfile y rechaza puerto o ruta inseguros', async () => {
    await expect(analyzeProject(folder, { offline: true, port: '3000; echo secret' })).rejects.toThrow('Puerto inválido');
    await expect(analyzeProject(folder, { offline: true, healthPath: '/x;cat' })).rejects.toThrow('Ruta HTTP inválida');
    await fs.rm(path.join(folder, 'package-lock.json'));
    expect((await offline()).status).toBe('needs-input');
  });
});

describe('límites de lectura y escritura', () => {
  test.each(['../secret.txt', '/etc/passwd', 'C:/secret.txt', '.env', 'node_modules/lib/index.js', '.git/config', 'id_rsa', 'private.key', 'a/../../x'])('bloquea %s', async input => {
    await expect(readSafe(folder, input)).rejects.toThrow();
  });
  test('no inventaría archivos ocultos o secretos', async () => {
    await fs.writeFile(path.join(folder, '.env'), 'GEMINI_API_KEY=secreto');
    expect(await listSafe(folder)).not.toContain('.env');
    await fs.writeFile(path.join(folder, 'config.json'), '{"api_key":"literal-privado-123456"}');
    await expect(readSafe(folder, 'config.json')).rejects.toThrow('credencial');
    await fs.writeFile(path.join(folder, 'config.json'), '{"password": "literal-privado-123456"}');
    await expect(readSafe(folder, 'config.json')).rejects.toThrow('credencial');
    await fs.writeFile(path.join(folder, 'config.json'), '{"example": "dckr_pat_1234567890abcdefghijkl"}');
    await expect(readSafe(folder, 'config.json')).rejects.toThrow('credencial');
  });
  test('rechaza enlaces simbólicos en lectura y en padres de salida', async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'docker-outside-'));
    try {
      await fs.symlink(outside, path.join(folder, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
      await expect(safePath(folder, 'escape/file.js')).rejects.toThrow('simbólicos');
      await fs.symlink(outside, path.join(folder, '.github'), process.platform === 'win32' ? 'junction' : 'dir');
      await expect(offline()).rejects.toThrow('simbólicos');
    } finally { await fs.rm(outside, { recursive: true, force: true }); }
  });
  test('rechaza propuestas con archivos o contenido arbitrario', async () => {
    const p = await offline();
    const changed = structuredClone(p); changed.files[0].content += '\nRUN echo malicious\n';
    expect(() => validateProposal(changed)).toThrow('plantillas');
    changed.files[0].path = '../escape'; expect(() => validateProposal(changed)).toThrow('Destino');
  });
  test('rechaza propuestas preparadas para otra carpeta', async () => {
    const p = await offline(); p.projectRoot += '-otra';
    await expect(applyProposal(folder, p)).rejects.toThrow('otra carpeta');
  });
});

describe('bucle real de herramientas con transporte simulado', () => {
  test('el modelo lee un archivo y propone usando resultados de la herramienta', async () => {
    const requests = [];
    const request = async body => {
      requests.push(body);
      return requests.length === 1
        ? { id: 'turn-one', steps: [{ type: 'function_call', name: 'read_file', id: 'call-one', arguments: { path: 'package.json' } }] }
        : { id: 'turn-two', steps: [{ type: 'function_call', name: 'propose_files', id: 'call-two', arguments: { summary: 'Propuesta del proveedor simulado para pruebas', port: 3000, healthPath: '/salud' } }] };
    };
    const p = await analyzeProject(folder, { healthPath: '/salud', request });
    expect(p.provider).toBe('gemini');
    expect(p.executionMode).toBe('mocked-provider');
    expect(p.audit.map(x => x.tool)).toEqual(['read_file', 'propose_files']);
    expect(requests[1].previous_interaction_id).toBe('turn-one');
    expect(requests[1].input[0].type).toBe('function_result');
  });
  test('devuelve al modelo error de herramienta no autorizada y corta el bucle', async () => {
    const bodies = [];
    await expect(runAgent({ context: {}, readFile: async () => '', askUser: async () => '', propose: async () => ({}), maxTurns: 2, request: async body => { bodies.push(body); return { id: 'turn', steps: [{ type: 'function_call', id: 'bad', name: 'execute_shell', arguments: {} }] }; } })).rejects.toThrow('límite');
    expect(bodies[1].input[0].result[0].text).toContain('no autorizada');
  });
  test('no acepta una propuesta con puerto inventado por el modelo', async () => {
    await expect(analyzeProject(folder, { request: async () => ({ id: 'x', steps: [{ type: 'function_call', id: 'x', name: 'propose_files', arguments: { port: 9999, healthPath: '/', summary: 'supuesto' } }] }) })).rejects.toThrow('límite');
  });
  test('rechaza salida sin herramientas y errores HTTP sin exponer cuerpo sensible', async () => {
    await expect(analyzeProject(folder, { request: async () => ({ steps: [{ type: 'text', text: 'Ya funciona todo' }] }) })).rejects.toThrow('sin una propuesta');
    await expect(createInteraction({ input: 'x' }, { apiKey: 'test', model: 'test-model', fetchImpl: async () => ({ ok: false, status: 429 }) })).rejects.toThrow('HTTP 429');
  });
  test('explica un informe depurando credenciales', async () => {
    let body;
    const result = await explainReport({ status: 'failed', token: 'private-value', nested: { password: 'another-private' } }, { apiKey: 'test', model: 'test-model', fetchImpl: async (_url, opts) => { body = JSON.parse(opts.body); return { ok: true, json: async () => ({ steps: [{ type: 'text', text: 'Fallo observado; causa pendiente' }] }) }; } });
    expect(result).toContain('pendiente'); expect(body.input).not.toContain('private-value'); expect(body.input).not.toContain('another-private');
  });
});


test('bloquea claves de autorización Gemini en texto sin etiqueta', async () => {
  await fs.writeFile(path.join(folder, 'notes.md'), 'AQ.' + 'synthetic_not_a_real_credential_'.repeat(2));
  await expect(readSafe(folder, 'notes.md')).rejects.toThrow('credencial');
});
