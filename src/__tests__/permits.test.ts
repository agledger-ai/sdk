import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AgledgerClient, actionDigest } from '../index.js';
import { UUID_BODY_FIELDS, withLowercaseIds } from '../body-uuids.js';

function mockClient(response: unknown = { id: 'r', status: 'APPROVED' }) {
  const fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: vi.fn().mockResolvedValue(response), headers: new Headers() });
  const client = new AgledgerClient({ apiKey: 'test_key', baseUrl: 'https://agledger.test', fetch: fetch as unknown as typeof globalThis.fetch, maxRetries: 0 });
  const sent = (): { url: string; method: string; body: unknown; headers: Record<string, string> } => {
    const [url, init] = fetch.mock.calls.at(-1) as [string, RequestInit];
    return { url, method: init.method as string, body: init.body === undefined ? undefined : JSON.parse(init.body as string), headers: init.headers as Record<string, string> };
  };
  return { client, sent };
}

const ID = '01a2a98b-4511-7737-b880-6955d4267fea';

describe('permits', () => {
  it('creates one with requestedBy as the party the key authenticated', async () => {
    const { client, sent } = mockClient();
    await client.records.create({
      type: 'permit-generic-v1',
      requestedBy: { subject: 'user:alice@example.com', issuer: 'https://idp.example.com' },
      criteria: { action: 'payments.refund', target: 'order:4711' },
    });
    expect(sent().body).toMatchObject({ requestedBy: { subject: 'user:alice@example.com', issuer: 'https://idp.example.com' } });
  });

  it('approves, denies and revokes on their own routes, with the statement each signs', async () => {
    const { client, sent } = mockClient();
    await client.records.approve(ID, 'Return confirmed');
    expect(sent()).toMatchObject({ method: 'POST', url: `https://agledger.test/v1/records/${ID}/approve`, body: { note: 'Return confirmed' } });
    await client.records.approve(ID);
    expect(sent().body).toEqual({});
    await client.records.deny(ID, 'Out of policy');
    expect(sent()).toMatchObject({ url: `https://agledger.test/v1/records/${ID}/deny`, body: { reason: 'Out of policy' } });
    await client.records.revoke(ID, 'No longer needed');
    expect(sent()).toMatchObject({ url: `https://agledger.test/v1/records/${ID}/revoke`, body: { reason: 'No longer needed' } });
  });

  it('redeems with the digest of the action and the id of this use', async () => {
    const criteria = { action: 'payments.refund', target: 'order:4711', parameters: { amountMinor: 12500, currency: 'EUR' }, reason: 'Goods returned undamaged' };
    const { client, sent } = mockClient({ recordId: ID, replayed: false, redemptionNumber: 1 });
    const use = await client.records.redeem(ID, { actionDigest: actionDigest(criteria), requestId: 'refund-4711-attempt-1' });
    expect(sent()).toMatchObject({
      method: 'POST',
      url: `https://agledger.test/v1/records/${ID}/redeem`,
      body: { actionDigest: 'd3cf7dfb9452e16605ace3e6050dc4faf468d308b45cb36040decee28fb56537', requestId: 'refund-4711-attempt-1' },
    });
    expect(use.redemptionNumber).toBe(1);
  });

  it('carries a delegation on the four permit calls', async () => {
    const { client, sent } = mockClient();
    for (const call of [
      () => client.records.approve(ID, undefined, { onBehalfOf: 'h.p.s' }),
      () => client.records.deny(ID, undefined, { onBehalfOf: 'h.p.s' }),
      () => client.records.revoke(ID, undefined, { onBehalfOf: 'h.p.s' }),
      () => client.records.redeem(ID, { actionDigest: 'ab'.repeat(32), requestId: 'u1' }, { onBehalfOf: 'h.p.s' }),
    ]) {
      await call();
      expect(sent().headers['AGLedger-On-Behalf-Of']).toBe('h.p.s');
    }
  });

  it('reads the evidence, the approver queue and the permits for one action', async () => {
    const { client, sent } = mockClient({ data: [], hasMore: false });
    await client.records.getPermitEvidence(ID);
    expect(sent()).toMatchObject({ method: 'GET', url: `https://agledger.test/v1/records/${ID}/permit-evidence` });
    await client.records.search({ awaitingActor: 'approver' });
    expect(sent().url).toBe('https://agledger.test/v1/records/search?awaitingActor=approver');
    await client.records.search({ actionDigest: 'ab'.repeat(32), status: 'APPROVED' });
    expect(sent().url).toContain(`actionDigest=${'ab'.repeat(32)}`);
  });

  it('reads and replaces the gate policy, naming the org in the query for a platform key', async () => {
    const { client, sent } = mockClient({ orgId: ID, routes: [] });
    await client.admin.getGatePolicy();
    expect(sent()).toMatchObject({ method: 'GET', url: 'https://agledger.test/v1/admin/gate/policy' });
    const route = { path: { prefix: '/v1/refunds' }, type: 'permit-http-request-v1', boundHeaders: ['content-type'], body: 'full' as const, caller: { subjectHeader: 'x-user' } };
    await client.admin.setGatePolicy({ routes: [route], orgId: ID });
    expect(sent()).toMatchObject({ method: 'PUT', url: `https://agledger.test/v1/admin/gate/policy?orgId=${ID}`, body: { routes: [route] } });
    await client.admin.setGatePolicy({ routes: [] });
    expect(sent()).toMatchObject({ url: 'https://agledger.test/v1/admin/gate/policy', body: { routes: [] } });
  });
});

describe('identifier fields in a request body', () => {
  const UPPER = ID.toUpperCase();

  it('lists exactly the body fields the spec types as a UUID', () => {
    const manifest = JSON.parse(readFileSync(resolve(import.meta.dirname, 'routes.json'), 'utf8')) as { routes: Array<{ method: string; path: string; uuidBodyFields?: string[] }> };
    const spec = manifest.routes.filter((r) => r.uuidBodyFields !== undefined).map((r) => `${r.method} ${r.path}: ${r.uuidBodyFields!.join(',')}`).sort();
    const table = UUID_BODY_FIELDS.map(([method, re, fields]) => {
      const route = manifest.routes.find((r) => r.method === method && re.test(r.path.replaceAll(/\{[^}]+\}/g, 'x')));
      return `${method} ${route?.path ?? re.source}: ${[...fields].sort().join(',')}`;
    }).sort();
    expect(table).toEqual(spec);
  });

  it('go out in lowercase, and nothing else in the body changes', async () => {
    const { client, sent } = mockClient({ data: [] });
    await client.records.batchGet([UPPER]);
    expect(sent().body).toEqual({ ids: [ID] });
    const params = {
      type: 'permit-generic-v1',
      principalAgentId: UPPER,
      dependsOn: [UPPER],
      requestedBy: { subject: 'user:alice', agentId: UPPER },
      criteria: { target: UPPER },
      metadata: { ref: UPPER },
    };
    await client.records.create(params);
    expect(sent().body).toEqual({ ...params, principalAgentId: ID, dependsOn: [ID], requestedBy: { subject: 'user:alice', agentId: ID } });
    // The caller's own object is as it was given.
    expect(params.principalAgentId).toBe(UPPER);
    expect(params.requestedBy.agentId).toBe(UPPER);
  });

  it('returns the body itself when nothing needs folding, and leaves other routes alone', () => {
    const body = { ids: [ID] };
    expect(withLowercaseIds('POST', '/v1/records/batch', body)).toBe(body);
    const other = { reason: UPPER };
    expect(withLowercaseIds('POST', `/v1/records/${ID}/cancel`, other)).toBe(other);
    expect(withLowercaseIds('POST', '/v1/records', { requestedBy: 'alice', performerAgentId: 'not-a-uuid' })).toEqual({ requestedBy: 'alice', performerAgentId: 'not-a-uuid' });
    expect(withLowercaseIds('POST', '/v1/records/bulk', { records: [{ principalAgentId: UPPER }, { principalAgentId: ID }] })).toEqual({ records: [{ principalAgentId: ID }, { principalAgentId: ID }] });
  });
});
