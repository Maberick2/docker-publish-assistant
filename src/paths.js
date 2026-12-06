import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const allowedOutputs = new Set(['Dockerfile', '.dockerignore', 'compose.yaml', '.github/workflows/ci.yml', '.github/workflows/cd.yml']);
export const sha256 = text => createHash('sha256').update(text).digest('hex');
const denied = /^(?:\.env(?:\..*)?|\.git|node_modules|\.docker-assistant|coverage|artifacts|test-results|id_rsa|id_ed25519|credentials(?:\..*)?)$/i;
const secretText = /-----BEGIN [\w ]*PRIVATE KEY-----|\bAQ\.[\w-]{30,}|\bAIza[\w-]{20,}|\bgh[pousr]_[\w]{20,}|\bgithub_pat_[\w]{20,}|\bdckr_pat_[\w-]{10,}|\bBearer\s+[\w.-]{16,}|(?:api[_-]?key|access[_-]?token|password|client[_-]?secret|token)["']?\s*[:=]\s*["'][^"'$\n]{8,}["']/i;
export const containsSensitive = text => secretText.test(text);
export function relativePath(name, { output = false } = {}) {
  if (typeof name !== 'string' || !name || name.includes('\\') || name.includes('\0') || path.posix.isAbsolute(name) || /^[A-Za-z]:/.test(name)) throw new Error('Ruta inválida');
  const parts = name.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || denied.test(p) || /[<>:"|?*]/.test(p))) throw new Error('Ruta no permitida');
  if (output && !allowedOutputs.has(name)) throw new Error('Archivo fuera de los destinos autorizados');
  if (!output && parts.some(p => p.startsWith('.') && !['.github', '.dockerignore'].includes(p))) throw new Error('Archivo oculto no autorizado');
  if (/\.(pem|key|pfx|p12|jks|sqlite|db)$/i.test(name)) throw new Error('Archivo sensible no autorizado');
  return name;
}
export async function canonicalRoot(folder) {
  const root = await fs.realpath(folder);
  if (!(await fs.stat(root)).isDirectory()) throw new Error('El proyecto debe ser una carpeta');
  return root;
}
export async function safePath(root, name, { output = false } = {}) {
  relativePath(name, { output });
  let current = root;
  for (const part of name.split('/')) {
    current = path.join(current, part);
    try {
      const st = await fs.lstat(current);
      if (st.isSymbolicLink()) throw new Error('Enlaces simbólicos no permitidos');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const rel = path.relative(root, current);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Ruta fuera de la carpeta elegida');
  return current;
}
export async function readSafe(root, name) {
  const full = await safePath(root, name);
  const st = await fs.stat(full);
  if (!st.isFile() || st.size > 65536) throw new Error('Se requiere un archivo de texto de hasta 64 KiB');
  const text = await fs.readFile(full, 'utf8');
  if (text.includes('\0') || secretText.test(text)) throw new Error('Archivo binario o con posible credencial: lectura bloqueada');
  return text;
}
export async function listSafe(root) {
  const found = [];
  async function visit(dir, prefix = '', depth = 0) {
    for (const item of await fs.readdir(dir, { withFileTypes: true })) {
      if (found.length >= 60) return;
      const name = prefix + item.name;
      try { relativePath(name); } catch { continue; }
      if (item.isSymbolicLink()) continue;
      if (item.isDirectory() && depth < 3) await visit(path.join(dir, item.name), name + '/', depth + 1);
      else if (item.isFile() && (/\.(m?js|cjs|ts|json|md|ya?ml)$/i.test(name) || allowedOutputs.has(name))) found.push(name);
    }
  }
  await visit(root);
  return found;
}
export async function readCurrent(root, name) {
  const full = await safePath(root, name, { output: true });
  try {
    const st = await fs.stat(full);
    if (!st.isFile() || st.size > 1000000) throw new Error('Destino existente inválido o demasiado grande');
    return await fs.readFile(full, 'utf8');
  } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

// Assistant state is private to the chosen project, never supplied to the model.
export async function stateDirectory(root) {
  const dir = path.join(root, '.docker-assistant');
  try { if ((await fs.lstat(dir)).isSymbolicLink()) throw new Error('Estado no puede ser un enlace simbólico'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  await fs.mkdir(dir, { recursive: true });
  return dir;
}
