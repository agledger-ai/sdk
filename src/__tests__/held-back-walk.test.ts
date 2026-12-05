import { describe, it, expect, vi } from 'vitest';
import { AgledgerClient } from '../client.js';
import { StreamHeldBackError } from '../errors.js';

type Page = Record<string, unknown>;

function clientServing(pages: Page[]) {
  const fetch = vi.fn();
  for (const p of pages) {
    fetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => p, headers: new Headers() });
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
  const cursors = () => fetch.mock.calls.map((c) => new URL(c[0] as string).searchParams.get('cursor'));
  return { client, waits, cursors };
}

const held = (nextCursor: string, retryAfterSeconds = 2, data: unknown[] = []): Page => ({
  data,
  hasMore: true,
  nextCursor,
  heldBack: true,
  holdbackSeconds: 9,
  retryAfterSeconds,
});
const clear = (data: unknown[], nextCursor: string | null, hasMore: boolean): Page => ({
  data,
  hasMore,
  nextCursor,
  heldBack: false,
  holdbackSeconds: 0,
  retryAfterSeconds: null,
});

async function collect<T>(it: AsyncGenerator<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

describe('a walk of the bulk audit export on a held-back stream', () => {
  it('waits, resends the same cursor and yields every item across empty held-back pages', async () => {
    const { client, waits, cursors } = clientServing([
      clear([{ n: 1 }], 'c1', true),
      held('c1', 2, [{ n: 2 }]),
      held('c1', 3),
      clear([{ n: 3 }, { n: 4 }], null, false),
    ]);
    const items = await collect(client.compliance.exportAuditVaultAll({ limit: 2 }));
    expect(items.map((i) => i.n)).toEqual([1, 2, 3, 4]);
    expect(waits).toEqual([2000, 3000]);
    expect(cursors()).toEqual([null, 'c1', 'c1', 'c1']);
  });

  it('an empty held-back page on the first request resends with no cursor', async () => {
    const { client, cursors } = clientServing([held('', 1), clear([{ n: 1 }], null, false)]);
    const items = await collect(client.compliance.exportAuditVaultAll());
    expect(items).toEqual([{ n: 1 }]);
    expect(cursors()).toEqual([null, null]);
  });

  it('raises with the cursor when the Server asks for more than 300 seconds', async () => {
    const { client, waits } = clientServing([clear([{ n: 1 }], 'c1', true), held('c1', 3600)]);
    const seen: unknown[] = [];
    const err = await (async () => {
      try {
        for await (const x of client.compliance.exportAuditVaultAll()) seen.push(x);
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(StreamHeldBackError);
    expect((err as StreamHeldBackError).cursor).toBe('c1');
    expect((err as StreamHeldBackError).retryAfterSeconds).toBe(3600);
    expect((err as StreamHeldBackError).itemsYielded).toBe(1);
    expect(seen).toEqual([{ n: 1 }]);
    expect(waits).toEqual([]);
  });

  it('raises after 20 held-back pages in a row, and a page that clears resets the count', async () => {
    const run = (n: number, withClear: boolean) =>
      clientServing([
        ...Array.from({ length: n }, () => held('c1', 1)),
        ...(withClear ? [clear([{ n: 1 }], null, false)] : []),
      ]);
    const ok = run(19, true);
    expect(await collect(ok.client.compliance.exportAuditVaultAll())).toEqual([{ n: 1 }]);
    expect(ok.waits).toHaveLength(19);

    const stuck = run(20, false);
    await expect(collect(stuck.client.compliance.exportAuditVaultAll())).rejects.toMatchObject({
      name: 'StreamHeldBackError',
      cursor: 'c1',
      heldBackPages: 20,
    });
  });

  it('a Server that holds back forever is asked exactly 20 times', async () => {
    const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => held('c1', 1), headers: new Headers() }));
    const client = new AgledgerClient({
      apiKey: 'agl_adm_test',
      baseUrl: 'https://agledger.test',
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    (client as unknown as { http: { sleep: () => Promise<void> } }).http.sleep = async () => {};
    await expect(collect(client.compliance.exportAuditVaultAll())).rejects.toMatchObject({ name: 'StreamHeldBackError', heldBackPages: 20 });
    expect(fetch).toHaveBeenCalledTimes(20);
  });

  it('a held-back page does not count against maxPages', async () => {
    const { client } = clientServing([held('c1', 1), held('c1', 1), clear([{ n: 1 }], null, false)]);
    expect(await collect(client.compliance.exportAuditVaultAll(undefined, { maxPages: 1 }))).toEqual([{ n: 1 }]);
  });
});
