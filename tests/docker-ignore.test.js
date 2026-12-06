import { test, expect } from 'vitest';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { dockerIgnoreContent, generateFiles } from '../src/templates.js';

// The policy intentionally uses only positive glob exclusions. Parent matches
// exclude descendants too. Docker integration separately checks the real image.
const patterns = dockerIgnoreContent.trim().split('\n');
function excluded(name) {
  const parts = name.split('/');
  return parts.some((_, index) => patterns.some(pattern => path.matchesGlob(parts.slice(0, index + 1).join('/'), pattern)));
}

test.each([
  '.env', 'config/.env', 'config/private/.env.production',
  '.npmrc', 'deploy/private/.npmrc', 'local/.netrc',
  'secrets.json', 'deploy/secrets.json', 'config/credentials.json',
  'credentials.ini', 'keys/id_rsa', 'keys/deep/id_ed25519',
  'keys/signing.pem', 'keys/deep/signing.key', 'certs/client.pfx',
  'keys/store.p12', 'keys/store.jks', 'config/service-account-prod.json',
  'config/app-service-account-key.json', 'keys/project-adminsdk-123.json',
  '.aws/credentials', 'config/.ssh/config', 'config/secrets/application.json',
  'nested/node_modules/package/index.js', 'nested/.docker-assistant/proposal.json',
])('excludes known sensitive/build-only file %s', name => {
  expect(excluded(name)).toBe(true);
});

test.each(['package.json', 'package-lock.json', 'server.js', 'src/routes.js', 'config/settings.json', 'README.md'])('preserves legitimate application input %s', name => {
  expect(excluded(name)).toBe(false);
});

test('generated and example Docker contexts use the same recursive policy', () => {
  const files = generateFiles({ port: 3000, startCommand: 'npm start', healthPath: '/salud' });
  expect(files.find(file => file.path === '.dockerignore').content).toBe(dockerIgnoreContent);
  expect(readFileSync(new URL('../examples/node-http/.dockerignore', import.meta.url), 'utf8').replaceAll('\r\n', '\n')).toBe(dockerIgnoreContent);
  expect(patterns.every(pattern => pattern.startsWith('**/'))).toBe(true);
});
