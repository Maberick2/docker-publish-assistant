import { test, expect } from 'vitest';
import { explainReport } from '../src/gemini.js';

test('accepts a structured explanation without executing the presentation tool', async () => {
  let request;
  const text = await explainReport({ passed: true, token: 'dummy-not-a-secret' }, {
    apiKey: 'test', model: 'test-model', fetchImpl: async (_url, options) => {
      request = JSON.parse(options.body);
      return { ok: true, json: async () => ({ steps: [{ type: 'function_call', name: 'present_explanation', arguments: { explanation: 'Hecho: doce respuestas favorables. Alcance: periodo observado.' } }] }) };
    },
  });
  expect(text).toContain('Hecho');
  expect(request.tools[0].name).toBe('present_explanation');
  expect(request.input).not.toContain('dummy-not-a-secret');
});

test('rejects malformed or sensitive model explanations', async () => {
  for (const explanation of [null, 'AQ.' + 'synthetic_not_a_real_credential_'.repeat(2)]) {
    await expect(explainReport({}, {
      apiKey: 'test', model: 'test-model', fetchImpl: async () => ({ ok: true, json: async () => ({ steps: [{ type: 'function_call', name: 'present_explanation', arguments: { explanation } }] }) }),
    })).rejects.toThrow('inválida');
  }
});
