import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AgledgerClient } from '../client.js';

function mockFetch(body: unknown = {}, status = 200) {
  return vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body),
    headers: new Headers(),
  });
}

function lastCall(fetch: ReturnType<typeof vi.fn>) {
  const call = fetch.mock.calls.at(-1);
  if (!call) throw new Error('fetch was not called');
  const [url, init] = call as [string, RequestInit];
  const u = new URL(url);
  return {
    method: init.method,
    path: u.pathname,
    query: Object.fromEntries(u.searchParams),
    body: init.body ? (JSON.parse(init.body as string) as unknown) : undefined,
    headers: init.headers as Record<string, string>,
  };
}

describe('typed methods for the performer, federation operations, certificate and issuer routes', () => {
  let fetch: ReturnType<typeof vi.fn>;
  let client: AgledgerClient;

  beforeEach(() => {
    fetch = mockFetch({ data: [], hasMore: false });
    client = new AgledgerClient({
      apiKey: 'agl_adm_test',
      baseUrl: 'https://agledger.test',
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
  });

  it('records.decline posts the reason, with an idempotency key and the delegation header', async () => {
    await client.records.decline('rec-1', 'cannot meet the deadline', { onBehalfOf: 'jws' });
    const c = lastCall(fetch);
    expect(c.method).toBe('POST');
    expect(c.path).toBe('/v1/records/rec-1/decline');
    expect(c.body).toEqual({ reason: 'cannot meet the deadline' });
    expect(c.headers['AGLedger-On-Behalf-Of']).toBe('jws');
    expect(c.headers['Idempotency-Key']).toBeTruthy();
  });

  it('records.performerResponse posts the answer and leaves an absent statement out', async () => {
    await client.records.performerResponse('rec-1', 'ACKNOWLEDGED');
    expect(lastCall(fetch).path).toBe('/v1/records/rec-1/performer-response');
    expect(lastCall(fetch).body).toEqual({ response: 'ACKNOWLEDGED' });
    await client.records.performerResponse('rec-1', 'CONTESTED', 'the amount is wrong', { idempotencyKey: 'k1' });
    expect(lastCall(fetch).body).toEqual({ response: 'CONTESTED', statement: 'the amount is wrong' });
    expect(lastCall(fetch).headers['Idempotency-Key']).toBe('k1');
  });

  it('records.search and counts send sharedWithPeer', async () => {
    await client.records.search({ sharedWithPeer: 'hub-1' });
    expect(lastCall(fetch).query.sharedWithPeer).toBe('hub-1');
    fetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: [], groupBy: [], total: 0, groupCount: 0, truncated: false }), headers: new Headers() });
    await client.records.counts({ sharedWithPeer: 'hub-1' });
    expect(lastCall(fetch).path).toBe('/v1/records/counts');
    expect(lastCall(fetch).query.sharedWithPeer).toBe('hub-1');
  });

  it('schemas.disableVersion and enableVersion patch the version route with the scope in the query', async () => {
    await client.schemas.disableVersion('t-v1', 2, { publisher: 'acme', orgId: 'org-1' });
    let c = lastCall(fetch);
    expect([c.method, c.path, c.query, c.body]).toEqual([
      'PATCH',
      '/v1/schemas/t-v1/versions/2/disable',
      { publisher: 'acme', orgId: 'org-1' },
      {},
    ]);
    await client.schemas.enableVersion('t-v1', 2);
    c = lastCall(fetch);
    expect([c.method, c.path, c.query]).toEqual(['PATCH', '/v1/schemas/t-v1/versions/2/enable', {}]);
  });

  it('schemas.getManifest sends version beside publisher', async () => {
    await client.schemas.getManifest('t-v1', { publisher: 'local', version: 3 });
    const c = lastCall(fetch);
    expect(c.path).toBe('/v1/schemas/t-v1/manifest');
    expect(c.query).toEqual({ publisher: 'local', version: '3' });
    await client.schemas.getManifest('t-v1');
    expect(lastCall(fetch).query).toEqual({});
  });

  it('scitt.listCheckpoints and getConsistencyProof send their query', async () => {
    await client.scitt.listCheckpoints({ treeSize: 4, limit: 10, cursor: 'c' });
    let c = lastCall(fetch);
    expect([c.method, c.path, c.query]).toEqual(['GET', '/v1/scitt/checkpoints', { treeSize: '4', limit: '10', cursor: 'c' }]);
    await client.scitt.getConsistencyProof({ first: 2, second: 5 });
    c = lastCall(fetch);
    expect([c.method, c.path, c.query]).toEqual(['GET', '/v1/scitt/consistency-proof', { first: '2', second: '5' }]);
  });

  it('compliance.exportSchemaChain sends orgId, serverWide and paging', async () => {
    await client.compliance.exportSchemaChain({ serverWide: true, limit: 50, cursor: 'x' });
    const c = lastCall(fetch);
    expect([c.method, c.path, c.query]).toEqual([
      'GET',
      '/v1/audit-vault/schema-chain/export',
      { serverWide: 'true', limit: '50', cursor: 'x' },
    ]);
  });

  it('admin certificate and issuer routes', async () => {
    await client.admin.listEphemeralCerts({ agentId: 'a1', includeExpired: true, includeRevoked: true, trustedIssuerId: 'ti' });
    let c = lastCall(fetch);
    expect([c.method, c.path]).toEqual(['GET', '/v1/admin/ephemeral-certs']);
    expect(c.query).toEqual({ agentId: 'a1', includeExpired: 'true', includeRevoked: 'true', trustedIssuerId: 'ti' });

    await client.admin.revokeAgentCerts('agent-1');
    c = lastCall(fetch);
    expect([c.method, c.path, c.body]).toEqual(['POST', '/v1/admin/agents/agent-1/revoke-certs', {}]);

    await client.admin.getIssuer();
    c = lastCall(fetch);
    expect([c.method, c.path]).toEqual(['GET', '/v1/admin/issuer']);

    await client.admin.announceIssuerChange({ issuer: 'https://new.example', note: 'move' });
    c = lastCall(fetch);
    expect([c.method, c.path, c.body]).toEqual(['POST', '/v1/admin/issuer/change', { issuer: 'https://new.example', note: 'move' }]);

    await client.admin.withdrawIssuerChange();
    c = lastCall(fetch);
    expect([c.method, c.path, c.body]).toEqual(['POST', '/v1/admin/issuer/change/withdraw', {}]);
    await client.admin.withdrawIssuerChange({ note: 'changed my mind' });
    expect(lastCall(fetch).body).toEqual({ note: 'changed my mind' });
  });

  it('federationAdmin dead letters, legs and peer routes', async () => {
    await client.federationAdmin.listDlq({ peerHubId: 'p', recordId: 'r', limit: 5 });
    let c = lastCall(fetch);
    expect([c.method, c.path, c.query]).toEqual(['GET', '/federation/v1/admin/dlq', { peerHubId: 'p', recordId: 'r', limit: '5' }]);

    await client.federationAdmin.getDlqEntry('d1');
    c = lastCall(fetch);
    expect([c.method, c.path]).toEqual(['GET', '/federation/v1/admin/dlq/d1']);

    await client.federationAdmin.discardDlq('d1', { reason: 'peer retired' });
    c = lastCall(fetch);
    expect([c.method, c.path, c.body]).toEqual(['POST', '/federation/v1/admin/dlq/d1/discard', { reason: 'peer retired' }]);
    await client.federationAdmin.discardDlq('d1');
    expect(lastCall(fetch).body).toEqual({});

    await client.federationAdmin.recoverDlq({ dryRun: true, peerHubId: 'p', recordId: 'r' });
    c = lastCall(fetch);
    expect([c.method, c.path, c.body]).toEqual(['POST', '/federation/v1/admin/dlq/recover', { dryRun: true, peerHubId: 'p', recordId: 'r' }]);

    await client.federationAdmin.listLegs({ peerHubId: 'p', kind: 'signal', reason: 'retry_exhausted', recordId: 'r' });
    c = lastCall(fetch);
    expect([c.method, c.path, c.query]).toEqual([
      'GET',
      '/federation/v1/admin/legs',
      { peerHubId: 'p', kind: 'signal', reason: 'retry_exhausted', recordId: 'r' },
    ]);

    await client.federationAdmin.listPeerRecords('p', { status: 'failed', kind: 'dispute', recordId: 'r' });
    c = lastCall(fetch);
    expect([c.method, c.path, c.query]).toEqual([
      'GET',
      '/federation/v1/admin/peers/p/records',
      { status: 'failed', kind: 'dispute', recordId: 'r' },
    ]);

    await client.federationAdmin.pausePeer('p', { reason: 'maintenance' });
    c = lastCall(fetch);
    expect([c.method, c.path, c.body]).toEqual(['POST', '/federation/v1/admin/peers/p/pause', { reason: 'maintenance' }]);
    await client.federationAdmin.pausePeer('p');
    expect(lastCall(fetch).body).toEqual({});

    await client.federationAdmin.resumePeer('p');
    c = lastCall(fetch);
    expect([c.method, c.path, c.body]).toEqual(['POST', '/federation/v1/admin/peers/p/resume', {}]);

    await client.federationAdmin.resendToPeer('p', { dryRun: true, since: '2026-01-01T00:00:00Z', limit: 10 });
    c = lastCall(fetch);
    expect([c.method, c.path, c.body]).toEqual([
      'POST',
      '/federation/v1/admin/peers/p/resend',
      { dryRun: true, since: '2026-01-01T00:00:00Z', limit: 10 },
    ]);
    await client.federationAdmin.resendToPeer('p');
    expect(lastCall(fetch).body).toEqual({});
  });

  it('path segments are encoded', async () => {
    await client.federationAdmin.getDlqEntry('a/b');
    expect(lastCall(fetch).path).toBe('/federation/v1/admin/dlq/a%2Fb');
  });
});
