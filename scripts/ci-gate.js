import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export function selectAcceptedRun(runs, { repository, sha, branch }) {
  const eligible = runs.filter(r => r.head_sha === sha && r.head_branch === branch
    && r.head_repository?.full_name === repository && r.repository?.full_name === repository
    && r.path?.split('@')[0] === '.github/workflows/ci.yml'
    && ['push', 'workflow_dispatch'].includes(r.event));
  eligible.sort((a, b) => b.id - a.id);
  const latest = eligible[0];
  if (!latest || latest.status !== 'completed' || latest.conclusion !== 'success') {
    throw new Error('CD bloqueado: la ejecución más reciente de CI para esta revisión no está aprobada.');
  }
  return { id: latest.id, sha, branch, repository, url: latest.html_url, conclusion: latest.conclusion };
}

export async function verifyCI({ repository, sha, branch, token, fetchImpl = fetch }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? '') || !/^[a-f0-9]{40}$/.test(sha ?? '') || !branch || !token) {
    throw new Error('Faltan repositorio, SHA, rama o token para verificar CI.');
  }
  const runs = [];
  for (let page = 1; page <= 10; page++) {
    const url = new URL(`https://api.github.com/repos/${repository}/actions/workflows/ci.yml/runs`);
    for (const [key, value] of Object.entries({ head_sha: sha, branch, per_page: 100, page })) url.searchParams.set(key, value);
    const response = await fetchImpl(url, { headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' }, signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`No se pudo comprobar CI (HTTP ${response.status}).`);
    const data = await response.json();
    if (!Array.isArray(data.workflow_runs)) throw new Error('Respuesta de CI inválida.');
    runs.push(...data.workflow_runs);
    if (data.workflow_runs.length < 100) return selectAcceptedRun(runs, { repository, sha, branch });
  }
  throw new Error('Demasiadas ejecuciones para decidir CI de forma concluyente.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const evidence = await verifyCI({ repository: process.env.GITHUB_REPOSITORY, sha: process.env.GITHUB_SHA, branch: process.env.DEFAULT_BRANCH, token: process.env.GITHUB_TOKEN });
    const output = process.env.CI_GATE_OUTPUT ?? 'evidence/ci-gate.json';
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify(evidence, null, 2));
    console.log(`CI aprobada para la revisión solicitada; ejecución ${evidence.id}.`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
