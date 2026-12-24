import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AgledgerClient } from '../client.js';
import { acceptsOnBehalfOf } from '../http.js';
import { ConfigurationError } from '../errors.js';

/**
 * The routes that take `AGLedger-On-Behalf-Of`. The Server refuses the header
 * with 400 on every other authenticated mutation, so the SDK sends it on
 * exactly these and raises before sending anywhere else.
 */
const EXPECTED = [
  'PATCH /v1/records/{id}',
  'POST /a2a',
  'POST /v1/disputes/{id}/resolve',
  'POST /v1/records',
  'POST /v1/records/bulk',
  'POST /v1/records/{id}/accept',
  'POST /v1/records/{id}/approve',
  'POST /v1/records/{id}/cancel',
  'POST /v1/records/{id}/decline',
  'POST /v1/records/{id}/deny',
  'POST /v1/records/{id}/performer-response',
  'POST /v1/records/{id}/redeem',
  'POST /v1/records/{id}/references',
  'POST /v1/records/{id}/reject',
  'POST /v1/records/{id}/revision',
  'POST /v1/records/{id}/revoke',
  'POST /v1/records/{id}/transition',
  'POST /v1/records/{id}/verdict',
  'POST /v1/records/{recordId}/ai-impact-assessment',
  'POST /v1/records/{recordId}/completions',
  'POST /v1/records/{recordId}/compliance-records',
  'POST /v1/records/{recordId}/dispute',
  'POST /v1/records/{recordId}/dispute/evidence',
  'POST /v1/records/{recordId}/dispute/withdraw',
].sort();

interface RouteEntry {
  method: string;
  path: string;
}
const routes: RouteEntry[] = (
  JSON.parse(readFileSync(resolve(import.meta.dirname, 'routes.json'), 'utf8')) as { routes: RouteEntry[] }
).routes;

describe('AGLedger-On-Behalf-Of routes', () => {
  it('the set of API routes the SDK lets it ride equals the Server list', () => {
    const accepted = routes
      .filter((r) => acceptsOnBehalfOf(r.method, `https://agledger.test${r.path.replaceAll(/\{[^}]+\}/g, 'x')}`))
      .map((r) => `${r.method} ${r.path}`)
      .sort();
    expect(accepted).toEqual(EXPECTED);
  });

  it('every listed route is in the route manifest', () => {
    const all = new Set(routes.map((r) => `${r.method} ${r.path}`));
    expect(EXPECTED.filter((e) => !all.has(e))).toEqual([]);
  });

  function client() {
    const fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ dispute: {} }), headers: new Headers() });
    return {
      fetch,
      c: new AgledgerClient({
        apiKey: 'agl_agt_test',
        baseUrl: 'https://agledger.test',
        fetch: fetch as unknown as typeof globalThis.fetch,
      }),
    };
  }
  const headerOf = (fetch: ReturnType<typeof vi.fn>): string | undefined =>
    ((fetch.mock.calls.at(-1)![1] as RequestInit).headers as Record<string, string>)['AGLedger-On-Behalf-Of'];

  it('sends the header from each typed method that takes it', async () => {
    const o = { onBehalfOf: 'jws' };
    const { fetch, c } = client();
    const calls: Array<() => Promise<unknown>> = [
      () => c.records.create({ type: 't', criteria: {} } as never, o),
      () => c.records.bulkCreate([], o),
      () => c.records.update('r', {}, o),
      () => c.records.transition('r', 'activate', undefined, o),
      () => c.records.cancel('r', undefined, o),
      () => c.records.requestRevision('r', undefined, o),
      () => c.records.accept('r', undefined, o),
      () => c.records.reject('r', undefined, o),
      () => c.records.decline('r', 'no', o),
      () => c.records.performerResponse('r', 'ACKNOWLEDGED', undefined, o),
      () => c.records.submitVerdict('r', { verdict: 'accept' } as never, o),
      () => c.completions.submit('r', { evidence: {} } as never, o),
      () => c.disputes.create('r', { grounds: 'other', reason: 'x' } as never, o),
      () => c.disputes.submitEvidence('r', {} as never, o),
      () => c.disputes.withdraw('r', {}, o),
      () => c.disputes.resolve('d', { outcome: 'UPHELD' } as never, o),
      () => c.compliance.createRecord('r', {} as never, o),
      () => c.compliance.createAssessment('r', {} as never, o),
      () => c.references.addRecordReferences('r', [], o),
      () => c.a2a.call('SendMessage', {}, o),
    ];
    for (const call of calls) {
      fetch.mockClear();
      await call();
      expect(headerOf(fetch), String(call)).toBe('jws');
    }
  });

  it('raises before sending on a method whose route does not take it', async () => {
    const { fetch, c } = client();
    await expect(c.records.get('r', undefined, { onBehalfOf: 'jws' })).rejects.toBeInstanceOf(ConfigurationError);
    await expect(c.webhooks.create({ url: 'https://x', eventTypes: [] } as never, { onBehalfOf: 'jws' })).rejects.toBeInstanceOf(
      ConfigurationError,
    );
    await expect(c.admin.revokeAgentCerts('a', { onBehalfOf: 'jws' })).rejects.toBeInstanceOf(ConfigurationError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('client.request() sends it as given, so a route newer than the SDK can take it', async () => {
    const { fetch, c } = client();
    await c.request('POST', '/v1/records/r/some-future-write', {}, { onBehalfOf: 'jws' });
    expect(headerOf(fetch)).toBe('jws');
  });
});
