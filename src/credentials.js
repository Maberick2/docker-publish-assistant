import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, rename, rm, lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.1-flash-lite';

// DPAPI CurrentUser: the credential is usable by this Windows account only.
// Plaintext travels through anonymous pipes, never command-line arguments.
export async function windowsProtect(value, operation) {
  if (process.platform !== 'win32') throw new Error('El guardado protegido está disponible en Windows.');
  if (!['protect', 'unprotect'].includes(operation)) throw new Error('Operación de credenciales inválida.');
  const method = operation === 'protect' ? 'Protect' : 'Unprotect';
  const script = `$ErrorActionPreference='Stop'; try {
    Add-Type -AssemblyName System.Security
    $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())
    $result=[Security.Cryptography.ProtectedData]::${method}($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Out.Write([Convert]::ToBase64String($result))
  } catch { [Console]::Error.WriteLine('No se pudo procesar la credencial protegida de Windows.'); exit 1 }`;
  return new Promise((ok, reject) => {
    const executable = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', settled = false;
    const finish = (error, result) => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : ok(result); };
    const timer = setTimeout(() => { child.kill(); finish(new Error('Windows tardó demasiado en abrir el almacén de credenciales.')); }, 15000);
    child.stdout.on('data', chunk => { output += chunk; if (output.length > 32768) { child.kill(); finish(new Error('Respuesta del almacén de credenciales inválida.')); } });
    child.stderr.resume();
    child.on('error', () => finish(new Error('No se pudo abrir la protección de credenciales de Windows.')));
    child.stdin.on('error', () => finish(new Error('No se pudo procesar la credencial de Windows.')));
    child.on('close', code => {
      const encoded = output.trim();
      if (code !== 0 || !encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return finish(new Error('No se pudo descifrar la configuración. Debe abrirla el mismo usuario de Windows que la guardó.'));
      finish(null, Buffer.from(encoded, 'base64'));
    });
    child.stdin.end(Buffer.from(value).toString('base64'));
  });
}

function validate(value) {
  if (!value || typeof value.apiKey !== 'string' || !value.apiKey.trim() || value.apiKey.length > 4096 || /[\r\n\0]/.test(value.apiKey)
    || typeof value.model !== 'string' || !/^[A-Za-z0-9._/-]{1,150}$/.test(value.model)) throw new Error('Configuración de Gemini inválida.');
  return { apiKey: value.apiKey.trim(), model: value.model };
}

export function createCredentialStore({
  directory = join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'DockerPublishAssistant'),
  platform = process.platform, transform = windowsProtect,
} = {}) {
  const file = join(directory, 'gemini.vault.json');
  async function checkPath() {
    for (const path of [directory, file]) {
      try { if ((await lstat(path)).isSymbolicLink()) throw new Error('El almacén de credenciales no puede ser un enlace simbólico.'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  return {
    supported: platform === 'win32',
    file,
    async load() {
      await checkPath();
      let data;
      try {
        const stat = await lstat(file);
        if (!stat.isFile() || stat.size > 32768) throw new Error('Almacén de credenciales inválido.');
        data = await readFile(file, 'utf8');
      } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
      if (platform !== 'win32') throw new Error('Esta configuración protegida requiere el usuario de Windows que la guardó.');
      try {
        const record = JSON.parse(data);
        if (record.schemaVersion !== 1 || record.protection !== 'windows-dpapi-current-user' || typeof record.ciphertext !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(record.ciphertext)) throw new Error();
        return validate(JSON.parse((await transform(Buffer.from(record.ciphertext, 'base64'), 'unprotect')).toString('utf8')));
      } catch { throw new Error('No se pudo abrir la clave guardada. Usa «npm start -- config» para reemplazarla.'); }
    },
    async save(value) {
      if (platform !== 'win32') throw new Error('El guardado protegido de la clave está disponible en Windows.');
      const credential = validate(value);
      await checkPath();
      const encrypted = await transform(Buffer.from(JSON.stringify(credential)), 'protect');
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await checkPath();
      const temp = join(directory, randomUUID() + '.tmp');
      try {
        await writeFile(temp, JSON.stringify({ schemaVersion: 1, protection: 'windows-dpapi-current-user', ciphertext: Buffer.from(encrypted).toString('base64') }) + '\n', { flag: 'wx', mode: 0o600 });
        await rename(temp, file);
      } finally { await rm(temp, { force: true }); }
    },
    async remove() { await checkPath(); await rm(file, { force: true }); },
  };
}

export const credentialStore = createCredentialStore();
