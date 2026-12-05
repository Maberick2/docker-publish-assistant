import { generateConsumerFiles } from '../scripts/consumer-templates.js';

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
    { path: '.dockerignore', content: 'node_modules\n.git\n.github\n.env\n.env.*\n*.pem\n*.key\n.docker-assistant\ncoverage\nartifacts\ntest-results\n*.log\n', reason: 'Excluir dependencias locales, historial, resultados y archivos de secretos del contexto de construcción.' },
    ...generateConsumerFiles(facts),
  ];
}
