import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addCustomProviderModel,
  customModelCandidate,
  filterProviderCatalog,
  moveProviderModel,
  providerModelLabel,
  toggleProviderModel,
} from './providermodels.ts';

const CATALOG = [
  { id: '', label: 'Default model' },
  { id: 'moonshotai/kimi-k3.1-pro', label: 'Kimi K3.1 Pro' },
  { id: 'z-ai/glm-5.4', label: 'GLM 5.4' },
  { id: 'deepseek/deepseek-v4-pro', label: 'DeepSeek V4 Pro' },
  { id: 'qwen/qwen3-coder-next', label: 'Qwen3 Coder Next' },
];

describe('providermodels', () => {
  it('resolves display names from the catalog and falls back to the id', () => {
    assert.equal(providerModelLabel('moonshotai/kimi-k3.1-pro', CATALOG), 'Kimi K3.1 Pro');
    assert.equal(providerModelLabel('unknown/model-x', CATALOG), 'unknown/model-x');
  });

  it('toggles models in and out while preserving order', () => {
    const added = toggleProviderModel(['moonshotai/kimi-k3.1-pro'], 'z-ai/glm-5.4');
    assert.deepEqual(added, ['moonshotai/kimi-k3.1-pro', 'z-ai/glm-5.4']);
    const removed = toggleProviderModel(added, 'moonshotai/kimi-k3.1-pro');
    assert.deepEqual(removed, ['z-ai/glm-5.4']);
  });

  it('moves pinned models up and down safely at bounds', () => {
    const list = ['a', 'b', 'c'];
    assert.deepEqual(moveProviderModel(list, 1, -1), ['b', 'a', 'c']);
    assert.deepEqual(moveProviderModel(list, 1, 1), ['a', 'c', 'b']);
    assert.deepEqual(moveProviderModel(list, 0, -1), ['a', 'b', 'c']);
    assert.deepEqual(moveProviderModel(list, 2, 1), ['a', 'b', 'c']);
  });

  it('filters catalog by display name and raw id, excluding empty default placeholder', () => {
    const all = filterProviderCatalog(CATALOG, ['z-ai/glm-5.4'], '');
    assert.equal(all.length, 4);
    assert.equal(all[0]?.selected, false);
    assert.equal(all[3]?.id, 'z-ai/glm-5.4');
    assert.equal(all[3]?.selected, true);

    const byName = filterProviderCatalog(CATALOG, [], 'kimi');
    assert.deepEqual(
      byName.map((m) => m.id),
      ['moonshotai/kimi-k3.1-pro'],
    );

    const byId = filterProviderCatalog(CATALOG, [], 'deepseek/deepseek');
    assert.deepEqual(
      byId.map((m) => m.id),
      ['deepseek/deepseek-v4-pro'],
    );
  });

  it('offers custom model IDs only when valid and not already present', () => {
    assert.equal(customModelCandidate('my-org/custom-1', CATALOG, []), 'my-org/custom-1');
    assert.equal(customModelCandidate('z-ai/glm-5.4', CATALOG, []), null);
    assert.equal(customModelCandidate('my-org/custom-1', CATALOG, ['my-org/custom-1']), null);
    assert.equal(customModelCandidate('not a valid id', CATALOG, []), null);
    assert.deepEqual(addCustomProviderModel(['a'], 'my-org/custom-1'), ['a', 'my-org/custom-1']);
    assert.deepEqual(addCustomProviderModel(['a'], 'a'), ['a']);
  });
});
