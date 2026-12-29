import { describe, it, expect, vi } from 'vitest';
import { HttpClient } from '../http.js';
import {
  AgledgerApiError,
  AuthenticationError,
  ValidationError,
  NotFoundError,
  PermissionError,
  UnprocessableError,
  RateLimitError,
  ConnectionError,
  TimeoutError,
  ConfigurationError,
  PaginationLimitError,
} from '../errors.js';

function mockFetch(response: {
  ok?: boolean;
  status?: number;
  statusText?: string;
  json?: unknown;
  headers?: Record<string, string>;
}) {
  return vi.fn().mockResolvedValue({
    ok: response.ok ?? true,
    status: response.status ?? 200,
    statusText: response.statusText ?? 'OK',
    json: vi.fn().mockResolvedValue(response.json ?? {}),
    text: vi.fn().mockResolvedValue(JSON.stringify(response.json ?? {})),
    headers: new Headers(response.headers ?? {}),
  });
}

/** Stands in for a self-hosted instance. baseUrl is required, so
 *  every client the suite builds has to name one. */
const TEST_BASE_URL = 'https://agledger.test';

function createClient(fetchFn: ReturnType<typeof mockFetch>, opts?: Record<string, unknown>) {
  return new HttpClient({
    apiKey: 'test_key',
    baseUrl: TEST_BASE_URL,
    fetch: fetchFn as unknown as typeof globalThis.fetch,
    maxRetries: 0,
    ...opts,
  });
}

describe('HttpClient', () => {
  it('sends Bearer auth header', async () => {
    const fetch = mockFetch({ json: { ok: true } });
    const client = createClient(fetch);
    await client.get('/test');

    expect(fetch).toHaveBeenCalledOnce();
    const [, init] = fetch.mock.calls[0];
    expect(init.headers.Authorization).toBe('Bearer test_key');
  });

  it('builds URL with query params', async () => {
    const fetch = mockFetch({ json: {} });
    const client = createClient(fetch);
    await client.get('/test', { foo: 'bar', baz: 42, skip: undefined });

    const url = fetch.mock.calls[0][0];
    expect(url).toContain('foo=bar');
    expect(url).toContain('baz=42');
    expect(url).not.toContain('skip');
  });

  it('expands object params into the API bracket notation', async () => {
    // `String({...})` produced the literal `[object Object]`, so every
    // metadata- or criteria-filtered search 400'd with "must be object".
    const fetch = mockFetch({ json: {} });
    const client = createClient(fetch);
    await client.get('/v1/records/search', {
      metadata: { state: 'blocked', retries: 3 },
      criteria: { amount: '750' },
    });

    const url = decodeURIComponent(fetch.mock.calls[0][0]);
    expect(url).toContain('metadata[state]=blocked');
    expect(url).toContain('metadata[retries]=3');
    expect(url).toContain('criteria[amount]=750');
    expect(url).not.toContain('[object Object]');
  });

  it('refuses a query value with no query-string form instead of sending [object Object]', async () => {
    const fetch = mockFetch({ json: {} });
    const client = createClient(fetch);
    await expect(client.get('/v1/records/search', { criteriaGte: { amount: { min: 1 } } })).rejects.toThrow(ConfigurationError);
    await expect(client.get('/v1/records/search', { ids: [{ id: 'a' }] })).rejects.toThrow(ConfigurationError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a negative maxRetries at construction', () => {
    expect(() => createClient(mockFetch({ json: {} }), { maxRetries: -1 })).toThrow(ConfigurationError);
  });

  it('drops null and undefined members of an object param', async () => {
    const fetch = mockFetch({ json: {} });
    const client = createClient(fetch);
    await client.get('/v1/records/search', { metadata: { keep: 'yes', drop: undefined, gone: null } });

    const url = decodeURIComponent(fetch.mock.calls[0][0]);
    expect(url).toContain('metadata[keep]=yes');
    expect(url).not.toContain('drop');
    expect(url).not.toContain('gone');
  });

  it('serializes a Date as ISO-8601, not the JS locale form', async () => {
    const fetch = mockFetch({ json: {} });
    const client = createClient(fetch);
    await client.get('/v1/records/search', { from: new Date(Date.UTC(2026, 0, 2, 3, 4, 5)) });

    const url = decodeURIComponent(fetch.mock.calls[0][0]);
    expect(url).toContain('from=2026-01-02T03:04:05.000Z');
  });

  it('repeats the key for an array param rather than comma-joining', async () => {
    const fetch = mockFetch({ json: {} });
    const client = createClient(fetch);
    await client.get('/test', { tag: ['a', 'b'] });

    const url = decodeURIComponent(fetch.mock.calls[0][0]);
    expect(url).toContain('tag=a');
    expect(url).toContain('tag=b');
  });

  it('sends JSON body on POST', async () => {
    const fetch = mockFetch({ json: { id: '123' } });
    const client = createClient(fetch);
    await client.post('/test', { name: 'hello' });

    const [, init] = fetch.mock.calls[0];
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.body).toBe('{"name":"hello"}');
  });

  it('includes Idempotency-Key on POST', async () => {
    const fetch = mockFetch({ json: {} });
    const client = createClient(fetch);
    await client.post('/test', {});

    const [, init] = fetch.mock.calls[0];
    expect(init.headers['Idempotency-Key']).toBeDefined();
  });

  it('includes Idempotency-Key on PATCH', async () => {
    const fetch = mockFetch({ json: {} });
    const client = createClient(fetch);
    await client.patch('/test', {});

    const [, init] = fetch.mock.calls[0];
    expect(init.headers['Idempotency-Key']).toBeDefined();
  });

  it('sends JSON body on PUT and includes Idempotency-Key', async () => {
    const fetch = mockFetch({ json: { ok: true } });
    const client = createClient(fetch);
    await client.put('/test', { key: 'value' });

    const [, init] = fetch.mock.calls[0];
    expect(init.method).toBe('PUT');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.headers['Idempotency-Key']).toBeDefined();
    expect(init.body).toBe('{"key":"value"}');
  });

  it('includes Idempotency-Key on DELETE', async () => {
    const fetch = mockFetch({ status: 204, ok: true });
    const client = createClient(fetch);
    await client.delete('/test');

    const [, init] = fetch.mock.calls[0];
    expect(init.headers['Idempotency-Key']).toBeDefined();
  });

  it('does not include Idempotency-Key on GET', async () => {
    const fetch = mockFetch({ json: {} });
    const client = createClient(fetch);
    await client.get('/test');

    const [, init] = fetch.mock.calls[0];
    expect(init.headers['Idempotency-Key']).toBeUndefined();
  });

  it('allows custom idempotency key', async () => {
    const fetch = mockFetch({ json: {} });
    const client = createClient(fetch);
    await client.post('/test', {}, { idempotencyKey: 'my-key' });

    const [, init] = fetch.mock.calls[0];
    expect(init.headers['Idempotency-Key']).toBe('my-key');
  });

  it('returns undefined for 204', async () => {
    const fetch = mockFetch({ status: 204, ok: true });
    const client = createClient(fetch);
    const result = await client.delete('/test');
    expect(result).toBeUndefined();
  });

  it('uses custom base URL', async () => {
    const fetch = mockFetch({ json: {} });
    const client = createClient(fetch, { baseUrl: 'https://custom.api.com' });
    await client.get('/test');

    expect(fetch.mock.calls[0][0]).toContain('https://custom.api.com/test');
  });

  describe('error mapping', () => {
    it('throws AuthenticationError on 401', async () => {
      const fetch = mockFetch({
        ok: false,
        status: 401,
        json: { error: 'unauthorized', detail: 'Invalid API key' },
      });
      const client = createClient(fetch);
      await expect(client.get('/test')).rejects.toThrow(AuthenticationError);
    });

    it('throws PermissionError on 403', async () => {
      const fetch = mockFetch({
        ok: false,
        status: 403,
        json: { error: 'forbidden', detail: 'Insufficient permissions' },
      });
      const client = createClient(fetch);
      await expect(client.get('/test')).rejects.toThrow(PermissionError);
    });

    it('PermissionError exposes missingScopes and keyScopes from 403', async () => {
      const fetch = mockFetch({
        ok: false,
        status: 403,
        json: {
          error: 'INSUFFICIENT_SCOPE',
          detail: "This endpoint requires scope 'agents:manage'.",
          details: {
            missingScopes: ['agents:manage'],
            keyScopes: ['records:read', 'records:write'],
          },
        },
      });
      const client = createClient(fetch);
      try {
        await client.get('/test');
      } catch (err) {
        expect(err).toBeInstanceOf(PermissionError);
        const pe = err as PermissionError;
        expect(pe.missingScopes).toEqual(['agents:manage']);
        expect(pe.keyScopes).toEqual(['records:read', 'records:write']);
      }
    });

    it('PermissionError has empty missingScopes when not a scope error', async () => {
      const fetch = mockFetch({
        ok: false,
        status: 403,
        json: { error: 'forbidden', detail: 'Agent not approved' },
      });
      const client = createClient(fetch);
      try {
        await client.get('/test');
      } catch (err) {
        const pe = err as PermissionError;
        expect(pe.missingScopes).toEqual([]);
        expect(pe.keyScopes).toBeNull();
      }
    });

    it('forwards top-level extension fields (recoveryHint, refreshUrl, missingScopes) from the body', async () => {
      // Regression: mapError once whitelisted error fields and dropped these
      // top-level extensions, so the error classes (which read them straight
      // off the body) silently surfaced undefined. Found via live integration
      // testing against a 403 PLATFORM_REQUIRED that carries a recoveryHint.
      const fetch = mockFetch({
        ok: false,
        status: 403,
        json: {
          error: 'PLATFORM_REQUIRED',
          detail: 'Action requires platform role.',
          recoveryHint: 'Use a platform key or ask your operator.',
          refreshUrl: '/v1/auth/me',
          missingScopes: ['admin:system'],
        },
      });
      const client = createClient(fetch);
      try {
        await client.get('/test');
        expect.fail('expected PermissionError');
      } catch (err) {
        const pe = err as PermissionError;
        expect(pe).toBeInstanceOf(PermissionError);
        expect(pe.recoveryHint).toBe('Use a platform key or ask your operator.');
        expect(pe.refreshUrl).toBe('/v1/auth/me');
        expect(pe.missingScopes).toEqual(['admin:system']);
      }
    });

    it('reads message from the RFC 9457 detail', async () => {
      const fetch = mockFetch({
        ok: false,
        status: 403,
        json: { type: '/problems/forbidden', title: 'Forbidden', detail: 'No access to this org' },
      });
      const client = createClient(fetch);
      try {
        await client.get('/test');
        expect.fail('expected PermissionError');
      } catch (err) {
        expect((err as PermissionError).message).toBe('No access to this org');
      }
    });

    it('throws NotFoundError on 404', async () => {
      const fetch = mockFetch({
        ok: false,
        status: 404,
        json: { error: 'not_found', detail: 'Not found' },
      });
      const client = createClient(fetch);
      await expect(client.get('/test')).rejects.toThrow(NotFoundError);
    });

    it('throws ValidationError on 400 with field details', async () => {
      const fetch = mockFetch({
        ok: false,
        status: 400,
        json: { error: 'validation', detail: 'Bad request', details: [{ field: 'name', message: 'required' }] },
      });
      const client = createClient(fetch);
      const err = await client.get('/test').catch((e: unknown) => e) as ValidationError;
      expect(err).toBeInstanceOf(ValidationError);
      expect(err.validationErrors).toHaveLength(1);
      expect(err.validationErrors[0].field).toBe('name');
    });

    it('throws UnprocessableError on 422', async () => {
      const fetch = mockFetch({
        ok: false,
        status: 422,
        json: { error: 'unprocessable', detail: 'Invalid transition' },
      });
      const client = createClient(fetch);
      await expect(client.get('/test')).rejects.toThrow(UnprocessableError);
    });

    it('throws RateLimitError on 429 with retryAfter', async () => {
      const fetch = mockFetch({
        ok: false,
        status: 429,
        json: { error: 'rate_limit', detail: 'Too many requests' },
        headers: { 'Retry-After': '5' },
      });
      const client = createClient(fetch);
      const err = await client.get('/test').catch((e: unknown) => e) as ValidationError;
      expect(err).toBeInstanceOf(RateLimitError);
      expect(err.retryAfter).toBe(5000);
    });

    it('falls back to retryAfterSeconds in the 429 body when the header is absent', async () => {
      // A proxy that strips Retry-After used to leave retryAfter null with the
      // answer sitting in the body unread.
      const fetch = mockFetch({
        ok: false,
        status: 429,
        json: { error: 'rate_limit', detail: 'Too many requests', retryAfterSeconds: 7 },
      });
      const client = createClient(fetch);
      const err = await client.get('/test').catch((e: unknown) => e) as ValidationError;
      expect(err).toBeInstanceOf(RateLimitError);
      expect(err.retryAfter).toBe(7000);
    });

    it('prefers the Retry-After header over the body', async () => {
      const fetch = mockFetch({
        ok: false,
        status: 429,
        json: { error: 'rate_limit', detail: 'Too many requests', retryAfterSeconds: 7 },
        headers: { 'Retry-After': '3' },
      });
      const client = createClient(fetch);
      const err = await client.get('/test').catch((e: unknown) => e) as ValidationError;
      expect(err.retryAfter).toBe(3000);
    });

    it('exposes retryable flag from API response', async () => {
      const fetch = mockFetch({
        ok: false,
        status: 400,
        json: { error: 'validation', detail: 'Bad', retryable: false },
      });
      const client = createClient(fetch);
      const err = await client.get('/test').catch((e: unknown) => e) as ValidationError;
      expect(err.retryable).toBe(false);
    });

    it('defaults retryable based on status code', async () => {
      const fetch = mockFetch({
        ok: false,
        status: 500,
        json: { error: 'server', detail: 'Internal error' },
      });
      const client = createClient(fetch);
      const err = await client.get('/test').catch((e: unknown) => e) as ValidationError;
      expect(err.retryable).toBe(true);
    });

    it('exposes error code from API response', async () => {
      const fetch = mockFetch({
        ok: false,
        status: 422,
        json: { error: 'RECORD_NOT_ACTIVE', detail: 'fail' },
      });
      const client = createClient(fetch);
      const err = await client.get('/test').catch((e: unknown) => e) as ValidationError;
      expect(err.code).toBe('RECORD_NOT_ACTIVE');
    });
  });

  describe('retries', () => {
    it('retries on 5xx', async () => {
      const fetch = vi.fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          statusText: 'Internal Server Error',
          json: vi.fn().mockResolvedValue({ error: 'server', detail: 'fail' }),
          headers: new Headers(),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: vi.fn().mockResolvedValue({ success: true }),
          headers: new Headers(),
        });

      const client = new HttpClient({
        apiKey: 'test',
        baseUrl: TEST_BASE_URL,
        fetch: fetch as unknown as typeof globalThis.fetch,
        maxRetries: 1,
      });

      const result = await client.get<{ success: boolean }>('/test');
      expect(result.success).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('retries on 429', async () => {
      const fetch = vi.fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          json: vi.fn().mockResolvedValue({ error: 'rate_limit', detail: 'slow down' }),
          headers: new Headers({ 'Retry-After': '1' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: vi.fn().mockResolvedValue({ done: true }),
          headers: new Headers(),
        });

      const client = new HttpClient({
        apiKey: 'test',
        baseUrl: TEST_BASE_URL,
        fetch: fetch as unknown as typeof globalThis.fetch,
        maxRetries: 1,
      });

      const result = await client.get<{ done: boolean }>('/test');
      expect(result.done).toBe(true);
    });

    describe('a 408', () => {
      const refused = (body: Record<string, unknown>) => ({
        ok: false,
        status: 408,
        statusText: 'Request Timeout',
        json: vi.fn().mockResolvedValue(body),
        text: vi.fn().mockResolvedValue(JSON.stringify(body)),
        arrayBuffer: vi.fn().mockResolvedValue(new TextEncoder().encode(JSON.stringify(body)).buffer),
        headers: new Headers({ 'content-type': 'application/json' }),
      });
      const clientFor = (fetch: ReturnType<typeof vi.fn>) => {
        const client = new HttpClient({ apiKey: 'test', baseUrl: TEST_BASE_URL, fetch: fetch as unknown as typeof globalThis.fetch, maxRetries: 1 });
        (client as unknown as { sleep: (ms: number) => Promise<void> }).sleep = async () => {};
        return client;
      };

      it('the Server marks retryable is resent under the same Idempotency-Key', async () => {
        const fetch = vi.fn()
          .mockResolvedValueOnce(refused({ error: 'REQUEST_BODY_TIMEOUT', retryable: true, detail: 'The request body did not arrive in full.' }))
          .mockResolvedValueOnce({ ok: true, status: 200, json: vi.fn().mockResolvedValue({ done: true }), text: vi.fn().mockResolvedValue('{"done":true}'), headers: new Headers() });
        expect(await clientFor(fetch).post('/v1/records', {})).toEqual({ done: true });
        expect(fetch).toHaveBeenCalledTimes(2);
        const key = fetch.mock.calls[0][1].headers['Idempotency-Key'];
        expect(key).toBeTruthy();
        expect(fetch.mock.calls[1][1].headers['Idempotency-Key']).toBe(key);
      });

      it('with no retryable flag, as a proxy answers, is thrown at once', async () => {
        const fetch = vi.fn().mockResolvedValue(refused({ message: 'timeout' }));
        await expect(clientFor(fetch).post('/v1/records', {})).rejects.toMatchObject({ status: 408, retryable: false });
        expect(fetch).toHaveBeenCalledTimes(1);
      });
    });

    describe('a 409 the Server marks retryable', () => {
      const conflict = (reason: string, retryable: boolean, headers: Record<string, string> = {}) => {
        const body = {
          error: 'CONFLICT',
          reason,
          retryable,
          detail: reason,
          retryAfterSeconds: 2,
          refreshUrl: '/v1/records/rec-1',
        };
        return {
          ok: false,
          status: 409,
          statusText: 'Conflict',
          json: vi.fn().mockResolvedValue(body),
          text: vi.fn().mockResolvedValue(JSON.stringify(body)),
          arrayBuffer: vi.fn().mockResolvedValue(new TextEncoder().encode(JSON.stringify(body)).buffer),
          headers: new Headers({ 'content-type': 'application/json', ...headers }),
        };
      };
      const ok = () => ({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ done: true }),
        text: vi.fn().mockResolvedValue('{"done":true}\n'),
        arrayBuffer: vi.fn().mockResolvedValue(new TextEncoder().encode('bin').buffer),
        headers: new Headers(),
      });
      const retrying = (fetch: ReturnType<typeof vi.fn>) => {
        const waits: number[] = [];
        const client = new HttpClient({
          apiKey: 'test',
          baseUrl: TEST_BASE_URL,
          fetch: fetch as unknown as typeof globalThis.fetch,
          maxRetries: 1,
        });
        (client as unknown as { sleep: (ms: number) => Promise<void> }).sleep = async (ms: number) => { waits.push(ms); };
        return { client, waits };
      };

      it.each(['IDEMPOTENCY_KEY_IN_FLIGHT', 'GATE_PASS_IN_FLIGHT'])(
        'resends a write on %s under the same Idempotency-Key, after the wait it named',
        async (reason) => {
          const fetch = vi.fn().mockResolvedValueOnce(conflict(reason, true, { 'Retry-After': '2' })).mockResolvedValueOnce(ok());
          const { client, waits } = retrying(fetch);

          const result = await client.post<{ done: boolean }>('/v1/records/rec-1/completions', { evidence: {} });

          expect(result.done).toBe(true);
          expect(fetch).toHaveBeenCalledTimes(2);
          const first = fetch.mock.calls[0][1].headers['Idempotency-Key'];
          expect(first).toBeTruthy();
          expect(fetch.mock.calls[1][1].headers['Idempotency-Key']).toBe(first);
          expect(waits[0]).toBeGreaterThanOrEqual(2000);
          expect(waits[0]).toBeLessThanOrEqual(2500);
        },
      );

      it('throws IDEMPOTENT_WRITE_COMMITTED at once, with refreshUrl on the error', async () => {
        const fetch = vi.fn().mockResolvedValue(conflict('IDEMPOTENT_WRITE_COMMITTED', false));
        const { client } = retrying(fetch);

        const err = await client.post('/v1/records', {}).catch((e: unknown) => e) as AgledgerApiError;

        expect(err.status).toBe(409);
        expect(err.reason).toBe('IDEMPOTENT_WRITE_COMMITTED');
        expect(err.retryable).toBe(false);
        expect(err.refreshUrl).toBe('/v1/records/rec-1');
        expect(fetch).toHaveBeenCalledTimes(1);
      });

      it('does not resend a 409 that names no retryable flag', async () => {
        const fetch = vi.fn().mockResolvedValue({
          ok: false,
          status: 409,
          json: vi.fn().mockResolvedValue({ error: 'CONFLICT', detail: 'name taken' }),
          headers: new Headers(),
        });
        const { client } = retrying(fetch);
        await expect(client.post('/v1/agents', {})).rejects.toMatchObject({ status: 409 });
        expect(fetch).toHaveBeenCalledTimes(1);
      });

      it('throws once the retries are spent, still carrying the reason', async () => {
        const fetch = vi.fn().mockResolvedValue(conflict('IDEMPOTENCY_KEY_IN_FLIGHT', true));
        const { client } = retrying(fetch);
        const err = await client.post('/v1/records', {}).catch((e: unknown) => e) as AgledgerApiError;
        expect(err.reason).toBe('IDEMPOTENCY_KEY_IN_FLIGHT');
        expect(fetch).toHaveBeenCalledTimes(2);
      });

      it('applies to the binary path as well', async () => {
        const fetch = vi.fn().mockResolvedValueOnce(conflict('IDEMPOTENCY_KEY_IN_FLIGHT', true)).mockResolvedValueOnce(ok());
        const { client } = retrying(fetch);
        const bytes = await client.requestBinary('POST', '/v1/scitt/entries', { body: new Uint8Array([1]) });
        expect(new TextDecoder().decode(bytes)).toBe('bin');
        expect(fetch).toHaveBeenCalledTimes(2);

        const committed = vi.fn().mockResolvedValue(conflict('IDEMPOTENT_WRITE_COMMITTED', false));
        const second = retrying(committed);
        await expect(second.client.requestBinary('POST', '/v1/scitt/entries', { body: new Uint8Array([1]) }))
          .rejects.toMatchObject({ reason: 'IDEMPOTENT_WRITE_COMMITTED' });
        expect(committed).toHaveBeenCalledTimes(1);
      });

      it('applies to the NDJSON path as well', async () => {
        const fetch = vi.fn().mockResolvedValueOnce(conflict('GATE_PASS_IN_FLIGHT', true)).mockResolvedValueOnce(ok());
        const { client } = retrying(fetch);
        const page = await client.getNdjson('/v1/events/stream');
        expect(page.data).toEqual([{ done: true }]);
        expect(fetch).toHaveBeenCalledTimes(2);

        const committed = vi.fn().mockResolvedValue(conflict('IDEMPOTENT_WRITE_COMMITTED', false));
        await expect(retrying(committed).client.getNdjson('/v1/events/stream')).rejects.toMatchObject({ status: 409 });
        expect(committed).toHaveBeenCalledTimes(1);
      });
    });

    it('waits out a Retry-After on a 503, not only on a 429', async () => {
      // A proxy in front of the Server answers 503 with retry-after: 6. The
      // backoff used to read the header only off RateLimitError, so the retry
      // went out after the 1s exponential step, inside the window it named.
      const fetch = vi.fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 503,
          json: vi.fn().mockResolvedValue({ error: 'SERVICE_UNAVAILABLE', detail: 'upstream busy' }),
          headers: new Headers({ 'Retry-After': '6' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: vi.fn().mockResolvedValue({ done: true }),
          headers: new Headers(),
        });
      const waits: number[] = [];
      const client = new HttpClient({
        apiKey: 'test',
        baseUrl: TEST_BASE_URL,
        fetch: fetch as unknown as typeof globalThis.fetch,
        maxRetries: 1,
      });
      (client as unknown as { sleep: (ms: number) => Promise<void> }).sleep = async (ms: number) => { waits.push(ms); };

      const result = await client.get<{ done: boolean }>('/test');
      expect(result.done).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(waits).toHaveLength(1);
      // At least the 6s the header asked for; jitter adds up to 25% on top.
      expect(waits[0]).toBeGreaterThanOrEqual(6000);
      expect(waits[0]).toBeLessThanOrEqual(7500);
    });

    it('exposes retryAfter on a non-429 error that carried the header', async () => {
      const fetch = mockFetch({
        ok: false,
        status: 503,
        json: { error: 'SERVICE_UNAVAILABLE', detail: 'upstream busy' },
        headers: { 'Retry-After': '4' },
      });
      const client = new HttpClient({
        apiKey: 'test',
        baseUrl: TEST_BASE_URL,
        fetch: fetch as unknown as typeof globalThis.fetch,
        maxRetries: 0,
      });
      const err = await client.get('/test').catch((e: unknown) => e) as AgledgerApiError;
      expect(err).toBeInstanceOf(AgledgerApiError);
      expect(err.status).toBe(503);
      expect(err.retryAfter).toBe(4000);
    });

    it('does not retry 4xx errors', async () => {
      const fetch = mockFetch({
        ok: false,
        status: 400,
        json: { error: 'bad', detail: 'nope' },
      });
      const client = new HttpClient({
        apiKey: 'test',
        baseUrl: TEST_BASE_URL,
        fetch: fetch as unknown as typeof globalThis.fetch,
        maxRetries: 3,
      });

      await expect(client.get('/test')).rejects.toThrow(ValidationError);
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('getPage', () => {
    it('normalizes bare array to Page<T>', async () => {
      const fetch = mockFetch({ json: [{ id: '1' }, { id: '2' }] });
      const client = createClient(fetch);
      const page = await client.getPage('/test');
      expect(page.data).toHaveLength(2);
      expect(page.hasMore).toBe(false);
    });

    it('normalizes { data, hasMore, nextCursor } envelope', async () => {
      const fetch = mockFetch({
        json: { data: [{ id: '1' }], hasMore: true, nextCursor: 'abc', total: 50 },
      });
      const client = createClient(fetch);
      const page = await client.getPage('/test');
      expect(page.data).toHaveLength(1);
      expect(page.hasMore).toBe(true);
      expect(page.nextCursor).toBe('abc');
      expect(page.total).toBe(50);
    });

    it('normalizes offset-based { data, total, limit, offset }', async () => {
      const fetch = mockFetch({
        json: { data: [{ id: '1' }], total: 100, limit: 10, offset: 0 },
      });
      const client = createClient(fetch);
      const page = await client.getPage('/test');
      expect(page.hasMore).toBe(true);
      expect(page.total).toBe(100);
    });

    it('normalizes a null body to an empty page', async () => {
      // `.data` on a null body threw a TypeError naming an internal, which told
      // a caller nothing about the response that caused it.
      const fetch = mockFetch({ json: null });
      const client = createClient(fetch);
      const page = await client.getPage('/test');
      expect(page.data).toEqual([]);
      expect(page.hasMore).toBe(false);
    });

    it('carries nextSteps and recordRead off the envelope', async () => {
      const fetch = mockFetch({
        json: {
          data: [{ id: '1' }],
          hasMore: false,
          nextSteps: [{ action: 'read', description: 'Read it', href: '/v1/x', method: 'GET' }],
          recordRead: { leafIndex: 4, leafHash: 'abc', signedCheckpointRef: null },
        },
      });
      const client = createClient(fetch);
      const page = await client.getPage('/test');
      expect(page.nextSteps).toHaveLength(1);
      expect(page.recordRead?.leafIndex).toBe(4);
    });

    it('normalizes snake_case next_cursor', async () => {
      const fetch = mockFetch({
        json: { data: [{ id: '1' }], next_cursor: 'xyz' },
      });
      const client = createClient(fetch);
      const page = await client.getPage('/test');
      expect(page.hasMore).toBe(true);
      expect(page.nextCursor).toBe('xyz');
    });
  });

  describe('paginate', () => {
    it('iterates through multiple pages', async () => {
      const fetch = vi.fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: vi.fn().mockResolvedValue({ data: [{ id: '1' }], hasMore: true, nextCursor: 'pg2' }),
          headers: new Headers(),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: vi.fn().mockResolvedValue({ data: [{ id: '2' }], hasMore: false }),
          headers: new Headers(),
        });

      const client = new HttpClient({
        apiKey: 'test',
        baseUrl: TEST_BASE_URL,
        fetch: fetch as unknown as typeof globalThis.fetch,
        maxRetries: 0,
      });

      const items: Array<{ id: string }> = [];
      for await (const item of client.paginate<{ id: string }>('/test')) {
        items.push(item);
      }
      expect(items).toEqual([{ id: '1' }, { id: '2' }]);
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('respects maxPages ceiling', async () => {
      const fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ data: [{ id: '1' }], hasMore: true, nextCursor: 'next' }),
        headers: new Headers(),
      });

      const client = new HttpClient({
        apiKey: 'test',
        baseUrl: TEST_BASE_URL,
        fetch: fetch as unknown as typeof globalThis.fetch,
        maxRetries: 0,
      });

      const items: Array<{ id: string }> = [];
      for await (const item of client.paginate<{ id: string }>('/test', undefined, { maxPages: 2 })) {
        items.push(item);
      }
      expect(items).toHaveLength(2);
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('respects maxItems ceiling', async () => {
      const fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ data: [{ id: '1' }, { id: '2' }, { id: '3' }], hasMore: true, nextCursor: 'next' }),
        headers: new Headers(),
      });

      const client = new HttpClient({
        apiKey: 'test',
        baseUrl: TEST_BASE_URL,
        fetch: fetch as unknown as typeof globalThis.fetch,
        maxRetries: 0,
      });

      const items: Array<{ id: string }> = [];
      for await (const item of client.paginate<{ id: string }>('/test', undefined, { maxItems: 2 })) {
        items.push(item);
      }
      expect(items).toHaveLength(2);
    });

    it('throws rather than returning a prefix when the default ceiling truncates', async () => {
      const fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ data: [{ id: '1' }], hasMore: true, nextCursor: 'next' }),
        headers: new Headers(),
      });

      const client = new HttpClient({
        apiKey: 'test',
        baseUrl: TEST_BASE_URL,
        fetch: fetch as unknown as typeof globalThis.fetch,
        maxRetries: 0,
      });

      const items: Array<{ id: string }> = [];
      const walk = async () => {
        for await (const item of client.paginate<{ id: string }>('/test')) {
          items.push(item);
        }
      };

      await expect(walk()).rejects.toBeInstanceOf(PaginationLimitError);
      // The rows it did yield are valid: the error says they are not all of them.
      expect(items).toHaveLength(100);
      expect(fetch).toHaveBeenCalledTimes(100);
    });

    it('carries the walk state on the ceiling error', async () => {
      const fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ data: [{ id: '1' }, { id: '2' }], hasMore: true, nextCursor: 'next' }),
        headers: new Headers(),
      });

      const client = new HttpClient({
        apiKey: 'test',
        baseUrl: TEST_BASE_URL,
        fetch: fetch as unknown as typeof globalThis.fetch,
        maxRetries: 0,
      });

      try {
        const pages = client.paginate<{ id: string }>('/test')[Symbol.asyncIterator]();
        while (!(await pages.next()).done) {
          // drain
        }
        expect.unreachable('the ceiling should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(PaginationLimitError);
        const limit = err as PaginationLimitError;
        expect(limit.path).toBe('/test');
        expect(limit.pagesRead).toBe(100);
        expect(limit.itemsYielded).toBe(200);
        expect(limit.maxPages).toBe(100);
      }
    });

    it('stops quietly at an explicit ceiling even with pages left', async () => {
      const fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ data: [{ id: '1' }], hasMore: true, nextCursor: 'next' }),
        headers: new Headers(),
      });

      const client = new HttpClient({
        apiKey: 'test',
        baseUrl: TEST_BASE_URL,
        fetch: fetch as unknown as typeof globalThis.fetch,
        maxRetries: 0,
      });

      const items: Array<{ id: string }> = [];
      for await (const item of client.paginate<{ id: string }>('/test', undefined, { maxPages: 3 })) {
        items.push(item);
      }
      expect(items).toHaveLength(3);
    });
  });

  describe('rate limit headers', () => {
    it('parses rate limit info from headers', async () => {
      const fetch = mockFetch({
        json: {},
        headers: {
          'x-ratelimit-limit': '1000',
          'x-ratelimit-remaining': '997',
          'x-ratelimit-reset': '1709942400',
        },
      });
      const client = createClient(fetch);
      await client.get('/test');

      expect(client.rateLimitInfo).toEqual({
        limit: 1000,
        remaining: 997,
        reset: 1709942400,
      });
    });
  });
});

// ---------------------------------------------------------------------------
// no placeholder host, and legible connection failures
// ---------------------------------------------------------------------------
describe('baseUrl is required', () => {
  it('throws ConfigurationError when baseUrl is absent', () => {
    expect(() => new HttpClient({ apiKey: 'k' })).toThrow(ConfigurationError);
  });

  it('throws when baseUrl is an empty string', () => {
    expect(() => new HttpClient({ apiKey: 'k', baseUrl: '' })).toThrow(ConfigurationError);
  });

  it('the error explains what to pass, and never names a placeholder host', () => {
    let message = '';
    try {
      new HttpClient({ apiKey: 'k' });
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain('baseUrl is required');
    expect(message).toContain('self-hosted');
    expect(message).not.toContain('agledger.example.com');
  });

  it('never falls back to a placeholder host on a real request', async () => {
    const fetch = mockFetch({ json: {} });
    const client = createClient(fetch);
    await client.get('/test');
    expect(String(fetch.mock.calls[0][0])).not.toContain('example.com');
  });
});

describe('connection failures name the request and the cause', () => {
  it('ConnectionError carries the method, URL, and cause code', async () => {
    const cause = new TypeError('fetch failed');
    (cause as { cause?: unknown }).cause = { code: 'ECONNREFUSED' };
    const fetch = vi.fn().mockRejectedValue(cause);
    const client = createClient(fetch as never);

    await expect(client.get('/records')).rejects.toThrow(ConnectionError);
    try {
      await client.get('/records');
    } catch (err) {
      const message = (err as Error).message;
      expect(message).toContain('GET');
      expect(message).toContain(`${TEST_BASE_URL}/records`);
      expect(message).toContain('ECONNREFUSED');
    }
  });

  it('falls back to the cause message when there is no code', async () => {
    const cause = new TypeError('fetch failed');
    (cause as { cause?: unknown }).cause = { message: 'certificate has expired' };
    const fetch = vi.fn().mockRejectedValue(cause);
    const client = createClient(fetch as never);

    try {
      await client.get('/records');
    } catch (err) {
      expect((err as Error).message).toContain('certificate has expired');
    }
  });
});

describe('/a2a JSON-RPC error envelope', () => {
  const envelope = {
    jsonrpc: '2.0',
    error: {
      code: -32600,
      message: 'Validation Error',
      data: [
        {
          '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
          reason: 'VALIDATION_ERROR',
          domain: 'a2a-protocol.org',
          metadata: { detail: 'body/params must be object', recoveryHint: 'Send params as an object.', retryable: 'false', requestId: 'req-1' },
        },
      ],
    },
    id: '1',
  };

  it('maps ErrorInfo metadata onto the error fields and keeps code a string', async () => {
    const client = createClient(mockFetch({ ok: false, status: 400, json: envelope }));
    const err = await client.post('/a2a', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ValidationError);
    const e = err as ValidationError;
    expect(e.code).toBe('VALIDATION_ERROR');
    expect(e.message).toBe('body/params must be object');
    expect(e.recoveryHint).toBe('Send params as an object.');
    expect(e.requestId).toBe('req-1');
    expect(e.retryable).toBe(false);
    expect(e.details).toEqual(envelope.error);
  });

  it('falls back to the JSON-RPC code, as a string, when there is no ErrorInfo', async () => {
    const client = createClient(
      mockFetch({ ok: false, status: 400, json: { jsonrpc: '2.0', error: { code: -32600, message: 'Invalid Request' }, id: null } }),
    );
    const e = (await client.post('/a2a', {}).catch((x: unknown) => x)) as ValidationError;
    expect(e.code).toBe('-32600');
    expect(e.message).toBe('Invalid Request');
  });
});

describe('idempotencyKey on the failure that may have applied the write', () => {
  const aborting = () => {
    const err = new Error('aborted');
    err.name = 'AbortError';
    return vi.fn().mockRejectedValue(err);
  };

  it('a TimeoutError carries the Idempotency-Key every attempt sent', async () => {
    const fetch = aborting();
    const client = createClient(fetch as never, { maxRetries: 1, retryDelay: 1 });
    const err = (await client.post('/v1/records', {}).catch((e: unknown) => e)) as TimeoutError;
    expect(err).toBeInstanceOf(TimeoutError);
    expect(fetch).toHaveBeenCalledTimes(2);
    const sent = fetch.mock.calls.map((c) => c[1].headers['Idempotency-Key']);
    expect(sent[0]).toBeTruthy();
    expect(sent[1]).toBe(sent[0]);
    expect(err.idempotencyKey).toBe(sent[0]);
  });

  it('a caller-supplied key is the one surfaced, and a read has none', async () => {
    const client = createClient(aborting() as never);
    const w = (await client.post('/v1/records', {}, { idempotencyKey: 'mine-1' }).catch((e: unknown) => e)) as TimeoutError;
    expect(w.idempotencyKey).toBe('mine-1');
    const r = (await client.get('/v1/records').catch((e: unknown) => e)) as TimeoutError;
    expect(r.idempotencyKey).toBeUndefined();
  });
});

describe('JSON routes: a body that is not JSON', () => {
  function textFetch(status: number, statusText: string, contentType: string, text: string) {
    return vi.fn().mockResolvedValue({
      ok: false,
      status,
      statusText,
      headers: new Headers({ 'content-type': contentType }),
      text: vi.fn().mockResolvedValue(text),
    });
  }

  it("keeps a proxy's HTML error page on rawBody", async () => {
    const page = '<html>bad gateway</html>';
    const fetchFn = textFetch(502, 'Bad Gateway', 'text/html', page);
    const err = (await createClient(fetchFn as never)
      .get('/v1/records/x')
      .catch((e: unknown) => e)) as AgledgerApiError;
    expect(err).toBeInstanceOf(AgledgerApiError);
    expect(err.status).toBe(502);
    expect(err.code).toBe('unknown');
    expect(err.message).toBe('Bad Gateway');
    expect(new TextDecoder().decode(err.rawBody)).toBe(page);
  });

  it('leaves rawBody unset on a JSON error body and on an empty one', async () => {
    const json = textFetch(404, 'Not Found', 'application/problem+json', JSON.stringify({ error: 'NOT_FOUND', detail: 'gone' }));
    const jsonErr = (await createClient(json as never).get('/v1/records/x').catch((e: unknown) => e)) as AgledgerApiError;
    expect(jsonErr.code).toBe('NOT_FOUND');
    expect(jsonErr.rawBody).toBeUndefined();

    const empty = textFetch(503, 'Service Unavailable', 'text/plain', '');
    const emptyErr = (await createClient(empty as never).get('/v1/records/x').catch((e: unknown) => e)) as AgledgerApiError;
    expect(emptyErr.message).toBe('Service Unavailable');
    expect(emptyErr.rawBody).toBeUndefined();
  });
});

describe('binary routes: the error body the Server sent', () => {
  function binaryFetch(status: number, statusText: string, contentType: string, body: Uint8Array) {
    return vi.fn().mockResolvedValue({
      ok: false,
      status,
      statusText,
      headers: new Headers({ 'content-type': contentType }),
      arrayBuffer: vi.fn().mockResolvedValue(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)),
    });
  }

  it('reads a JSON problem body, as a malformed path parameter is answered', async () => {
    const problem = {
      type: '/problems/validation-error',
      title: 'Validation Error',
      status: 400,
      error: 'VALIDATION_ERROR',
      detail: 'params/entryId must match format "uuid"',
    };
    const bytes = new TextEncoder().encode(JSON.stringify(problem));
    const fetchFn = binaryFetch(400, 'Bad Request', 'application/problem+json; charset=utf-8', bytes);
    const err = (await createClient(fetchFn as never)
      .requestBinary('GET', '/v1/scitt/entries/x')
      .catch((e: unknown) => e)) as ValidationError;
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.code).toBe('VALIDATION_ERROR');
    expect(err.message).toBe('params/entryId must match format "uuid"');
    expect(err.type).toBe('/problems/validation-error');
    expect(err.rawBody).toEqual(bytes);
  });

  // The body the Server answers to one zero byte on POST /v1/scitt/entries.
  const SCITT_PROBLEM =
    'oyBrQmFkIFJlcXVlc3QheDlib2R5IGNvdWxkIG5vdCBiZSBkZWNvZGVkIGFzIGEgdGFnZ2VkIENPU0VfU2lnbjEgZW52ZWxvcGUjeBwvcHJvYmxlbXMvc2NyYXBpLWJhZC1yZXF1ZXN0';

  it.each(['binary call', 'JSON call'])('decodes the CBOR problem body of a SCITT route (%s)', async (via) => {
    const bytes = new Uint8Array(Buffer.from(SCITT_PROBLEM, 'base64'));
    const fetchFn = binaryFetch(400, 'Bad Request', 'application/concise-problem-details+cbor', bytes);
    const http = createClient(fetchFn as never);
    const call = via === 'binary call'
      ? http.requestBinary('POST', '/v1/scitt/entries', { body: new Uint8Array([0]), contentType: 'application/cose' })
      : http.post('/v1/scitt/entries', {});
    const err = (await call.catch((e: unknown) => e)) as ValidationError;
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.title).toBe('Bad Request');
    expect(err.detail).toBe('body could not be decoded as a tagged COSE_Sign1 envelope');
    expect(err.message).toBe(err.detail);
    expect(err.type).toBe('/problems/scrapi-bad-request');
    expect(err.code).toBe('unknown');
    expect(err.body).toMatchObject({ title: err.title, detail: err.detail, type: err.type });
    expect(err.rawBody).toEqual(bytes);
  });

  it('falls back to the status text on CBOR it cannot read, with the bytes on rawBody', async () => {
    const bytes = new Uint8Array([0xa2, 0x20, 0x69, 0x4e]);
    const fetchFn = binaryFetch(404, 'Not Found', 'application/concise-problem-details+cbor', bytes);
    const err = (await createClient(fetchFn as never)
      .requestBinary('GET', '/v1/scitt/entries/00000000-0000-0000-0000-000000000000')
      .catch((e: unknown) => e)) as NotFoundError;
    expect(err).toBeInstanceOf(NotFoundError);
    expect(err.code).toBe('unknown');
    expect(err.message).toBe('Not Found');
    expect(err.rawBody).toEqual(bytes);
  });
});
