// `site csp`, over the live-site operations (bin/site/site-ops.ts).

import { positiveInt } from '../lib/args.ts';
import { EXIT, type Output, SiteError, translate } from './cli.ts';
import { cspCounts, cspReports, SiteOpsError, siteOpsConfig } from './site-ops.ts';
import type { CspResult } from './types.ts';

// The reads go through Cloudflare's D1 API, so a failure names the token and account they take.
const D1_READ_FIX = 'set CLOUDFLARE_API_TOKEN (Account · D1 · Read) and CLOUDFLARE_ACCOUNT_ID through op run';

// A SiteOpsError becomes the CLI's failure, with the result it carries and that fix.
const guard = <T>(work: () => Promise<T>): Promise<T> =>
  translate(work, SiteOpsError, (error) => new SiteError(error.message, { code: EXIT.failed, result: error.details, fix: D1_READ_FIX }));

export async function csp({
  count,
  limit: max,
  directive,
  pii,
  out,
}: {
  count: boolean;
  limit?: string;
  directive?: string;
  pii: boolean;
  out: Output;
}): Promise<CspResult> {
  if (count) {
    const counts = await guard(() => cspCounts(siteOpsConfig()));
    out.text(`  total ${counts.total}`);
    for (const row of counts.byDirective) out.text(`  ${String(row.count).padStart(6)}  ${row.effective_directive}`);
    return { mode: 'count', ...counts, next: null };
  }
  const limit = max === undefined ? undefined : positiveInt(max);
  if (max !== undefined && limit === undefined) throw new SiteError(`--limit must be a whole number, 1 or more, got ${max}`, { code: EXIT.usage });
  const result = await guard(() => cspReports(siteOpsConfig(), { limit, directive, includePii: pii }));
  for (const row of result.results) out.text(`  ${row.created_at}  ${row.effective_directive}  ${row.blocked_uri}`);
  return { mode: 'list', ...result, next: null };
}
