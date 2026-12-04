import { describe, it, expect, expectTypeOf, vi, beforeEach } from 'vitest';
import { AgledgerClient } from '../client.js';
import type {
  AuditChainFailureCode,
  AuditChainIntegrityReasonCode,
  AuditEntryBatchProof,
  AuditExportEntry,
  AuditExportHistorySeal,
  AuditSignatureCoverage,
  AuditVaultExportPage,
  ConformanceResponse,
  RecordAuditExport,
  SchemaChainExport,
  SignedStatement,
  SignedStatementAttestation,
  VaultBatchHead,
  VaultHistorySealList,
  VaultHistorySealProof,
  VaultScanBreakReason,
  VaultScanHistorySealFindingClass,
  VaultScanResult,
  VaultSigningKeyRetirement,
  WebhookSigningAlg,
} from '../types.js';

function mockFetch(body: unknown = {}) {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: vi.fn().mockResolvedValue(body),
    headers: new Headers(),
  });
}

function lastCall(fetch: ReturnType<typeof vi.fn>) {
  const call = fetch.mock.calls.at(-1);
  if (!call) throw new Error('fetch was not called');
  const [url, init] = call as [string, RequestInit];
  const u = new URL(url);
  return { method: init.method, path: u.pathname, query: Object.fromEntries(u.searchParams) };
}

describe('history seal routes', () => {
  let fetch: ReturnType<typeof vi.fn>;
  let client: AgledgerClient;

  beforeEach(() => {
    fetch = mockFetch();
    client = new AgledgerClient({
      apiKey: 'agl_adm_test',
      baseUrl: 'https://agledger.test',
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
  });

  it('compliance.listHistorySeals reads the whole list and its total', async () => {
    const seal = {
      id: '019fe300-0000-7000-8000-000000000001',
      retiredKeyId: 'kid-es384',
      signingKeyId: 'kid-ml-dsa-87',
      treeSize: 3,
      rootHash: 'a'.repeat(64),
      coseSign1: 'hEOhAS',
      createdAt: '2026-12-03T00:00:00.000000Z',
    };
    fetch = mockFetch({ data: [seal], total: 1 });
    client = new AgledgerClient({ apiKey: 'agl_adm_test', baseUrl: 'https://agledger.test', fetch: fetch as unknown as typeof globalThis.fetch });
    const list = await client.compliance.listHistorySeals();
    expect([lastCall(fetch).method, lastCall(fetch).path, lastCall(fetch).query]).toEqual(['GET', '/v1/audit-vault/history-seals', {}]);
    expect(list).toEqual({ data: [seal], total: 1 });
    expectTypeOf(list).toEqualTypeOf<VaultHistorySealList>();
  });

  it('compliance.getHistorySealProof sends the chain key and encodes the seal id', async () => {
    const proof = await client.compliance.getHistorySealProof('seal/1', '00000000-0000-0000-0000-000000000000');
    expect([lastCall(fetch).method, lastCall(fetch).path, lastCall(fetch).query]).toEqual([
      'GET',
      '/v1/audit-vault/history-seals/seal%2F1/proof',
      { chainKey: '00000000-0000-0000-0000-000000000000' },
    ]);
    expectTypeOf(proof).toEqualTypeOf<VaultHistorySealProof>();
    expectTypeOf<VaultHistorySealProof['leaf']>().toEqualTypeOf<{ chainKey: string; chainPosition: number; entryHash: string }>();
  });
});

describe('Server 4.0.0 vault response types', () => {
  it('a Signed Statement reads what attests its head entry', () => {
    expectTypeOf<SignedStatement['attestation']>().toEqualTypeOf<SignedStatementAttestation>();
    expectTypeOf<SignedStatementAttestation>().toEqualTypeOf<{
      state: 'signed' | 'pending_batch' | 'unsigned';
      batchId: string | null;
    }>();
  });

  it('signature coverage counts entries a batch head does not cover yet', () => {
    expectTypeOf<AuditSignatureCoverage['pendingBatch']>().toEqualTypeOf<number>();
  });

  it('every page of the bulk and schema-chain exports states its read time', () => {
    expectTypeOf<AuditVaultExportPage['exportMetadata']['exportDate']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<SchemaChainExport['exportMetadata']['exportDate']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<SchemaChainExport['exportMetadata']['batchHeads']>().toEqualTypeOf<VaultBatchHead[] | undefined>();
    expectTypeOf<SchemaChainExport['exportMetadata']['historySeals']>().toEqualTypeOf<AuditExportHistorySeal[] | undefined>();
  });

  it('an audit export carries batch proofs, batch heads and history seals', () => {
    expectTypeOf<AuditExportEntry['integrity']['batch']>().toEqualTypeOf<AuditEntryBatchProof | undefined>();
    expectTypeOf<RecordAuditExport['exportMetadata']['batchHeads']>().toEqualTypeOf<VaultBatchHead[] | undefined>();
    expectTypeOf<RecordAuditExport['exportMetadata']['historySeals']>().toEqualTypeOf<AuditExportHistorySeal[] | undefined>();
    expectTypeOf<AuditExportHistorySeal['proof']>().toEqualTypeOf<{
      leaf: { chainKey: string; chainPosition: number; entryHash: string };
      leafIndex: number;
      auditPath: string[];
    } | null>();
  });

  it('the batch failure codes are reasons on the export and on a scan', () => {
    for (const code of ['batch_unattested', 'batch_leaf_mismatch', 'batch_head_invalid'] as const) {
      expectTypeOf(code).toExtend<AuditChainIntegrityReasonCode>();
      expectTypeOf(code).toExtend<AuditChainFailureCode>();
      expectTypeOf(code).toExtend<VaultScanBreakReason>();
    }
  });

  it('a vault scan reads its history-seal check, and a retirement the seal it wrote', () => {
    expectTypeOf<NonNullable<VaultScanResult['historySeals']>['counts']>().toEqualTypeOf<
      Partial<Record<VaultScanHistorySealFindingClass, number>> | undefined
    >();
    expectTypeOf<VaultSigningKeyRetirement['historySeal']>().toEqualTypeOf<
      { id: string; treeSize: number; rootHash: string } | null | undefined
    >();
  });

  it('conformance reads the agent key algorithms and the signing cadence', () => {
    type Capabilities = NonNullable<ConformanceResponse['capabilities']>;
    expectTypeOf<Capabilities['agentKeyAlgorithms']>().toEqualTypeOf<string[] | undefined>();
    expectTypeOf<Capabilities['vaultSigningCadence']>().toEqualTypeOf<'per-entry' | 'batched' | (string & {}) | undefined>();
  });

  it('a webhook signs under any of the Server vault key algorithms', () => {
    expectTypeOf<WebhookSigningAlg>().toEqualTypeOf<
      'hmac' | 'ed25519' | 'ecdsa-p256-sha256' | 'ecdsa-p384-sha384' | 'ml-dsa-65' | 'ml-dsa-87'
    >();
  });
});
