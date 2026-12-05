import { describe, it, expect, expectTypeOf, vi } from 'vitest';
import { AgledgerClient } from '../client.js';
import { AgledgerApiError, StreamHeldBackError } from '../errors.js';
import type {
  AuditVaultAcknowledgedRewind,
  AuditVaultExportPage,
  ComplianceExport,
  HeldBy,
  SchemaChainExport,
  SystemHealth,
  VaultScanGlobalChains,
  VaultScanResult,
  VisibilityCeiling,
} from '../types.js';

const holder: HeldBy = { pid: 4242, applicationName: 'pg_dump', state: 'active', backendType: 'client backend' };

function serving(...bodies: Array<{ status?: number; body: unknown }>) {
  const fetch = vi.fn();
  for (const b of bodies) {
    const status = b.status ?? 200;
    fetch.mockResolvedValueOnce({ ok: status < 400, status, json: async () => b.body, headers: new Headers() });
  }
  const client = new AgledgerClient({
    apiKey: 'agl_adm_test',
    baseUrl: 'https://agledger.test',
    fetch: fetch as unknown as typeof globalThis.fetch,
  });
  const waits: number[] = [];
  (client as unknown as { http: { sleep: (ms: number) => Promise<void> } }).http.sleep = async (ms: number) => {
    waits.push(ms);
  };
  return { client, fetch, waits };
}

const heldPage = (retryAfterSeconds: number) => ({
  data: [],
  hasMore: true,
  nextCursor: 'c1',
  heldBack: true,
  holdbackSeconds: retryAfterSeconds,
  retryAfterSeconds,
  heldBy: holder,
});

describe('API 4.0.0 export, health and scan fields', () => {
  it('types heldBy, cursor and acknowledgedRewinds the way the wire carries them', () => {
    expectTypeOf<AuditVaultExportPage['heldBy']>().toEqualTypeOf<HeldBy | null>();
    expectTypeOf<NonNullable<AuditVaultExportPage['exportMetadata']['cursor']>>().toEqualTypeOf<string>();
    expectTypeOf<NonNullable<AuditVaultExportPage['exportMetadata']['acknowledgedRewinds']>>().toEqualTypeOf<
      AuditVaultAcknowledgedRewind[]
    >();
    expectTypeOf<AuditVaultAcknowledgedRewind['coveredRanges'][number]>().toEqualTypeOf<{
      recordId: string;
      lo: number;
      hi: number;
      finding: string;
    }>();
    expectTypeOf<SchemaChainExport['exportMetadata']['cursor']>().toEqualTypeOf<string | null | undefined>();
    expectTypeOf<HeldBy['applicationName']>().toEqualTypeOf<string | null>();
    expectTypeOf<ComplianceExport['holdbackSeconds']>().toEqualTypeOf<number | undefined>();
    expectTypeOf<ComplianceExport['heldBy']>().toEqualTypeOf<HeldBy | null | undefined>();
    expectTypeOf<SystemHealth['visibilityCeiling']>().toEqualTypeOf<VisibilityCeiling | null | undefined>();
    expectTypeOf<VaultScanResult['uncheckedRecordsTruncated']>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<VaultScanGlobalChains['uncheckedChainsTruncated']>().toEqualTypeOf<boolean | undefined>();
  });

  it('waits a full 300 seconds on a held-back page, with no cap below the Server maximum', async () => {
    const { client, waits } = serving(
      { body: heldPage(300) },
      { body: { data: [{ n: 1 }], hasMore: false, nextCursor: null, heldBack: false, holdbackSeconds: 0, retryAfterSeconds: null, heldBy: null } },
    );
    const pages: AuditVaultExportPage[] = [];
    for await (const p of client.compliance.exportAuditVaultPages()) pages.push(p);
    expect(waits).toEqual([300_000]);
    expect(pages[0]?.heldBy).toEqual(holder);
    expect(pages.at(-1)?.heldBy).toBeNull();
  });

  it('names the session holding the ceiling when it gives up on a hold past 300 seconds', async () => {
    const { client } = serving({ body: heldPage(301) });
    const caught = await (async () => {
      try {
        for await (const p of client.compliance.exportAuditVaultPages()) void p;
      } catch (e) {
        return e;
      }
    })();
    expect(caught).toBeInstanceOf(StreamHeldBackError);
    expect((caught as StreamHeldBackError).heldBy).toEqual(holder);
    expect((caught as StreamHeldBackError).message).toContain('pid 4242 pg_dump');
  });

  it('does not resend the proof route 409 that says retryable false, and reads the two 404s apart', async () => {
    const conflict = serving({
      status: 409,
      body: { error: 'CHECKPOINT_LOG_TAMPERED', detail: 'The log does not reproduce the signed root.', retryable: false },
    });
    const err = await conflict.client.audit.orgReadsCheckpoints.proof('cp-1', 0).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AgledgerApiError);
    expect((err as AgledgerApiError).status).toBe(409);
    expect((err as AgledgerApiError).retryable).toBe(false);
    expect(conflict.fetch).toHaveBeenCalledTimes(1);

    const notFound = serving({ status: 404, body: { error: 'NOT_FOUND', detail: 'Leaf not found: tree size 4, valid range 0..3' } });
    await expect(notFound.client.audit.orgReadsCheckpoints.proof('cp-1', 9)).rejects.toMatchObject({ status: 404 });
    expect(notFound.fetch).toHaveBeenCalledTimes(1);
  });
});
