// npm lookups for the Software tab, apart from bin/snapshot-software.ts so the all-or-nothing rule is testable offline.

import { errorMessage } from '../../src/lib/error-message.ts';
import { fetchJson } from '../../src/lib/fetch-json.ts';
import { utcDate } from './dates.ts';

export type RegistryEntry = { version: string; downloadsPerMonth: number };
export type GetJson = <T>(url: string) => Promise<T>;

export async function lookup(name: string, getJson: GetJson = fetchJson): Promise<RegistryEntry> {
  const [meta, downloads] = await Promise.all([
    getJson<{ 'dist-tags'?: { latest?: string } }>(`https://registry.npmjs.org/${name}`),
    getJson<{ downloads?: number }>(`https://api.npmjs.org/downloads/point/last-month/${name}`),
  ]);
  const version = meta['dist-tags']?.latest;
  if (!version || typeof downloads.downloads !== 'number') throw new Error('missing a version or download count');
  return { version, downloadsPerMonth: downloads.downloads };
}

export type RegistrySnapshot = { generatedAt: string; packages: Record<string, RegistryEntry> };

// Every package, or none: one failed lookup fails the snapshot, so a registry
// outage cannot blank a number.
export async function snapshotPackages(
  names: readonly string[],
  { getJson = fetchJson, today = utcDate() }: { getJson?: GetJson; today?: string } = {},
): Promise<{ ok: true; snapshot: RegistrySnapshot } | { ok: false; failures: string[] }> {
  const outcomes = await Promise.all(
    names.toSorted().map(async (name) => {
      try {
        return { name, entry: await lookup(name, getJson) };
      } catch (error) {
        return { name, failure: errorMessage(error) };
      }
    }),
  );
  const failures = outcomes.flatMap((outcome) => ('failure' in outcome ? [`${outcome.name}: ${outcome.failure}`] : []));
  if (failures.length > 0) return { ok: false, failures };

  const entries = outcomes.flatMap((outcome) => ('entry' in outcome ? [[outcome.name, outcome.entry] as const] : []));
  return { ok: true, snapshot: { generatedAt: today, packages: Object.fromEntries(entries) } };
}
