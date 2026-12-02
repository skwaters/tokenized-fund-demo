import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error The generator is a plain script with no type declarations.
import { artifactPath, renderAbiModule } from '../scripts/generate-abis.mjs';

const built = existsSync(artifactPath('SubscriptionDesk'));

describe('src/abi.ts', () => {
  // The Foundry build output is not committed. Where it exists (a developer's machine, or CI after
  // "forge build"), the committed interfaces must match it, so the dashboard cannot drift from
  // the contracts without a test failing.
  it.skipIf(!built)('matches the contracts as built by Foundry', () => {
    const fresh = renderAbiModule((name: string) => readFileSync(artifactPath(name), 'utf8'));
    const committed = readFileSync(new URL('../src/abi.ts', import.meta.url), 'utf8');
    expect(committed).toBe(fresh);
  });

  it('exports the five interfaces', async () => {
    const abi = await import('../src/abi');
    expect(Object.keys(abi).sort()).toEqual([
      'complianceRulesAbi',
      'fundShareTokenAbi',
      'identityRegistryAbi',
      'subscriptionDeskAbi',
      'testUSDAbi',
    ]);
  });
});
