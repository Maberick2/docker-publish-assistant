import { generateConsumerFiles } from '../scripts/consumer-templates.js';

// Known sensitive filenames are excluded at every depth before COPY . . .
// This is a conservative filename policy, not a detector for arbitrary secrets.
export const dockerIgnoreContent = [
  '**/node_modules', '**/.git', '**/.github',
  '**/.env', '**/.env.*', '**/.npmrc', '**/.netrc',
  '**/.aws', '**/.azure', '**/.gcloud', '**/.ssh', '**/.gnupg',
  '**/secrets', '**/.secrets', '**/secret.json', '**/secrets.json',
  '**/credentials', '**/credentials.*',
  '**/service-account*.json', '**/*-service-account*.json', '**/*-adminsdk-*.json',
  '**/id_rsa', '**/id_rsa.*', '**/id_ed25519', '**/id_ed25519.*',
  '**/id_ecdsa', '**/id_ecdsa.*', '**/id_dsa', '**/id_dsa.*',
  '**/*.pem', '**/*.key', '**/*.pfx', '**/*.p12', '**/*.jks',
  '**/.docker-assistant', '**/coverage', '**/artifacts',
  '**/test-results', '**/evidence', '**/*.log',
].join('\n') + '\n';

export function validateFacts(facts) {
  if (!facts || facts.startCommand !== 'npm start') throw new Error('El alcance inicial requiere npm start');
  if (!Number.isInteger(facts.port) || facts.port < 1 || facts.port > 65535) throw new Error('Puerto inválido');
  if (typeof facts.healthPath !== 'string' || !/^\/[A-Za-z0-9/_-]*$/.test(facts.healthPath) || facts.healthPath.length > 100) throw new Error('Ruta HTTP inválida');
  return facts;
}

export function generateFiles(facts) {
  const { port } = validateFacts(facts);
  return [
    { path: 'Dockerfile', content: `FROM node:24-alpine\nWORKDIR /app\nENV NODE_ENV=production\nCOPY package.json package-lock.json ./\nRUN npm ci --omit=dev --ignore-scripts\nCOPY --chown=node:node . .\nENV PORT=${port}\nEXPOSE ${port}\nUSER node\nCMD ["npm", "start"]\n`, reason: 'Construir una aplicación Node con lockfile, sin credenciales y con usuario sin privilegios.' },
    { path: '.dockerignore', content: dockerIgnoreContent, reason: 'Excluir recursivamente dependencias locales, historial, resultados y nombres conocidos de archivos sensibles del contexto de construcción; no sustituye la revisión del usuario.' },
    ...generateConsumerFiles(facts),
  ];
}
