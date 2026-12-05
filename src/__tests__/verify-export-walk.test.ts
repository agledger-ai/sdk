import { describe, it, expect, expectTypeOf, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import * as core from '@agledger/verify-core';
import { AgledgerClient } from '../client.js';
import {
  anchorObjectKeyOfPath,
  readComplianceRecords,
  schemaCheckpointKey,
  verifyBulkExport,
  verifyExport,
  verifySchemaChainExport,
  type AnchorDocumentInput,
  type VerifyBulkExportOptions,
  type VerifyBulkExportResult,
  type VerifySchemaChainExportOptions,
  type VerifySchemaChainExportResult,
  type BulkWalkQuery,
  type VerdictCap,
  type VerdictCapReason,
  type ChainHeldTo,
  type WalkAnchorsReport,
} from '../verify/verify-export.js';
import type { AuditVaultExportPage, ComplianceRecord, RecordAuditExport, SchemaChainExport, VaultCheckpointPage } from '../types.js';

/**
 * Walks of the bulk and schema-chain exports through `@agledger/sdk/verify`,
 * and the `/audit-export` options `anchorDocuments` and `complianceRecords`.
 * `fixtures/live-4.0.0/` and `fixtures/anchors-4.0.0/` say what each file is;
 * tests edit parsed copies, never the files.
 */
const LIVE = join(import.meta.dirname, 'fixtures', 'live-4.0.0');
const FX = join(import.meta.dirname, 'fixtures', 'anchors-4.0.0');
const json = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const pagesOf = <P>(walk: string): P[] =>
  readdirSync(join(LIVE, walk)).filter((f) => f.endsWith('.json')).sort().map((f) => json<P>(join(LIVE, walk, f)));
const PIN = (() => {
  const key = json<{ data: Array<{ publicKey: string }> }>(join(LIVE, 'verification-keys.json')).data[0]!;
  return `sha256:${createHash('sha256').update(Buffer.from(key.publicKey, 'base64')).digest('hex')}`;
})();

/** A client whose fetch serves `pages` in order, recording the cursor each request sent. */
function clientServing(pages: unknown[]) {
  const fetch = vi.fn();
  for (const p of pages) fetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => p, headers: new Headers() });
  const client = new AgledgerClient({ apiKey: 'agl_adm_test', baseUrl: 'https://agledger.test', fetch: fetch as unknown as typeof globalThis.fetch });
  (client as unknown as { http: { sleep: (ms: number) => Promise<void> } }).http.sleep = async () => {};
  const requests = () => fetch.mock.calls.map((c) => new URL(c[0] as string));
  return { client, requests };
}

async function collect<T>(it: AsyncGenerator<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

describe('compliance.exportAuditVaultPages() into verifyBulkExport', () => {
  it('yields each whole page, exportMetadata and chainMetadata included, sending each nextCursor in turn', async () => {
    const served = pagesOf<AuditVaultExportPage>('bulk-json');
    const { client, requests } = clientServing(served);
    const pages = await collect(client.compliance.exportAuditVaultPages({ from: '2026-12-01T00:00:00Z' }));
    expect(pages).toEqual(served);
    expect(requests().map((u) => u.pathname)).toEqual(Array(8).fill('/v1/audit-vault/export'));
    expect(requests().map((u) => u.searchParams.get('cursor'))).toEqual([null, ...served.slice(0, -1).map((p) => p.nextCursor)]);
    expect(requests().every((u) => u.searchParams.get('from') === '2026-12-01T00:00:00Z')).toBe(true);

    const result = verifyBulkExport(pages, { trustAnchors: [PIN] });
    expect(result).toMatchObject({ kind: 'bulk', verdict: 'trusted', valid: true, totalEntries: 69, verifiedEntries: 69, walk: { pages: 8, endsAtNullCursor: true } });
    expect(result.chains).toHaveLength(26);
    expect(result.chains.every((c) => c.extent === 'whole' && c.result.verdict === 'trusted')).toBe(true);
    expectTypeOf(result).toEqualTypeOf<VerifyBulkExportResult>();
    expectTypeOf(result.verdict).toEqualTypeOf<'trusted' | 'unanchored' | 'unverifiable' | 'failed' | null>();
  });

  it('holds each page to the one before it, and reads a walk stopped early by maxPages as incomplete, its chains held in part', async () => {
    const served = pagesOf<AuditVaultExportPage>('bulk-json');
    // Pages handed over in any order are put in walk order by the library.
    const shuffled = verifyBulkExport(served.toReversed(), { trustAnchors: [PIN] });
    expect(shuffled.verdict).toBe('trusted');
    expect(shuffled.walk).toMatchObject({ endsAtNullCursor: true, order: served.map((_, i) => served.length - 1 - i) });
    expect(core.walkOrder(served.toReversed(), 'bulk')).toEqual(shuffled.walk.order);
    // A Server that states each page's cursor lets a missing middle page show.
    const stated = served.map((p, i) => ({ ...p, exportMetadata: { ...p.exportMetadata, cursor: i === 0 ? null : served[i - 1]!.nextCursor } }));
    expect(verifyBulkExport(stated.toReversed(), { trustAnchors: [PIN] })).toMatchObject({ verdict: 'trusted', walk: { endsAtNullCursor: true } });
    const missing = verifyBulkExport(stated.filter((_, i) => i !== 3), { trustAnchors: [PIN] });
    expect(missing.verdict).toBe('unanchored');
    expect(missing.walk.endsAtNullCursor).toBe(false);
    expect(missing.capped.map((c) => c.reason)).toContain('walk_not_read_to_end');
    const { client } = clientServing(served);
    const first = await collect(client.compliance.exportAuditVaultPages(undefined, { maxPages: 1 }));
    expect(first).toHaveLength(1);
    const result = verifyBulkExport(first, { trustAnchors: [PIN] });
    expect(result).toMatchObject({ verdict: 'unanchored', valid: true, walk: { endsAtNullCursor: false } });
    expect(result.walk.incomplete[0]).toMatch(/^The last page has a nextCursor/);
    expect(result.chains.every((c) => c.extent === 'slice')).toBe(true);
  });

  it('yields a held-back page and resends its cursor, and the walk reads complete', async () => {
    const served = pagesOf<AuditVaultExportPage>('bulk-json');
    const held = { ...served[3]!, heldBack: true, retryAfterSeconds: 1, hasMore: true };
    const { client, requests } = clientServing([...served.slice(0, 4).map((p, i) => (i === 3 ? held : p)), { ...served[4]!, data: [], hasMore: true, nextCursor: held.nextCursor }, ...served.slice(4)]);
    const pages = await collect(client.compliance.exportAuditVaultPages());
    expect(pages).toHaveLength(9);
    expect(pages[3]!.heldBack).toBe(true);
    expect(requests()[4]!.searchParams.get('cursor')).toBe(held.nextCursor);
    expect(verifyBulkExport(pages, { trustAnchors: [PIN] })).toMatchObject({ verdict: 'trusted', walk: { endsAtNullCursor: true } });
  });

  it('fails an edited entry, naming its chain and position, and a key that differs between pages', () => {
    const pages = pagesOf<AuditVaultExportPage>('bulk-json');
    const row = pages[0]!.data.find((r) => r.chainPosition === 3)!;
    row.payloadHash = '00'.repeat(32);
    const result = verifyBulkExport(pages, { trustAnchors: [PIN] });
    expect(result.verdict).toBe('failed');
    expect(result.brokenAt).toMatchObject({ chainKey: row.recordId, position: 3, code: 'CHAIN_HASH_MISMATCH' });

    const conflicting = pagesOf<AuditVaultExportPage>('bulk-json');
    const keys = conflicting[1]!.exportMetadata.signingPublicKeys as Record<string, string>;
    const kid = Object.keys(keys)[0]!;
    keys[kid] = keys[kid]!.replace(/.{8}$/, 'AAAAAAAA');
    expect(verifyBulkExport(conflicting, { trustAnchors: [PIN] }).brokenAt?.code).toBe('EXPORT_PAGE_CONFLICT');
  });

  it('reaches no verdict on a walk with no entries', () => {
    const [first] = pagesOf<AuditVaultExportPage>('bulk-json');
    const result = verifyBulkExport({ ...first!, data: [], hasMore: false, nextCursor: null }, { trustAnchors: [PIN] });
    expect(result).toMatchObject({ verdict: null, empty: true, valid: false, chains: [] });
  });

  it('dates batched entries that carry no proof with exportDate', () => {
    const pages = pagesOf<AuditVaultExportPage>('bulk-json');
    const newest = new Set(['01a24216-dc97-7147-8303-787463806990', '01a24216-dd6d-7b6d-92ab-f8407afe2e86', '01a24216-ddd1-761a-91c4-af9cd2723bde']);
    for (const p of pages) for (const r of p.data) if (newest.has(r.recordId ?? '')) delete (r as Record<string, unknown>)['batch'];
    expect(verifyBulkExport(pages, { trustAnchors: [PIN] }).brokenAt?.code).toBe('BATCH_UNATTESTED');
    const dated = verifyBulkExport(pages, { trustAnchors: [PIN], exportDate: '2026-12-04T17:26:00Z' });
    expect(dated).toMatchObject({ verdict: 'unanchored', valid: true, readTime: { exportDate: '2026-12-04T17:26:00Z', source: 'option' } });
  });

  it('throws TypeError on an option a walk does not read, and its types list exactly the options it reads', () => {
    const pages = pagesOf<AuditVaultExportPage>('bulk-json');
    expect(() => verifyBulkExport(pages, { expectedEntryCount: 69 } as VerifyBulkExportOptions)).toThrow(TypeError);
    expect(() => verifyBulkExport(pages, { complianceRecords: [] } as VerifyBulkExportOptions)).toThrow(TypeError);
    expectTypeOf<VerifyBulkExportOptions>().toHaveProperty('anchorDocuments');
    expectTypeOf<VerifyBulkExportOptions>().toHaveProperty('checkpoints');
    expectTypeOf<VerifyBulkExportOptions>().not.toHaveProperty('complianceRecords');
    expectTypeOf<VerifyBulkExportOptions>().not.toHaveProperty('expectedEntryCount');
    expectTypeOf<VerifySchemaChainExportOptions>().toHaveProperty('expectedEntryCount');
    expectTypeOf<VerifySchemaChainExportOptions>().toHaveProperty('checkpoints');
    expectTypeOf<VerifySchemaChainExportOptions>().not.toHaveProperty('complianceRecords');
  });

  it('establishes the query the pages were read under, from their cursors', () => {
    const result = verifyBulkExport(pagesOf<AuditVaultExportPage>('bulk-json'), { trustAnchors: [PIN] });
    expect(result.query).toMatchObject({ established: true });
    expectTypeOf(result.query).toEqualTypeOf<BulkWalkQuery>();
  });
});

describe('audit.vaultCheckpoints.listPages() into verifyBulkExport({ checkpoints })', () => {
  const listed = () => json<VaultCheckpointPage>(join(LIVE, 'checkpoints.json'));

  it('yields each page as served, and holds 9 of the walk\'s 26 chain ends to a signed checkpoint', async () => {
    const { client, requests } = clientServing([listed()]);
    const checkpoints = await collect(client.audit.vaultCheckpoints.listPages());
    expect(checkpoints).toEqual([listed()]);
    expect(requests().map((u) => u.pathname)).toEqual(['/v1/audit-vault/checkpoints']);
    const result = verifyBulkExport(pagesOf<AuditVaultExportPage>('bulk-json'), { trustAnchors: [PIN], checkpoints });
    expect(result.verdict).toBe('trusted');
    const held = result.chains.filter((c) => c.heldTo.by === 'signed_checkpoint');
    expect(held).toHaveLength(9);
    expect(held.every((c) => c.heldTo.position === c.lastPosition && c.heldTo.checkpoint !== null)).toBe(true);
    expectTypeOf(result.chains[0]!.heldTo).toEqualTypeOf<ChainHeldTo>();
    expect(verifyBulkExport(pagesOf<AuditVaultExportPage>('bulk-json'), { trustAnchors: [PIN] }).chains.every((c) => c.heldTo.by === 'page_content')).toBe(true);
  });

  it('takes what audit.vaultCheckpoints.list() returns as is, and fails a checkpoint the walk disagrees with', async () => {
    const { client } = clientServing([listed()]);
    const page = await client.audit.vaultCheckpoints.list();
    expect(verifyBulkExport(pagesOf<AuditVaultExportPage>('bulk-json'), { trustAnchors: [PIN], checkpoints: [page] }).chains.filter((c) => c.heldTo.by === 'signed_checkpoint')).toHaveLength(9);
    const edited = listed();
    edited.data.find((r) => r.chain === 'record')!.payloadHash = 'ab'.repeat(32);
    expect(verifyBulkExport(pagesOf<AuditVaultExportPage>('bulk-json'), { trustAnchors: [PIN], checkpoints: [edited] }).verdict).toBe('failed');
  });

  it('compares anchor documents with the chains the walk holds, judged through exportDate', () => {
    const FX_ANCHOR = join(import.meta.dirname, 'fixtures', 'anchors-4.0.0', 'anchors', 'cut.json');
    const result = verifyBulkExport(pagesOf<AuditVaultExportPage>('bulk-json'), {
      trustAnchors: [PIN],
      exportDate: '2026-12-04T17:26:00Z',
      anchorDocuments: [{ source: 'cut.json', document: json(FX_ANCHOR) }],
    });
    expect(result.anchors).toMatchObject({ judgedThroughIat: 1796405159, judgedThroughSource: 'exportDate', counts: { notComparable: 1 } });
    expect(result.anchors.verdicts[0]).toMatchObject({ chainKey: '611beb82-9c8f-4d75-9288-444f15ff73a3', reason: 'key_unknown' });
    expectTypeOf(result.anchors).toEqualTypeOf<WalkAnchorsReport>();
  });
});

describe('compliance.exportSchemaChainPages() into verifySchemaChainExport', () => {
  it('verifies the walk under the pin, held to the org its entries sign and to --expectedEntryCount', async () => {
    const served = pagesOf<SchemaChainExport>('schema-json');
    const { client, requests } = clientServing(served);
    const pages = await collect(client.compliance.exportSchemaChainPages({ orgId: '01a23f95-ffb9-7fd5-99db-01662f3642a7' }));
    expect(pages).toEqual(served);
    expect(requests().map((u) => u.pathname)).toEqual(Array(3).fill('/v1/audit-vault/schema-chain/export'));
    expect(requests().map((u) => u.searchParams.get('cursor'))).toEqual([null, served[0]!.nextCursor, served[1]!.nextCursor]);

    const result = verifySchemaChainExport(pages, { trustAnchors: [PIN] });
    expect(result).toMatchObject({
      kind: 'schema-chain',
      verdict: 'trusted',
      orgId: '01a23f95-ffb9-7fd5-99db-01662f3642a7',
      orgIdSource: 'signed',
      checkpointKey: 'aae1d7f9-6a48-87e2-9ef7-2a245584c602',
      serverStatement: { chainIntegrity: true, total: 8 },
    });
    expect(schemaCheckpointKey(result.orgId)).toBe(result.checkpointKey);
    expectTypeOf(result).toEqualTypeOf<VerifySchemaChainExportResult>();
    expect(verifySchemaChainExport(pages, { trustAnchors: [PIN], expectedEntryCount: 8 }).verdict).toBe('trusted');
    expect(verifySchemaChainExport(pages, { trustAnchors: [PIN], expectedEntryCount: 9 }).verdict).toBe('failed');
  });
});

describe('verifyExport: anchorDocuments, complianceRecords, coverage and acknowledgements', () => {
  const MLDSA_PIN = json<{ mlDsa87: string }>(join(FX, 'pins.json')).mlDsa87;
  const exportAt = (path: string) => json<RecordAuditExport>(join(FX, path));
  const anchor = (path: string): AnchorDocumentInput => {
    const key = anchorObjectKeyOfPath(path);
    return { source: path, document: json(join(FX, path)), ...(key !== undefined ? { objectKey: key } : {}) };
  };
  const READ_AT = '2026-12-03T08:11:44.366Z';
  const BUCKET = 'anchors/bucket/vault-anchors/default/611beb82-9c8f-4d75-9288-444f15ff73a3/2.json';

  it('agrees with an anchor from the bucket, its key read from its path, and holds the coverage fields', () => {
    expect(anchorObjectKeyOfPath(BUCKET)).toBe('vault-anchors/default/611beb82-9c8f-4d75-9288-444f15ff73a3/2.json');
    const result = verifyExport(exportAt('anchors/export.json'), { trustAnchors: [MLDSA_PIN], anchorDocuments: [anchor(BUCKET)] });
    expect(result.verdict).toBe('trusted');
    expect(result.optionalChecks.anchors).toBe('applied');
    expect(result.anchors.counts).toEqual({ agree: 1, disagree: 0, accounted: 0, notComparable: 0 });
    expect(result.checkpointCoverage.applicability).toBe('applied');
    const none = verifyExport(exportAt('anchors/export.json'), { trustAnchors: [MLDSA_PIN] });
    expect(none.anchors.applicability).toBe('skipped_no_input');
  });

  it('fails ANCHOR_CHAIN_CUT on an anchor above the last entry, unless a verified acknowledgement accounts for it', () => {
    const cut = verifyExport(exportAt('anchors/export.json'), { trustAnchors: [MLDSA_PIN], anchorDocuments: [anchor('anchors/cut.json')] });
    expect(cut).toMatchObject({ verdict: 'failed', brokenAt: { code: 'ANCHOR_CHAIN_CUT', position: 5 } });
    const ackedAt = (exportDate?: string) =>
      verifyExport(exportAt('anchors/export-acknowledged.json'), {
        trustAnchors: [MLDSA_PIN],
        anchorDocuments: [anchor('anchors/cut.json'), anchor('anchors/late.json')],
        ...(exportDate !== undefined ? { exportDate } : {}),
      });
    // Without the caller's read time the export's own unsigned time cannot set an anchor aside.
    expect(ackedAt().verdict).toBe('unanchored');
    expect(ackedAt().capped.map((c) => c.reason)).toEqual(['read_time_not_given']);
    const acked = ackedAt(READ_AT);
    expect(acked.verdict).toBe('trusted');
    expect(acked.acknowledgedRewinds).toMatchObject({ present: 1, verified: 1 });
    expect(acked.anchors.counts).toEqual({ agree: 0, disagree: 0, accounted: 1, notComparable: 1 });
    expect(acked.anchors.verdicts.find((v) => v.kind === 'not_comparable')).toMatchObject({ reason: 'signed_after_read' });
  });

  it('takes the caller\'s read time and the acknowledgements option through to verify-core, and refuses a read time earlier than a signed one', () => {
    const exp = exportAt('anchors/export.json');
    expect(() => verifyExport(exp, { trustAnchors: [MLDSA_PIN], exportDate: '2020-01-01T00:00:00Z' })).toThrow(/is earlier than the entry at position 1/);
    const result = verifyExport(exportAt('anchors/export-acknowledged.json'), { trustAnchors: [MLDSA_PIN], exportDate: READ_AT, acknowledgements: [] });
    expect(result.capped).toEqual([]);
    expect(result.suppliedAcknowledgements).toMatchObject({ present: 0 });
    expectTypeOf(result.capped).toEqualTypeOf<VerdictCap[]>();
    expectTypeOf<VerdictCapReason>().toEqualTypeOf<VerdictCap['reason']>();
  });

  it('holds a compliance record\'s body, as compliance.getRecord() returns it, to the contentHash its entry signs', () => {
    const record = (name: string) => json<ComplianceRecord>(join(FX, 'attestation', name));
    const exp = exportAt('attestation/export.json');
    const matched = verifyExport(exp, { trustAnchors: [MLDSA_PIN], complianceRecords: [record('compliance-record.json')] });
    expect(matched.verdict).toBe('trusted');
    expect(matched.attestations.entries.map((e) => e.body)).toEqual(['matched']);
    expect(verifyExport(exp, { trustAnchors: [MLDSA_PIN] }).attestations.applicability).toBe('skipped_no_input');
    expect(verifyExport(exp, { trustAnchors: [MLDSA_PIN], complianceRecords: [record('compliance-record-edited.json')] }).brokenAt?.code).toBe('CONTENT_HASH_MISMATCH');
    const list = { data: [record('compliance-record.json'), record('compliance-record-unsigned.json')] };
    expect(readComplianceRecords(list)).toHaveLength(2);
    expect(verifyExport(exp, { trustAnchors: [MLDSA_PIN], complianceRecords: list }).brokenAt?.code).toBe('CONTENT_ROW_UNSIGNED');
  });
});

describe('@agledger/sdk/verify: the walk and evidence values are verify-core\'s', () => {
  it('re-exports anchorObjectKeyOfPath, readComplianceRecords and schemaCheckpointKey as they are', () => {
    expect(anchorObjectKeyOfPath).toBe(core.anchorObjectKeyOfPath);
    expect(readComplianceRecords).toBe(core.readComplianceRecords);
    expect(schemaCheckpointKey).toBe(core.schemaCheckpointKey);
  });
});
