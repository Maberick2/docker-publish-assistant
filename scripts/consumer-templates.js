import { readFileSync } from 'node:fs';
export function generateConsumerFiles({ port, healthPath = '/' }) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^\/[A-Za-z0-9/_-]*$/.test(healthPath)) throw new Error('Puerto o ruta no válidos.');
  return [['ci.yml', '.github/workflows/ci.yml'], ['cd.yml', '.github/workflows/cd.yml'], ['compose.yaml', 'compose.yaml']].map(([file, path]) => ({
    path,
    content: readFileSync(new URL(`../templates/${file}`, import.meta.url), 'utf8').replaceAll('__PORT__', String(port)).replaceAll('__HEALTH_PATH__', healthPath),
    reason: file === 'ci.yml' ? 'Comprobar cambios sin publicar.' : file === 'cd.yml' ? 'Publicar una revisión aprobada y comprobar su ejecución por digest.' : 'Declarar servicio y red temporal.',
  }));
}
