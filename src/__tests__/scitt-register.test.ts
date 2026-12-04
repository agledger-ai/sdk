import { describe, it, expect, vi } from 'vitest';
import { AgledgerClient } from '../client.js';

function clientReturning(headers: Record<string, string>) {
  const fetch = vi.fn().mockResolvedValue({
    ok: true,
    status: 201,
    arrayBuffer: vi.fn().mockResolvedValue(new Uint8Array([0xd2, 0x84]).buffer),
    headers: new Headers(headers),
  });
  const client = new AgledgerClient({
    apiKey: 'agl_agt_test',
    baseUrl: 'https://agledger.test',
    fetch: fetch as unknown as typeof globalThis.fetch,
  });
  return { client, fetch };
}

describe('scitt.entries.register', () => {
  it('returns the Receipt with the entry id from the Location header', async () => {
    const { client, fetch } = clientReturning({ location: '/v1/scitt/entries/0193a1b2-entry' });
    const r = await client.scitt.entries.register(new Uint8Array([1, 2]));
    expect([...r.receipt]).toEqual([0xd2, 0x84]);
    expect(r.entryId).toBe('0193a1b2-entry');
    expect(r.location).toBe('/v1/scitt/entries/0193a1b2-entry');
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(new URL(url).pathname).toBe('/v1/scitt/entries');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/cose');
  });

  it('reads the id out of an absolute or percent-encoded Location', async () => {
    const { client } = clientReturning({ location: 'https://ts.example/v1/scitt/entries/a%2Fb/?x=1' });
    expect((await client.scitt.entries.register(new Uint8Array([1]))).entryId).toBe('a/b');
  });

  it('returns a null entry id when the response carries no Location', async () => {
    const { client } = clientReturning({});
    const r = await client.scitt.entries.register(new Uint8Array([1]));
    expect(r).toMatchObject({ entryId: null, location: null });
    expect(r.receipt.length).toBe(2);
  });
});
