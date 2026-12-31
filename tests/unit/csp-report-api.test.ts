// The CSP report endpoint (src/lib/api/csp-report.ts): both report formats, the noise filters, D1 persistence.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { storeCspReports } from '../../src/lib/api/csp-report.ts';
import { createD1Sqlite } from './helpers/d1-sqlite.ts';
import { assertMediaTypes, postRequest } from './helpers/requests.ts';

const reportRequest = (body: unknown, contentType = 'application/csp-report', headers: Record<string, string> = {}): Request =>
  postRequest('https://jseverino.com/api/csp-report', body, { 'Content-Type': contentType, ...headers });

function call(request: Request, db: { prepare: unknown } = createD1Sqlite()) {
  return storeCspReports(request, db as Parameters<typeof storeCspReports>[1]);
}

const legacyReport = {
  'csp-report': {
    'document-uri': 'https://jseverino.com/contact/',
    'blocked-uri': 'https://evil.example/payload.js',
    'effective-directive': 'script-src-elem',
    'violated-directive': 'script-src-elem',
    disposition: 'enforce',
    'source-file': 'https://jseverino.com/contact/',
    'line-number': 12,
    'status-code': 200,
  },
};

describe('request validation', () => {
  test('accepts only the report media types, matched exactly, with parameters and in any case', async () => {
    const status = async (contentType: string) => (await call(reportRequest(legacyReport, contentType))).status;
    await assertMediaTypes(['application/csp-report', 'application/reports+json', 'application/json'], status, 204);
  });

  test('rejects an oversized body with 413', async () => {
    const padded = { 'csp-report': { ...legacyReport['csp-report'], referrer: 'r'.repeat(17_000) } };
    const response = await call(reportRequest(padded));
    assert.equal(response.status, 413);
  });

  test('rejects malformed JSON with 400', async () => {
    const response = await call(reportRequest('{nope'));
    assert.equal(response.status, 400);
  });

  test('counts multibyte reports by bytes before database work', async () => {
    const db = createD1Sqlite();
    const padded = { 'csp-report': { ...legacyReport['csp-report'], referrer: '€'.repeat(6_000) } };
    const response = await call(reportRequest(padded), db);
    assert.equal(response.status, 413);
    assert.equal(db.executed.length, 0);
  });
});

describe('noise filtering', () => {
  test('drops reports for documents that are not this site', async () => {
    const foreign = { 'csp-report': { ...legacyReport['csp-report'], 'document-uri': 'https://other.example/' } };
    const db = createD1Sqlite();
    const response = await call(reportRequest(foreign), db);
    assert.equal(response.status, 204);
    assert.equal(db.executed.length, 0);
  });

  test('drops browser-extension violations, by blocked URI or by source file', async () => {
    for (const scheme of ['chrome-extension', 'moz-extension', 'safari-extension', 'safari-web-extension', 'edge-extension']) {
      for (const field of ['blocked-uri', 'source-file']) {
        const extension = { 'csp-report': { ...legacyReport['csp-report'], [field]: `${scheme}://abcdef/inject.js` } };
        const db = createD1Sqlite();
        const response = await call(reportRequest(extension), db);
        assert.equal(response.status, 204, `${scheme} ${field}`);
        assert.equal(db.executed.length, 0, `${scheme} ${field}`);
      }
    }
  });

  test('drops extension-injected inline violations attributed to the page itself', async () => {
    const injected = {
      type: 'csp-violation',
      url: 'https://jseverino.com/',
      body: {
        documentURL: 'https://jseverino.com/',
        blockedURL: 'inline',
        effectiveDirective: 'style-src-attr',
        disposition: 'enforce',
        sourceFile: 'https://jseverino.com/',
      },
    };
    const db = createD1Sqlite();
    const response = await call(reportRequest(injected, 'application/reports+json'), db);
    assert.equal(response.status, 204);
    assert.equal(db.executed.length, 0);
  });

  test('drops Reporting API entries that are not csp-violations', async () => {
    const other = { type: 'deprecation', url: 'https://jseverino.com/', body: {} };
    const response = await call(reportRequest(other, 'application/reports+json'));
    assert.equal(response.status, 400);
  });
});

describe('persistence', () => {
  test('stores a Reporting API csp-violation', async () => {
    const report = {
      type: 'csp-violation',
      url: 'https://jseverino.com/portfolio/',
      body: {
        documentURL: 'https://jseverino.com/portfolio/',
        blockedURL: 'https://evil.example/tracker.js',
        effectiveDirective: 'script-src-elem',
        disposition: 'enforce',
        sourceFile: 'https://jseverino.com/portfolio/',
        lineNumber: 3,
      },
    };
    const db = createD1Sqlite();
    const response = await call(reportRequest(report, 'application/reports+json'), db);
    assert.equal(response.status, 204);
    const [row] = db.rows('csp_reports');
    assert.equal(row?.document_uri, 'https://jseverino.com/portfolio/');
    assert.equal(row?.blocked_uri, 'https://evil.example/tracker.js');
    assert.equal(row?.effective_directive, 'script-src-elem');
    assert.equal(row?.violated_directive, null, 'the Reporting API body has no violatedDirective');
    assert.equal(row?.line_number, 3);
  });

  test('returns 500 when the D1 insert fails', async () => {
    const db = createD1Sqlite();
    await db.prepare('DROP TABLE csp_reports').run();
    const response = await call(reportRequest(legacyReport), db);
    assert.equal(response.status, 500);
  });
});

describe('write bounds', () => {
  const distinct = (line: number) => ({ 'csp-report': { ...legacyReport['csp-report'], 'line-number': line } });
  const fromIp = (body: unknown, ip = '203.0.113.7') => reportRequest(body, 'application/csp-report', { 'CF-Connecting-IP': ip });

  test('writes every report of a request in one batch', async (t) => {
    const db = createD1Sqlite();
    const { mock: batch } = t.mock.method(db, 'batch');
    await call(fromIp([distinct(1), distinct(2)]), db);
    assert.equal(batch.callCount(), 1);
    assert.equal(db.executed.length, batch.calls[0]?.arguments[0].length, 'no statement runs outside the batch, so the per-IP cap reads inside the INSERT');
    assert.equal(db.count('csp_reports'), 2);
  });

  test('stores at most ten reports of one request', async () => {
    const db = createD1Sqlite();
    const reports = Array.from({ length: 12 }, (_, line) => distinct(line));
    assert.equal((await call(fromIp(reports), db)).status, 204);
    assert.equal(db.count('csp_reports'), 10);
  });

  test('stores a report identical to one from the last hour only once', async () => {
    const db = createD1Sqlite();
    assert.equal((await call(fromIp([legacyReport, legacyReport]), db)).status, 204);
    assert.equal((await call(fromIp(legacyReport, '198.51.100.9'), db)).status, 204);
    assert.equal(db.count('csp_reports'), 1);
    await call(fromIp(distinct(99)), db);
    assert.equal(db.count('csp_reports'), 2);
  });

  test('stores at most thirty reports per IP per hour', async () => {
    const db = createD1Sqlite();
    for (let batch = 0; batch < 4; batch += 1) {
      const reports = Array.from({ length: 10 }, (_, i) => distinct(batch * 10 + i));
      assert.equal((await call(fromIp(reports), db)).status, 204);
    }
    assert.equal(db.count('csp_reports'), 30);
    await call(fromIp(distinct(1_000), '198.51.100.9'), db);
    assert.equal(db.count('csp_reports'), 31);
  });

  test('drops reports older than the retention window in the same batch', async () => {
    const db = createD1Sqlite();
    const seed = (age: string) =>
      db
        .prepare(`INSERT INTO csp_reports (blocked_uri, raw_report, created_at) VALUES (?1, '{}', datetime('now', ?2))`)
        .bind(`https://seed.example/${age}`, age)
        .run();
    await seed('-61 days');
    await seed('-59 days');
    assert.equal(db.count('csp_reports'), 2);
    assert.equal((await call(fromIp(distinct(1)), db)).status, 204);
    const kept = db.rows('csp_reports').map((row) => row.blocked_uri);
    assert.deepEqual(kept, ['https://seed.example/-59 days', legacyReport['csp-report']['blocked-uri']], 'only the 61-day-old report is purged');
  });

  test('stores the normalized fields and caller metadata', async () => {
    const db = createD1Sqlite();
    const response = await call(
      reportRequest(legacyReport, 'application/csp-report', {
        'CF-Connecting-IP': '203.0.113.7',
        'CF-IPCountry': 'US',
        'User-Agent': '  Mozilla/5.0  ',
      }),
      db,
    );
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const [row] = db.rows('csp_reports');
    assert.ok(row);
    assert.equal(row.document_uri, 'https://jseverino.com/contact/');
    assert.equal(row.blocked_uri, 'https://evil.example/payload.js');
    assert.equal(row.effective_directive, 'script-src-elem');
    assert.equal(row.disposition, 'enforce');
    assert.equal(row.source_file, 'https://jseverino.com/contact/');
    assert.equal(row.status_code, 200);
    assert.equal(row.line_number, 12);
    assert.equal(row.ip_address, '203.0.113.7');
    assert.equal(row.country, 'US');
    assert.equal(row.user_agent, 'Mozilla/5.0');
  });
});
