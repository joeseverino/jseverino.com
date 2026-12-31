import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import { cspCounts, cspReports, type SiteOpsConfig, SiteOpsError } from '../../bin/site/site-ops.ts';
import { createD1Sqlite } from './helpers/d1-sqlite.ts';
import { tempDir, write } from './helpers/fs.ts';

function config(overrides: Partial<SiteOpsConfig> = {}): SiteOpsConfig {
  const root = tempDir('site-ops-');
  return {
    d1Database: 'jseverino-contact',
    auditLog: path.join(root, 'state', 'audit.log'),
    token: undefined,
    accountId: undefined,
    fetch: globalThis.fetch,
    ...overrides,
  };
}

interface Sent {
  method: string;
  url: string;
  auth: string | null;
  body: { sql: string; params: unknown[] } | undefined;
}
let sent: Sent[] = [];
let db: ReturnType<typeof createD1Sqlite>;

// Cloudflare's D1 API over the real schema: the list endpoint finds the database by name, the
// query endpoint takes { sql, params }.
const d1Fetch: typeof fetch = async (url, init) => {
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  sent.push({ method: String(init?.method), url: String(url), auth: new Headers(init?.headers).get('authorization'), body });
  const envelope = (result: unknown) => Response.json({ success: true, errors: [], result });
  if (String(url).includes('/d1/database?')) return envelope([{ uuid: 'db-uuid', name: 'jseverino-contact' }]);
  return envelope([{ success: true, results: db.all(body.sql, body.params), meta: {} }]);
};

const reader = (overrides: Partial<SiteOpsConfig> = {}) => config({ token: 'tok', accountId: 'acct', fetch: d1Fetch, ...overrides });
const last = (): Sent => sent.at(-1) as Sent;
beforeEach(() => {
  sent = [];
  db = createD1Sqlite();
});

describe('missing credentials', () => {
  test('each read stops on one line naming the variable and the scope, before any request', async () => {
    for (const read of [cspReports, cspCounts]) {
      await assert.rejects(
        read(reader({ token: undefined })),
        (error) => error instanceof SiteOpsError && /^CLOUDFLARE_API_TOKEN is not set.*Account · D1 · Read$/.test(error.message),
      );
      await assert.rejects(
        read(reader({ accountId: undefined })),
        (error) => error instanceof SiteOpsError && /^CLOUDFLARE_ACCOUNT_ID is not set/.test(error.message),
      );
    }
    assert.equal(sent.length, 0);
  });
});

describe('CSP reports', () => {
  const report = (directive: string | null) =>
    db.prepare("INSERT INTO csp_reports (effective_directive, ip_address, raw_report) VALUES (?1, '203.0.113.9', '{}')").bind(directive).run();

  test('finds the database by name, then queries it with the limit as a bound parameter', async () => {
    await cspReports(reader(), { limit: 500 });
    assert.equal(sent[0]?.method, 'GET');
    assert.match(sent[0]?.url ?? '', /\/accounts\/acct\/d1\/database\?name=jseverino-contact$/);
    assert.equal(last().method, 'POST');
    assert.match(last().url, /\/accounts\/acct\/d1\/database\/db-uuid\/query$/);
    assert.equal(last().auth, 'Bearer tok');
    assert.match(last().body?.sql ?? '', /LIMIT \?;$/);
    assert.deepEqual(last().body?.params, [100]);
  });

  test('client fields only with --pii, which writes one audit line without them', async () => {
    await report('script-src');
    const cfg = reader();
    const clientFields = ['ip_address', 'user_agent', 'country', 'raw_report'];
    const [redacted] = (await cspReports(cfg)).results;
    assert.ok(redacted && !clientFields.some((field) => field in redacted));
    assert.equal(fs.existsSync(cfg.auditLog), false);
    const [full] = (await cspReports(cfg, { includePii: true })).results;
    assert.ok(full && clientFields.every((field) => field in full));
    const log = fs.readFileSync(cfg.auditLog, 'utf8');
    assert.match(log, /action=csp_pii_access rows=1 client=site/);
    assert.doesNotMatch(log, /203\.0\.113\.9/);
  });

  test('--pii releases nothing when the audit line cannot be written', async () => {
    const cfg = reader();
    write(cfg.auditLog, '');
    fs.chmodSync(cfg.auditLog, 0o400);
    await assert.rejects(cspReports(cfg, { includePii: true }), (error) => error instanceof SiteOpsError && /audit log/.test(error.message));
  });

  test('an API failure surfaces as an error', async () => {
    const failing = async () => Response.json({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }, { status: 403 });
    await assert.rejects(cspReports(reader({ fetch: failing })), (error) => error instanceof SiteOpsError && /Authentication error/.test(error.message));
  });

  test('the directive filters as a bound parameter, never as part of the SQL', async () => {
    await report('script-src');
    await report('style-src');
    const directives = async (directive: string) => (await cspReports(reader(), { directive })).results.map((row) => row.effective_directive);
    assert.deepEqual(await directives('style-src'), ['style-src']);
    assert.deepEqual(await directives("script-src' OR '1'='1"), []);
  });

  test('counts total and by directive, most first, a report without one as (unknown)', async () => {
    for (const directive of [null, 'script-src', 'script-src']) await report(directive);
    const { total, byDirective } = await cspCounts(reader());
    assert.equal(total, 3);
    assert.deepEqual(byDirective, [
      { effective_directive: 'script-src', count: 2 },
      { effective_directive: '(unknown)', count: 1 },
    ]);
  });
});
