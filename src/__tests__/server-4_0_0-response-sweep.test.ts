import { describe, it, expect, expectTypeOf, vi, beforeEach } from 'vitest';
import { AgledgerClient } from '../client.js';
import type {
  AgentCard,
  AgentCardActionsParams,
  AgentCardExtension,
  AgentCardSchemaManagementParams,
  AuditEntryBatchProof,
  AuditVaultExportEntry,
  AuditVaultExportPage,
  BatchGetRecordsResult,
  CoSignRequestResult,
  DeactivateResult,
  DisputeAutoReadjudication,
  OpsSummary,
  OrgReadsCheckpointingSchedule,
  RecordReadCompletion,
  SchemaDiffChange,
  SchemaCompatibilitySide,
  SchemaPreviewError,
  SchemaPreviewResult,
  TypeSchema,
  VaultBatchHead,
  VaultScanBreakReason,
  VaultScanFirstFindingReason,
  VaultScanGlobalChains,
  VaultScanJob,
  VaultScanResult,
  VaultScanUncheckedChain,
  VaultScanUncheckedRecord,
} from '../types.js';

/** The literal members of an open union, without its `string & {}` arm. */
type NamedMembers<T> = T extends unknown ? (string extends T ? never : T) : never;

function mockFetch(body: unknown = {}) {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: vi.fn().mockResolvedValue(body),
    headers: new Headers(),
  });
}

function sentHeaders(fetch: ReturnType<typeof vi.fn>): Record<string, string> {
  const call = fetch.mock.calls.at(-1);
  if (!call) throw new Error('fetch was not called');
  return (call[1] as RequestInit).headers as Record<string, string>;
}

const coSignParams = {
  recordId: 'rec-1',
  recommendation: 'SETTLE' as const,
  outcomeHash: 'sha256-o',
  state: 'FULFILLED',
  performerHubId: 'hub-perf',
  validUntil: '2026-12-05T00:00:00Z',
  idempotencyKey: 'idem-co-sign',
  schemaRef: { publisher: 'local', type: 'notarize-generic-v1', version: '1', manifestDigest: `sha256:${'0'.repeat(64)}` },
};

describe('co-sign request held state', () => {
  let fetch: ReturnType<typeof vi.fn>;
  let client: AgledgerClient;

  beforeEach(() => {
    fetch = mockFetch({ coSigned: true, counterSignature: 'A'.repeat(128), serverTimestamp: 't', state: 'REMEDIATED', stateCompared: false });
    client = new AgledgerClient({ apiKey: 'agl_adm_test', baseUrl: 'https://agledger.test', fetch: fetch as unknown as typeof globalThis.fetch });
  });

  it('sends x-agledger-co-sign-held-state only when heldState is set', async () => {
    await client.federation.submitCoSignRequest(coSignParams);
    expect(sentHeaders(fetch)).not.toHaveProperty('x-agledger-co-sign-held-state');

    const result = await client.federation.submitCoSignRequest(coSignParams, { heldState: 'accept', headers: { 'X-Trace': '1' } });
    expect(sentHeaders(fetch)).toMatchObject({ 'x-agledger-co-sign-held-state': 'accept', 'X-Trace': '1' });
    expect(result).toMatchObject({ state: 'REMEDIATED', stateCompared: false });
  });

  it('types the state the counter-signature covers', () => {
    expectTypeOf<CoSignRequestResult['state']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<CoSignRequestResult['stateCompared']>().toEqualTypeOf<boolean | undefined>();
  });
});

describe('Server 4.0.0 response fields', () => {
  it('a batch read lists the read-transparency leaf of each Record it returned', () => {
    expectTypeOf<BatchGetRecordsResult['recordReads']>().toEqualTypeOf<
      Array<{ recordId: string; recordRead: RecordReadCompletion }> | undefined
    >();
  });

  it('references.addRecordReferences sends the caller key as Idempotency-Key', async () => {
    const fetch = mockFetch({ references: [] });
    const client = new AgledgerClient({ apiKey: 'agl_agt_test', baseUrl: 'https://agledger.test', fetch: fetch as unknown as typeof globalThis.fetch });
    await client.references.addRecordReferences('rec-1', [{ system: 'jira', refType: 'issue', refId: 'X-1' }], { idempotencyKey: 'refs-1' });
    expect(sentHeaders(fetch)['Idempotency-Key']).toBe('refs-1');
  });

  it('a schema preview error carries its recovery hint, and a diff change its directions', () => {
    expectTypeOf<SchemaPreviewError['recoveryHint']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<SchemaDiffChange['breaksBackward']>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<SchemaDiffChange['breaksForward']>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<NonNullable<SchemaPreviewResult['incompatibleWith']>>().toHaveProperty('versionsInScope');
    expectTypeOf<NonNullable<SchemaPreviewResult['incompatibleWith']>['status']>().toEqualTypeOf<'ACTIVE' | 'DISABLED' | undefined>();
    expectTypeOf<NonNullable<NonNullable<SchemaPreviewResult['compiled']>['compatibilityCheck']>['record']>().toEqualTypeOf<SchemaCompatibilitySide>();
    expectTypeOf<SchemaCompatibilitySide['changes'][number]>().toEqualTypeOf<SchemaDiffChange>();
    expectTypeOf<TypeSchema['versionDisabled']>().toEqualTypeOf<boolean | undefined>();
  });

  it('a deactivation counts the certs it revoked', () => {
    expectTypeOf<DeactivateResult['certsRevoked']>().toEqualTypeOf<number | undefined>();
  });

  it('the ops summary reports secret rotation and the org-reads sweep its uncovered leaves', () => {
    expectTypeOf<OpsSummary>().toHaveProperty('secretRotation');
    expectTypeOf<OrgReadsCheckpointingSchedule['uncoveredLeaves']>().toEqualTypeOf<number | undefined>();
    expectTypeOf<VaultScanJob['failure']>().toEqualTypeOf<string | null | undefined>();
  });

  it('a vault scan lists the chains its host could not check apart from the breaks', async () => {
    expectTypeOf<VaultScanResult['uncheckedRecords']>().toEqualTypeOf<VaultScanUncheckedRecord[] | undefined>();
    expectTypeOf<VaultScanUncheckedRecord>().toEqualTypeOf<{ recordId: string; position: number }>();
    expectTypeOf<VaultScanGlobalChains['uncheckedChains']>().toEqualTypeOf<VaultScanUncheckedChain[] | undefined>();
    expectTypeOf<VaultScanUncheckedChain>().toEqualTypeOf<{ chain: 'admin' | 'schema'; orgId: string | null; position: number }>();
    expectTypeOf<'unsupported_algorithm'>().toExtend<VaultScanFirstFindingReason>();
    // The break union is open (`string & {}`), so check its named members only.
    expectTypeOf<'unsupported_algorithm'>().not.toExtend<NamedMembers<VaultScanBreakReason>>();
    expectTypeOf<'signature_invalid'>().toExtend<NamedMembers<VaultScanBreakReason>>();

    const result = {
      recordsScanned: 2, verified: 1, broken: 0, signatureErrors: 0, unsupportedAlgorithm: 1, healthy: true,
      recordsMissingChain: 0, missingChainRecords: [], brokenRecords: [], brokenRecordsTruncated: false,
      uncheckedRecords: [{ recordId: 'rec-1', position: 0 }],
      globalChains: {
        total: 1, verified: 0, broken: 0, signatureErrors: 0, unsupportedAlgorithm: 1,
        uncheckedChains: [{ chain: 'admin', orgId: null, position: 3 }], brokenChains: [], brokenChainsTruncated: false,
      },
    };
    const fetch = mockFetch({ jobId: 'job-1', state: 'completed', result });
    const client = new AgledgerClient({ apiKey: 'agl_plt_test', baseUrl: 'https://agledger.test', fetch: fetch as unknown as typeof globalThis.fetch });
    const job = await client.admin.vault.scan.status('job-1');
    expect(job.result?.uncheckedRecords).toEqual([{ recordId: 'rec-1', position: 0 }]);
    expect(job.result?.globalChains?.uncheckedChains?.[0]).toEqual({ chain: 'admin', orgId: null, position: 3 });
  });

  it('a dispute readjudication can decline to re-check an accepted Record', () => {
    expectTypeOf<'accept_no_readjudication'>().toExtend<NonNullable<DisputeAutoReadjudication['reason']>>();
  });

  it('a vault export entry carries its batch proof and the page its batch heads', async () => {
    expectTypeOf<AuditVaultExportEntry['batch']>().toEqualTypeOf<AuditEntryBatchProof | undefined>();
    expectTypeOf<AuditVaultExportPage['exportMetadata']['batchHeads']>().toEqualTypeOf<VaultBatchHead[] | undefined>();

    const entry = { id: 'e1', entryType: 'AGENT_CREATED', batch: { batchId: 'b1', leafIndex: 0, treeSize: 1, auditPath: [] } };
    const fetch = mockFetch({ data: [entry], exportMetadata: {}, chainMetadata: {}, verificationGuide: {}, hasMore: false, nextCursor: null, heldBack: false, holdbackSeconds: 0, retryAfterSeconds: null });
    const client = new AgledgerClient({ apiKey: 'agl_plt_test', baseUrl: 'https://agledger.test', fetch: fetch as unknown as typeof globalThis.fetch });
    const seen: AuditVaultExportEntry[] = [];
    for await (const e of client.compliance.exportAuditVaultAll()) seen.push(e);
    expect(seen).toEqual([entry]);
  });

  it('the agent card types its extensions and the params two of them carry', async () => {
    expectTypeOf<NonNullable<NonNullable<AgentCard['capabilities']>['extensions']>>().toEqualTypeOf<AgentCardExtension[]>();
    expectTypeOf<AgentCardActionsParams['restOnly']>().toEqualTypeOf<Array<{ action: string; route: string; summary: string }> | undefined>();
    expectTypeOf<AgentCardSchemaManagementParams>().toEqualTypeOf<{
      operations: Array<{ operation: string; method: string; path: string; summary: string }>;
      dryRun: string;
      digestComparison: string;
    }>();

    const card = {
      name: 'AGLedger',
      url: 'https://agledger.test/a2a',
      capabilities: {
        streaming: false,
        extensions: [
          { uri: 'https://agledger.ai/a2a/ext/schema-management/v1', required: false, params: { operations: [], dryRun: 'POST /v1/schemas/preview', digestComparison: 'sha256' } },
        ],
      },
    };
    const fetch = mockFetch(card);
    const client = new AgledgerClient({ apiKey: 'agl_agt_test', baseUrl: 'https://agledger.test', fetch: fetch as unknown as typeof globalThis.fetch });
    const got = await client.a2a.getAgentCard();
    const ext = got.capabilities?.extensions?.find((e) => e.uri.endsWith('/schema-management/v1'));
    expect((ext?.params as AgentCardSchemaManagementParams | undefined)?.dryRun).toBe('POST /v1/schemas/preview');
  });
});
