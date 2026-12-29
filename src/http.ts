import { createRequire } from 'node:module';

/**
 * `Retry-After` as milliseconds: the header's delay-seconds form when it
 * parses as a non-negative number, else a 429 body's `retryAfterSeconds`,
 * else null. An HTTP-date, which nothing in front of the Server sends, reads
 * as null rather than as a wait of NaN.
 */
/**
 * The longest timeout a timer can hold (2^31 - 1 ms); past it Node fires at
 * once, so every call would time out.
 */
const MAX_TIMEOUT_MS = 2_147_483_647;

/** A request timeout in ms, refused unless it is a finite number above 0 that a timer can hold. */
function checkedTimeout(timeout: unknown): number {
  if (typeof timeout !== 'number' || !Number.isFinite(timeout) || timeout <= 0 || timeout > MAX_TIMEOUT_MS) {
    throw new ConfigurationError(`timeout must be a number of milliseconds above 0 and at most ${MAX_TIMEOUT_MS} (got ${String(timeout)}).`);
  }
  return timeout;
}

/**
 * JSON.stringify replacer: a number that JSON cannot carry (NaN, Infinity) is
 * refused rather than sent as null, as the Python SDK refuses it.
 */
function refuseNonFinite(this: unknown, key: string, value: unknown): unknown {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new ConfigurationError(`The request body holds ${String(value)}${key ? ` at "${key}"` : ''}, which JSON cannot carry.`);
  }
  return value;
}

function retryAfterMs(header: string | null, bodySeconds: unknown): number | null {
  // delay-seconds is 1*DIGIT (RFC 9110 section 10.2.3); a decimal fraction
  // from a proxy is taken too. Number() alone would also read '0x10' as 16 and
  // '' as 0. The same rule as the Python SDK.
  if (header !== null && /^\d+(?:\.\d+)?$/.test(header.trim())) {
    return Math.round(Number(header.trim()) * 1000);
  }
  if (typeof bodySeconds === 'number' && Number.isFinite(bodySeconds) && bodySeconds >= 0) {
    return Math.round(bodySeconds * 1000);
  }
  return null;
}
import type {
  AgledgerClientOptions,
  BearerCredential,
  RequestOptions,
  RateLimitInfo,
  Page,
  AutoPaginateOptions,
  ApiErrorResponse,
  HeldBy,
  NextStep,
  RecordReadCompletion,
} from './types.js';
import {
  AgledgerApiError,
  AuthenticationError,
  PermissionError,
  NotFoundError,
  ConflictError,
  ValidationError,
  UnprocessableError,
  RateLimitError,
  ConnectionError,
  TimeoutError,
  ConfigurationError,
  PaginationLimitError,
  StreamHeldBackError,
} from './errors.js';
import { withLowercaseIds } from './body-uuids.js';
import { CONCISE_PROBLEM_DETAILS, readConciseProblemDetails } from './problem-details.js';

/**
 * The routes that take an `AGLedger-On-Behalf-Of` delegation token: the ones the
 * Server validates and seals into the signed entry. It refuses the header with
 * 400 on every other authenticated mutation, so the SDK raises before sending
 * rather than let a token ride a request that cannot use it.
 */
const ON_BEHALF_OF_ROUTES: ReadonlyArray<readonly [method: string, pattern: RegExp]> = [
  ['POST', /\/a2a$/],
  ['POST', /\/v1\/records$/],
  ['POST', /\/v1\/records\/bulk$/],
  ['PATCH', /\/v1\/records\/[^/]+$/],
  [
    'POST',
    /\/v1\/records\/[^/]+\/(?:transition|cancel|revision|accept|reject|decline|performer-response|approve|deny|revoke|redeem|references|verdict|completions|dispute|dispute\/evidence|dispute\/withdraw|compliance-records|ai-impact-assessment)$/,
  ],
  ['POST', /\/v1\/disputes\/[^/]+\/resolve$/],
];

/**
 * Marks a call made through `client.request()`. The escape hatch reaches
 * routes this SDK does not model, including ones a newer Server delegates, so
 * its `onBehalfOf` goes out as given and the Server answers for it.
 */
export const ESCAPE_HATCH: unique symbol = Symbol('agledger.escapeHatch');

/** Whether `AGLedger-On-Behalf-Of` may ride a request to this method and URL. */
export function acceptsOnBehalfOf(method: string, url: string): boolean {
  const { pathname } = new URL(url);
  return ON_BEHALF_OF_ROUTES.some(([m, pattern]) => m === method && pattern.test(pathname));
}

const DEFAULT_TIMEOUT = 30_000;
const DEFAULT_MAX_RETRIES = 3;
const MAX_BACKOFF = 30_000;
/**
 * Longest `Retry-After` the SDK sleeps through. A Server that asks for more
 * than this gets its error thrown (the error's `retryAfter` carries the ask)
 * rather than a call that hangs for the requested time.
 */
const MAX_RETRY_AFTER = MAX_BACKOFF;

/**
 * A walk waits out a held-back page (`heldBack: true`) and resends its cursor.
 * It gives the caller the cursor to resume from instead when the Server asks for
 * more than this many seconds, or when this many held-back pages arrive in a row (the 20th raises).
 */
const HELD_BACK_MAX_WAIT_SECONDS = 300;
const HELD_BACK_MAX_PAGES = 20;
/** Wait on a held-back page that names no `retryAfterSeconds`. */
const HELD_BACK_DEFAULT_WAIT_SECONDS = 5;

/**
 * Runaway guard on an unbounded auto-paginating walk. Hitting it is an error,
 * not a stopping point: see {@link HttpClient.paginate}.
 */
const DEFAULT_MAX_PAGES = 100;

// Derive the SDK version from package.json at runtime so the version headers
// (User-Agent / X-SDK-Version) can never drift from the published version.
// At runtime this file is dist/http.js, so `../package.json` resolves to the
// shipped package root package.json (always included in the npm tarball).
const require = createRequire(import.meta.url);
const { version: SDK_VERSION } = require('../package.json') as { version: string };

/**
 * Message for a failed connection. `fetch failed` is undici's generic text:
 * DNS failure, connection refused, and TLS problems all print identically, so
 * the caller's first debugging step was working out which host the SDK even
 * called. Name the request and the underlying cause code.
 */
function connectionErrorMessage(method: string, url: string, cause: Error): string {
  const inner = (cause as { cause?: { code?: unknown; message?: unknown } }).cause;
  const code = typeof inner?.code === 'string' ? inner.code : undefined;
  const detail = code ?? (typeof inner?.message === 'string' ? inner.message : undefined);
  return `Network error: ${cause.message} (${method} ${url}${detail ? `: ${detail}` : ''})`;
}

// Strip trailing slashes with a single linear scan. A regex like /\/+$/ is
// O(n^2) on inputs of many slashes (CodeQL js/polynomial-redos); this is O(n).
function stripTrailingSlashes(s: string): string {
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === 47 /* '/' */) end--;
  return s.slice(0, end);
}

/**
 * Serialize one query parameter onto a URLSearchParams.
 *
 * A plain object becomes the API's bracket notation (`metadata[key]=value`),
 * which is what `criteria` and `metadata` on GET /v1/records/search expect.
 * Before this existed the value went through `String(value)` and arrived as the
 * literal `[object Object]`, so every metadata-filtered search 400'd.
 *
 * A Date becomes an ISO-8601 string rather than the JS locale form, which the
 * date-time query params (`from`, `to`, `updatedAfter`, …) reject.
 */
function appendQueryParam(search: URLSearchParams, key: string, value: unknown): void {
  if (value instanceof Date) {
    search.set(key, value.toISOString());
    return;
  }
  if (Array.isArray(value)) {
    // Repeat the key rather than comma-joining. No query parameter in the API
    // is array-typed today, so this only has to be unsurprising, not clever.
    for (const item of value) {
      if (item === undefined || item === null) continue;
      search.append(key, item instanceof Date ? item.toISOString() : scalar(key, item));
    }
    return;
  }
  if (typeof value === 'object' && value !== null) {
    // Only a plain object has the bracket form; a Set or Map has no own
    // entries and used to send nothing at all.
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new ConfigurationError(`Query parameter ${key} must be a string, number, boolean, Date, array or plain object; a ${value.constructor.name} has no query-string form.`);
    }
    for (const [sub, subValue] of Object.entries(value as Record<string, unknown>)) {
      if (subValue === undefined || subValue === null) continue;
      search.set(`${key}[${sub}]`, subValue instanceof Date ? subValue.toISOString() : scalar(`${key}[${sub}]`, subValue));
    }
    return;
  }
  search.set(key, scalar(key, value));
}

/**
 * A query value as text. The bracket form goes one level deep
 * (`criteriaGte[amount]=500`), so an object or array below that has no wire
 * form; it is refused rather than sent as `[object Object]`, which the Server
 * would read as a filter on that literal string.
 */
function scalar(name: string, value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  throw new ConfigurationError(`Query parameter ${name} must be a string, number or boolean; nested objects and arrays have no query-string form.`);
}

/** Where the Authorization header comes from. */
type AuthSource =
  | { kind: 'static'; token: string }
  | { kind: 'function'; fn: () => string | Promise<string> }
  | { kind: 'credential'; credential: BearerCredential };

/** What one request needs from the shared attempt loop. */
interface SendSpec<T> {
  method: string;
  url: string;
  accept: string;
  options: RequestOptions | undefined;
  body?: string | Uint8Array;
  /** Request-specific headers such as `Content-Type`. */
  headers?: Record<string, string>;
  idempotencyKey?: string;
  signature: Record<string, string>;
  /** Reads a 2xx response; runs inside the timeout window. */
  readOk(response: Response): Promise<T>;
  /** Reads a non-2xx response into the body the error classes take. */
  readFailure(response: Response): Promise<{ body: Record<string, unknown>; raw?: Uint8Array }>;
}

/** The error for a call the caller cancelled with its own `signal`. */
function abortedError(idempotencyKey?: string, cause?: Error): ConnectionError {
  return new ConnectionError('Request aborted', cause ?? new Error('AbortError'), idempotencyKey);
}

/** The bearer one attempt was sent with, and the credential that issued it. */
interface ResolvedAuth {
  header?: string;
  token?: string;
  credential?: BearerCredential;
}

/**
 * Per-request auth state across attempts. A 401 on a credential's bearer
 * earns exactly one forced refresh and one retry, which spends no retry
 * budget and waits no backoff.
 */
interface AuthRetryState {
  forceRefresh: boolean;
  rejectedToken?: string;
  reauthenticated: boolean;
}

function resolveAuthSource(options: AgledgerClientOptions): AuthSource {
  const hasKey = options.apiKey !== undefined;
  const hasBearer = options.bearerToken !== undefined;
  if (hasKey === hasBearer) {
    throw new ConfigurationError(
      hasKey
        ? 'Pass apiKey or bearerToken, not both.'
        : 'A credential is required: pass apiKey (an agl_ key) or bearerToken (a string, a function returning one, or a credential such as oidcCertCredential()).',
    );
  }
  if (hasKey) {
    if (typeof options.apiKey !== 'string' || options.apiKey === '') {
      throw new ConfigurationError('apiKey must be a non-empty string.');
    }
    return { kind: 'static', token: options.apiKey };
  }
  const bearer = options.bearerToken;
  if (typeof bearer === 'string') {
    if (bearer === '') throw new ConfigurationError('bearerToken must not be empty.');
    return { kind: 'static', token: bearer };
  }
  if (typeof bearer === 'function') return { kind: 'function', fn: bearer };
  if (bearer && typeof bearer === 'object' && typeof bearer.getToken === 'function') {
    return { kind: 'credential', credential: bearer };
  }
  throw new ConfigurationError(
    'bearerToken must be a string, a function returning one, or a credential with getToken().',
  );
}

/** Release a response body the client will not read, so the connection can be reused. */
async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Nothing to release.
  }
}

/**
 * An `/a2a` HTTP 4xx answers with a JSON-RPC envelope, not a problem body: the
 * human text and recovery guidance sit in `error.data[0].metadata` (a
 * `google.rpc.ErrorInfo`), and `error.code` is the numeric JSON-RPC code. Map it
 * onto the problem-body fields the error classes read, so `code` stays a string
 * (the ErrorInfo `reason`, the same machine code a REST `error` carries; the
 * JSON-RPC number as a string when there is none). The raw JSON-RPC error object
 * stays on `details`.
 */
function jsonRpcErrorBody(parsed: Record<string, unknown>): Record<string, unknown> | undefined {
  const err = parsed.error;
  if (parsed.jsonrpc !== '2.0' || !err || typeof err !== 'object' || Array.isArray(err)) return undefined;
  const rpc = err as { code?: unknown; message?: unknown; data?: unknown };
  const info = Array.isArray(rpc.data) ? (rpc.data[0] as Record<string, unknown> | undefined) : undefined;
  const reason = typeof info?.reason === 'string' ? info.reason : undefined;
  const raw = info && typeof info.metadata === 'object' && info.metadata ? (info.metadata as Record<string, unknown>) : {};
  const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
  const message = text(rpc.message);
  return {
    error: reason ?? (typeof rpc.code === 'number' || typeof rpc.code === 'string' ? String(rpc.code) : 'unknown'),
    title: message,
    detail: text(raw.detail) ?? message,
    recoveryHint: text(raw.recoveryHint),
    requestId: text(raw.requestId),
    // ErrorInfo metadata is a string map, so a boolean arrives as "false".
    retryable: raw.retryable === 'true' ? true : raw.retryable === 'false' ? false : undefined,
    details: err,
  };
}

/** A response's media type, lowercase and without parameters. */
function mediaType(response: Response): string {
  return (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
}

/**
 * An error response's JSON body, or the status line when it has none. A body
 * that is not a JSON object (a proxy's HTML error page on a JSON route) comes
 * back as `raw`, so the caller still has what the response said. CBOR problem
 * details, which `client.request()` meets on a SCITT route, are read as on a
 * binary call.
 */
async function readErrorBody(response: Response): Promise<{ body: Record<string, unknown>; raw?: Uint8Array }> {
  if (mediaType(response) === CONCISE_PROBLEM_DETAILS) return readBinaryErrorBody(response);
  let text = '';
  try {
    text = await response.text();
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const body = parsed as Record<string, unknown>;
      return { body: jsonRpcErrorBody(body) ?? body };
    }
  } catch {
    // Not JSON, or the body could not be read.
  }
  const body = { error: 'unknown', detail: response.statusText || `HTTP ${response.status}` };
  return text ? { body, raw: new TextEncoder().encode(text) } : { body };
}

/**
 * The error body of a binary route. A SCITT route's own errors are CBOR problem
 * details; a request the Server refuses before the handler (a malformed path
 * parameter) is answered in JSON. Either names what the caller needs. A body
 * that is neither gives the status line, with the bytes on `rawBody`.
 */
async function readBinaryErrorBody(response: Response): Promise<{ body: Record<string, unknown>; raw: Uint8Array }> {
  const raw = new Uint8Array(await response.arrayBuffer());
  return { body: binaryErrorBody(response, raw), raw };
}

function binaryErrorBody(response: Response, bytes: Uint8Array): Record<string, unknown> {
  const type = mediaType(response);
  if (type === CONCISE_PROBLEM_DETAILS) {
    const problem = readConciseProblemDetails(bytes);
    if (problem) return problem;
  }
  if (type === 'application/json' || type.endsWith('+json')) {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const body = parsed as Record<string, unknown>;
        return jsonRpcErrorBody(body) ?? body;
      }
    } catch {
      // Not the JSON it was labelled.
    }
  }
  return { error: 'unknown', detail: response.statusText || `HTTP ${response.status}` };
}

/** Failures getting a token that a later attempt may not repeat. */
function isRetryableAuthFailure(err: unknown): boolean {
  if (err instanceof AgledgerApiError) return err.retryable;
  return err instanceof ConnectionError;
}

/**
 * Whether a refused request is sent again. 429 and 5xx always are. A 409 is
 * only when the Server's body says `retryable: true`, which it does for
 * `IDEMPOTENCY_KEY_IN_FLIGHT` and `GATE_PASS_IN_FLIGHT`: the first means an
 * earlier request under the same `Idempotency-Key` still holds the key, the
 * second that the Server is still evaluating a completion on the Record. Every
 * mutating request in this client carries an `Idempotency-Key` that stays the
 * same across attempts, so the resend replays or is told it committed rather
 * than running twice. A 409 with `retryable: false`
 * (`IDEMPOTENT_WRITE_COMMITTED` among them) is never resent.
 *
 * A 408 follows the same rule. The Server answers `REQUEST_BODY_TIMEOUT` with
 * `retryable: true` when the body did not finish arriving, and it ran nothing.
 * A proxy's own 408 carries no such statement and is not resent.
 */
function isRetryableStatus(status: number, error: AgledgerApiError): boolean {
  if (status === 429 || status >= 500) return true;
  return (status === 408 || status === 409) && error.retryable === true;
}

export class HttpClient {
  private readonly auth: AuthSource;
  private readonly baseUrl: string;
  private readonly maxRetries: number;
  private readonly timeout: number;
  private readonly fetchFn: typeof globalThis.fetch;
  private readonly idempotencyKeyPrefix: string;
  private _rateLimitInfo: RateLimitInfo | null = null;
  private _lastRequestId: string | null = null;

  /** Rate limit info from the most recent response. Null if headers not present. */
  get rateLimitInfo(): RateLimitInfo | null {
    return this._rateLimitInfo;
  }

  /** Request ID from the most recent API response (`X-Request-Id` header). Null if not present. */
  get lastRequestId(): string | null {
    return this._lastRequestId;
  }

  constructor(options: AgledgerClientOptions) {
    // No default base URL. Every AGLedger deployment is self-hosted, so there
    // is no server we could sensibly point at; the old placeholder
    // (agledger.example.com) resolved nowhere and turned a missing option into
    // a DNS failure against a host the caller never named, discoverable only by
    // reading dist/http.js. Fail here, where the mistake is.
    if (!options.baseUrl) {
      throw new ConfigurationError(
        'baseUrl is required. AGLedger is self-hosted, so the SDK cannot guess your Server: ' +
          "pass the base URL of your instance, e.g. new AgledgerClient({ apiKey, baseUrl: 'https://agledger.internal' }).",
      );
    }
    this.baseUrl = stripTrailingSlashes(options.baseUrl);
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    if (!Number.isInteger(this.maxRetries) || this.maxRetries < 0) {
      throw new ConfigurationError('maxRetries must be an integer, 0 or more.');
    }
    this.timeout = checkedTimeout(options.timeout ?? DEFAULT_TIMEOUT);
    this.fetchFn = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.idempotencyKeyPrefix = options.idempotencyKeyPrefix ?? '';
    // After baseUrl, so a client missing both reports the base URL first.
    this.auth = resolveAuthSource(options);
  }

  async get<T>(
    path: string,
    params?: Record<string, unknown>,
    options?: RequestOptions,
  ): Promise<T> {
    const url = this.buildUrl(path, params);
    return this.request<T>('GET', url, undefined, options);
  }

  async post<T>(
    path: string,
    body?: unknown,
    options?: RequestOptions,
    params?: Record<string, unknown>,
  ): Promise<T> {
    const url = this.buildUrl(path, params);
    return this.request<T>('POST', url, body, options);
  }

  async put<T>(
    path: string,
    body?: unknown,
    options?: RequestOptions,
    params?: Record<string, unknown>,
  ): Promise<T> {
    const url = this.buildUrl(path, params);
    return this.request<T>('PUT', url, body, options);
  }

  async patch<T>(
    path: string,
    body?: unknown,
    options?: RequestOptions,
    params?: Record<string, unknown>,
  ): Promise<T> {
    const url = this.buildUrl(path, params);
    return this.request<T>('PATCH', url, body, options);
  }

  async delete<T>(
    path: string,
    body?: unknown,
    options?: RequestOptions,
    params?: Record<string, unknown>,
  ): Promise<T> {
    const url = this.buildUrl(path, params);
    return this.request<T>('DELETE', url, body, options);
  }

  /**
   * Binary-body request with the same retry / idempotency / abort semantics as
   * the JSON path. Sends `body` (a Uint8Array) with `contentType` and reads
   * the response as `Uint8Array` (no JSON parsing). Use for SCITT
   * `application/cose` and `application/cose-sequence` flows.
   *
   * Errors: when the API returns a 4xx/5xx, the response body is captured raw
   * on `AgledgerApiError.rawBody`, and a JSON or CBOR problem body
   * (`application/concise-problem-details+cbor`, RFC 9290, on SCITT routes)
   * also fills the error's fields.
   */
  async requestBinary(
    method: 'GET' | 'POST',
    path: string,
    opts: {
      body?: Uint8Array;
      contentType?: string;
      accept?: string;
      params?: Record<string, unknown>;
    } & RequestOptions = {},
  ): Promise<Uint8Array> {
    return (await this.requestBinaryResponse(method, path, opts)).bytes;
  }

  /**
   * {@link requestBinary}, returning the response headers beside the bytes:
   * a binary 201 names what it created only in its `Location` header.
   */
  async requestBinaryResponse(
    method: 'GET' | 'POST',
    path: string,
    opts: {
      body?: Uint8Array;
      contentType?: string;
      accept?: string;
      params?: Record<string, unknown>;
    } & RequestOptions = {},
  ): Promise<{ bytes: Uint8Array; headers: Headers }> {
    const url = this.buildUrl(path, opts.params);
    const idempotencyKey =
      method === 'POST'
        ? opts.idempotencyKey || `${this.idempotencyKeyPrefix}${crypto.randomUUID()}`
        : undefined;
    const headers: Record<string, string> = {};
    if (opts.body) headers['Content-Type'] = opts.contentType ?? 'application/octet-stream';
    return this.send<{ bytes: Uint8Array; headers: Headers }>({
      method,
      url,
      accept: opts.accept ?? 'application/octet-stream',
      options: opts,
      body: opts.body,
      headers,
      idempotencyKey,
      signature: await this.signatureHeaders(opts, opts.body),
      readOk: async (response) => ({ bytes: new Uint8Array(await response.arrayBuffer()), headers: response.headers }),
      readFailure: readBinaryErrorBody,
    });
  }

  /**
   * Fetch a list endpoint and normalize the response into Page<T>.
   * Handles both current inconsistent responses (bare arrays, various envelope shapes)
   * and the target format ({ data, hasMore, nextCursor, total }).
   */
  async getPage<T>(
    path: string,
    params?: Record<string, unknown>,
    options?: RequestOptions,
  ): Promise<Page<T>> {
    const raw = await this.get<unknown>(path, params, options);
    return this.normalizePage<T>(raw);
  }

  /**
   * `getPage`, plus the sibling fields the list envelope carried alongside
   * `data`. `normalizePage` builds a fresh Page and drops everything it does
   * not know about, which silently loses diagnostics an endpoint returns next
   * to its rows (the checkpoint schedule, for one). Resources that need
   * one of those call this and merge it onto the page.
   */
  async getPageWithEnvelope<T>(
    path: string,
    params?: Record<string, unknown>,
    options?: RequestOptions,
  ): Promise<{ page: Page<T>; envelope: Record<string, unknown> }> {
    const raw = await this.get<unknown>(path, params, options);
    const envelope = raw && !Array.isArray(raw) && typeof raw === 'object'
      ? (raw as Record<string, unknown>)
      : {};
    return { page: this.normalizePage<T>(raw), envelope };
  }

  /**
   * Async iterator for auto-paginating through all pages. Yields individual items.
   *
   * A walk with no explicit bound runs to the end of the listing. `DEFAULT_MAX_PAGES`
   * is a runaway guard behind it, and hitting it throws {@link PaginationLimitError}
   * rather than returning a prefix that looks like the whole listing. Set `maxPages`
   * or `maxItems` to stop early on purpose: those bounds are yours, so they end the
   * walk quietly. `maxItems` must be an integer, 1 or more (anything else throws a
   * RangeError). A page that reports more rows but carries no cursor to continue
   * from also throws {@link PaginationLimitError}: the walk cannot proceed, and
   * returning would pass a prefix off as the whole listing.
   */
  async *paginate<T>(
    path: string,
    params?: Record<string, unknown>,
    options?: RequestOptions & AutoPaginateOptions,
  ): AsyncGenerator<T, void, undefined> {
    const maxItems = options?.maxItems;
    if (maxItems !== undefined && (!Number.isInteger(maxItems) || maxItems < 1)) {
      throw new RangeError('maxItems must be an integer, 1 or more.');
    }
    let itemsYielded = 0;
    for await (const raw of this.paginatePages<unknown>(path, params, options)) {
      for (const item of this.normalizePage<T>(raw).data) {
        yield item;
        itemsYielded++;
        if (maxItems !== undefined && itemsYielded >= maxItems) return;
      }
    }
  }

  /**
   * Async iterator over the whole pages of a cursor-paginated route, each the
   * response body as the Server sent it. {@link paginate} is built on it, so the
   * walk follows the same rules: `maxPages` and the runaway guard, the
   * {@link PaginationLimitError} on a page that reports more rows with no
   * cursor, and the held-back pages of the bulk audit export, each yielded as
   * it came, then the same cursor resent after `retryAfterSeconds`, or
   * {@link StreamHeldBackError} past 300 seconds or 20 held-back pages in a row.
   */
  async *paginatePages<P>(
    path: string,
    params?: Record<string, unknown>,
    options?: RequestOptions & Pick<AutoPaginateOptions, 'maxPages'>,
  ): AsyncGenerator<P, void, undefined> {
    const ceilingIsDefault = options?.maxPages === undefined;
    const maxPages = options?.maxPages ?? DEFAULT_MAX_PAGES;
    if (!Number.isInteger(maxPages) || maxPages < 1) {
      throw new RangeError('maxPages must be an integer, 1 or more.');
    }
    let cursor: string | undefined;
    let pagesRead = 0;
    let itemsRead = 0;
    let heldBackPages = 0;

    while (pagesRead < maxPages) {
      const pageParams = { ...params, ...(cursor ? { cursor } : {}) };
      const raw = await this.get<unknown>(path, pageParams, options);
      const page = this.normalizePage<unknown>(raw);
      const envelope = raw && !Array.isArray(raw) && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
      // A held-back page (the bulk audit export) stopped short of entries a
      // long transaction on the Server has not committed: the walk is not
      // done, and the same cursor resumes it after `retryAfterSeconds`. An
      // empty one is not the end of the listing, so it is neither counted as a
      // page nor allowed to end the walk.
      if (envelope.heldBack === true) {
        heldBackPages++;
        const resume = page.nextCursor || cursor;
        const wait =
          typeof envelope.retryAfterSeconds === 'number' && envelope.retryAfterSeconds >= 0
            ? envelope.retryAfterSeconds
            : HELD_BACK_DEFAULT_WAIT_SECONDS;
        yield raw as P;
        itemsRead += page.data.length;
        if (wait > HELD_BACK_MAX_WAIT_SECONDS || heldBackPages >= HELD_BACK_MAX_PAGES) {
          const heldBy = envelope.heldBy && typeof envelope.heldBy === 'object' ? (envelope.heldBy as HeldBy) : null;
          throw new StreamHeldBackError(path, resume, wait, heldBackPages, itemsRead, heldBy);
        }
        await this.sleep(wait * 1000, options?.signal, options?.idempotencyKey);
        cursor = resume;
        continue;
      }
      heldBackPages = 0;
      pagesRead++;

      yield raw as P;
      itemsRead += page.data.length;

      if (!page.hasMore) return;
      if (!page.nextCursor) {
        throw new PaginationLimitError(
          path,
          pagesRead,
          itemsRead,
          maxPages,
          `Pagination of ${path} stopped after ${itemsRead} item(s): the response says more rows ` +
            `exist but carries no cursor to continue from, so the rows yielded are a prefix of the listing.`,
        );
      }
      cursor = page.nextCursor;
    }

    // Fell out of the loop, which only happens with a cursor still in hand.
    if (ceilingIsDefault) {
      throw new PaginationLimitError(path, pagesRead, itemsRead, maxPages);
    }
  }

  /**
   * Fetch an NDJSON endpoint. Returns parsed lines and the cursor from
   * the X-AGLedger-Stream-Cursor response header.
   */
  async getNdjson<T = Record<string, unknown>>(
    path: string,
    params?: Record<string, unknown>,
    options?: RequestOptions,
  ): Promise<{ data: T[]; cursor: string | null; holdbackSeconds: number | null }> {
    const url = this.buildUrl(path, params);
    return this.send({
      method: 'GET',
      url,
      accept: 'application/x-ndjson',
      options,
      signature: {},
      readOk: async (response) => {
        const text = await response.text();
        const lines = text.split('\n').filter((l) => l.trim().length > 0);
        const data = lines.map((line) => JSON.parse(line) as T);
        const cursor = response.headers.get('X-AGLedger-Stream-Cursor') ?? null;
        // Whole seconds the page stops short of now. Absent on a Server that
        // predates the header, and absent on a 503, which served no page at
        // all; both read as null rather than as a caught-up zero. So is a
        // value that is not a whole number: the contract carries no fraction,
        // so `3.5` is a header this SDK does not understand rather than 3.5
        // seconds of holdback. `Number()` would have taken it.
        const holdbackRaw = response.headers.get('X-AGLedger-Stream-Holdback-Seconds');
        const holdbackSeconds =
          holdbackRaw !== null && /^[+-]?\d+$/.test(holdbackRaw.trim())
            ? Number(holdbackRaw.trim())
            : null;
        return { data, cursor, holdbackSeconds };
      },
      readFailure: readErrorBody,
    });
  }

  /**
   * The bearer for one attempt. A per-request `authOverride` wins; otherwise
   * the configured source is asked, which for a function or a credential
   * means a call every attempt.
   */
  private async resolveAuth(options: RequestOptions | undefined, state: AuthRetryState): Promise<ResolvedAuth> {
    if (options?.authOverride === 'none') return {};
    if (options?.authOverride) return { header: `Bearer ${options.authOverride}` };
    const source = this.auth;
    if (source.kind === 'static') return { header: `Bearer ${source.token}` };
    if (source.kind === 'function') {
      const token = await source.fn();
      if (typeof token !== 'string' || token === '') {
        throw new ConfigurationError('The bearerToken function returned no token.');
      }
      return { header: `Bearer ${token}`, token };
    }
    const token = await source.credential.getToken({
      baseUrl: this.baseUrl,
      fetch: this.fetchFn,
      forceRefresh: state.forceRefresh,
      rejectedToken: state.rejectedToken,
    });
    state.forceRefresh = false;
    return { header: `Bearer ${token}`, token, credential: source.credential };
  }

  /**
   * Whether a 401 on this attempt earns the one forced refresh and retry: only
   * a credential's bearer, and only once per request.
   */
  private async shouldReauthenticate(
    status: number,
    auth: ResolvedAuth,
    state: AuthRetryState,
  ): Promise<boolean> {
    if (status !== 401 || !auth.credential || state.reauthenticated) return false;
    // Spent here, not on the retry: the probe below runs at most once a request.
    state.reauthenticated = true;
    if (await this.bearerStillAccepted(auth.token)) return false;
    state.forceRefresh = true;
    state.rejectedToken = auth.token;
    return true;
  }

  /**
   * Whether the Server still accepts the bearer a request was just refused
   * with. A 401 is not always about the credential: the Server also answers
   * 401 for an `AGLedger-On-Behalf-Of` token that does not validate and for an
   * `X-Agent-Signature` that does not verify, and a new cert fixes neither.
   * One `GET /v1/auth/me` with the same bearer tells them apart; when it
   * succeeds, the 401 surfaces as the Server sent it. Any other answer, or no
   * answer, reads as the bearer refused.
   */
  private async bearerStillAccepted(token: string | undefined): Promise<boolean> {
    if (!token) return false;
    try {
      const probe = await this.fetchFn(this.buildUrl('/v1/auth/me'), {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': `agledger-node/${SDK_VERSION}`,
          'X-SDK-Version': SDK_VERSION,
          Authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(this.timeout),
      });
      await discardBody(probe);
      return probe.ok;
    } catch {
      return false;
    }
  }

  /** Signature headers over the exact body bytes, when the credential signs. */
  private async signatureHeaders(
    options: RequestOptions | undefined,
    body: Uint8Array | undefined,
  ): Promise<Record<string, string>> {
    if (!body || body.length === 0 || options?.authOverride) return {};
    if (this.auth.kind !== 'credential' || !this.auth.credential.signBody) return {};
    return this.auth.credential.signBody(body);
  }

  /** Headers every request carries, before per-request overrides. */
  private baseHeaders(accept: string, auth: ResolvedAuth, options: RequestOptions | undefined): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: accept,
      'User-Agent': `agledger-node/${SDK_VERSION}`,
      'X-SDK-Version': SDK_VERSION,
    };
    if (auth.header) headers.Authorization = auth.header;
    if (options?.onBehalfOf) headers['AGLedger-On-Behalf-Of'] = options.onBehalfOf;
    return headers;
  }

  private buildUrl(path: string, params?: Record<string, unknown>): string {
    const raw = path.startsWith('/') ? `${this.baseUrl}${path}` : `${this.baseUrl}/${path}`;
    const url = new URL(raw);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null) continue;
        appendQueryParam(url.searchParams, key, value);
      }
    }
    return url.toString();
  }

  private async request<T>(
    method: string,
    url: string,
    body?: unknown,
    options?: RequestOptions,
  ): Promise<T> {
    // Idempotency keys for all mutating methods
    const needsIdempotencyKey = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
    // An empty key is no key: it used to send no Idempotency-Key at all.
    const idempotencyKey =
      options?.idempotencyKey ||
      (needsIdempotencyKey
        ? `${this.idempotencyKeyPrefix}${crypto.randomUUID()}`
        : undefined);

    // Serialize once: a body signature covers these exact bytes, so every
    // attempt sends the same string.
    const payload = body !== undefined
      ? JSON.stringify(withLowercaseIds(method, url.split('?')[0] ?? url, body), refuseNonFinite)
      : undefined;
    const signature = await this.signatureHeaders(
      options,
      payload !== undefined ? new TextEncoder().encode(payload) : undefined,
    );
    const headers: Record<string, string> = {};
    if (payload !== undefined) headers['Content-Type'] = 'application/json';
    return this.send<T>({
      method,
      url,
      accept: 'application/json',
      options,
      body: payload,
      headers,
      idempotencyKey,
      signature,
      readOk: async (response) => (response.status === 204 ? (undefined as T) : ((await response.json()) as T)),
      readFailure: readErrorBody,
    });
  }

  /**
   * The one attempt loop behind every request. Per attempt it resolves the
   * credential, arms the timeout, sends, and reads the body inside the same
   * timeout window, so a Server that answers its headers and then stalls
   * still times out. A caller's `signal` ends the call at once: it is not a
   * timeout, is never retried, interrupts the backoff sleep, and its listener
   * is removed when the attempt ends.
   */
  private async send<T>(spec: SendSpec<T>): Promise<T> {
    const { method, url, options, idempotencyKey } = spec;
    const viaEscapeHatch = (options as { [ESCAPE_HATCH]?: true } | undefined)?.[ESCAPE_HATCH] === true;
    if (options?.onBehalfOf && !viaEscapeHatch && !acceptsOnBehalfOf(method, url)) {
      throw new ConfigurationError(
        `onBehalfOf is not accepted on ${method} ${new URL(url).pathname}: the Server takes the AGLedger-On-Behalf-Of header on Record writes, completions, disputes, references, compliance filings and A2A only.`,
      );
    }
    const signal = options?.signal;
    const timeout = options?.timeout === undefined ? this.timeout : checkedTimeout(options.timeout);
    const authState: AuthRetryState = { forceRefresh: false, reauthenticated: false };
    let lastError: Error | undefined;
    let skipBackoff = false;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (signal?.aborted) throw abortedError(idempotencyKey);
      if (attempt > 0 && !skipBackoff) {
        const wait = this.backoff(attempt, lastError);
        if (wait === null) throw lastError;
        await this.sleep(wait, signal, idempotencyKey);
      }
      skipBackoff = false;

      let auth: ResolvedAuth;
      try {
        auth = await this.resolveAuth(options, authState);
      } catch (err) {
        if (!isRetryableAuthFailure(err)) throw err;
        lastError = err as Error;
        continue;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      const onAbort = (): void => controller.abort();
      signal?.addEventListener('abort', onAbort, { once: true });

      const headers = this.baseHeaders(spec.accept, auth, options);
      if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
      Object.assign(headers, spec.headers, spec.signature);
      if (options?.headers) Object.assign(headers, options.headers);

      try {
        const response = await this.fetchFn(url, {
          method,
          headers,
          body: spec.body as RequestInit['body'],
          signal: controller.signal,
        });

        this.parseRateLimitHeaders(response.headers);
        this._lastRequestId = response.headers.get('x-request-id');

        if (response.ok) return await spec.readOk(response);

        const errorBody = await spec.readFailure(response);
        if (await this.shouldReauthenticate(response.status, auth, authState)) {
          attempt--;
          skipBackoff = true;
          continue;
        }

        const error = this.mapError(response.status, errorBody.body, response.headers);
        if (errorBody.raw) error.rawBody = errorBody.raw;

        // Retry on 429, 5xx and a 408 or 409 the Server marks retryable
        if (isRetryableStatus(response.status, error)) {
          lastError = error;
          continue;
        }
        throw error;
      } catch (err) {
        if (err instanceof AgledgerApiError) throw err;
        if (signal?.aborted) throw abortedError(idempotencyKey, err as Error);

        const cause = err as Error;
        lastError =
          cause.name === 'AbortError'
            ? new TimeoutError(method, url, timeout, cause, idempotencyKey)
            : new ConnectionError(connectionErrorMessage(method, url, cause), cause, idempotencyKey);
        // Retry network errors and timeouts
        continue;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
    }

    // The constructor holds maxRetries to 0 or more, so at least one attempt ran.
    throw lastError ?? new ConfigurationError('maxRetries must be an integer, 0 or more.');
  }

  private mapError(
    status: number,
    body: Record<string, unknown>,
    headers: Headers,
  ): AgledgerApiError {
    // Forward the full body so error classes can surface every documented
    // field (recoveryHint, refreshUrl, missingScopes, nextSteps, RFC 9457
    // detail/title, validationErrors, …). A whitelist here silently drops
    // fields the error classes read straight off the body: caught by live
    // integration testing, not the mocked unit tests. Only requestId needs
    // normalizing, since it can fall back to the response header.
    const errorBody = {
      ...body,
      requestId: (body.requestId as string | undefined) || headers.get('x-request-id') || undefined,
    } as ApiErrorResponse;
    // Read on every status, not only 429: a load balancer or proxy answers
    // 503 with a Retry-After of its own, and a retry that ignores it lands
    // inside the window it named. The header is the primary source; a 429
    // body also carries `retryAfterSeconds`, which covers a proxy that strips
    // headers. Only the delay-seconds form is read: the Server and the
    // proxies in front of it send seconds, never an HTTP-date.
    const retryAfter = retryAfterMs(headers.get('Retry-After'), errorBody.retryAfterSeconds);

    switch (status) {
      case 400:
        return new ValidationError(errorBody, retryAfter);
      case 401:
        return new AuthenticationError(errorBody, retryAfter);
      case 403:
        return new PermissionError(errorBody, retryAfter);
      case 404:
        return new NotFoundError(errorBody, retryAfter);
      case 409:
        return new ConflictError(errorBody, retryAfter);
      case 422:
        return new UnprocessableError(errorBody, retryAfter);
      case 429:
        return new RateLimitError(errorBody, retryAfter);
      default:
        return new AgledgerApiError(status, errorBody, retryAfter);
    }
  }

  /**
   * Milliseconds to wait before the next attempt, or null when the Server
   * asked for longer than `MAX_RETRY_AFTER`: the caller gets that error
   * instead of a sleep that long.
   */
  private backoff(attempt: number, lastError?: Error): number | null {
    let delay = Math.min(1000 * Math.pow(2, attempt - 1), MAX_BACKOFF);

    // Honor Retry-After from any answer that carried one (a 429 from the
    // Server, a 503 from whatever sits in front of it): the Server's own
    // statement of when to come back, so wait at least that long.
    if (lastError instanceof AgledgerApiError && lastError.retryAfter) {
      if (lastError.retryAfter > MAX_RETRY_AFTER) return null;
      delay = Math.max(delay, lastError.retryAfter);
    }

    // Add 0–25% jitter
    const jitter = delay * Math.random() * 0.25;
    return delay + jitter;
  }

  private parseRateLimitHeaders(headers: Headers): void {
    const limit = headers.get('x-ratelimit-limit');
    const remaining = headers.get('x-ratelimit-remaining');
    const reset = headers.get('x-ratelimit-reset');
    if (limit !== null && remaining !== null && reset !== null) {
      this._rateLimitInfo = {
        limit: parseInt(limit, 10),
        remaining: parseInt(remaining, 10),
        reset: parseInt(reset, 10),
      };
    }
  }

  /**
   * Normalize any list response shape into Page<T>.
   * Handles: bare array, { data }, { data, hasMore, nextCursor, total },
   * { data, total, limit, offset }, { data, next_cursor }.
   */
  private normalizePage<T>(raw: unknown): Page<T> {
    // Bare array
    if (Array.isArray(raw)) {
      return { data: raw as T[], hasMore: false };
    }

    // A null or non-object body: an empty page, not a TypeError on `.data`.
    if (raw === null || typeof raw !== 'object') {
      return { data: [], hasMore: false };
    }

    const obj = raw as Record<string, unknown>;
    const data = (Array.isArray(obj.data) ? obj.data : []) as T[];
    const nextCursor = (obj.nextCursor || obj.next_cursor || null) as string | null;
    // The two siblings the list envelope names. Everything else it may carry is
    // still dropped here; `getPageWithEnvelope` is the way to read those.
    const extras: Partial<Page<T>> = {};
    if (Array.isArray(obj.nextSteps)) extras.nextSteps = obj.nextSteps as NextStep[];
    if (obj.recordRead && typeof obj.recordRead === 'object') {
      extras.recordRead = obj.recordRead as RecordReadCompletion;
    }

    // Explicit hasMore from API
    if (typeof obj.hasMore === 'boolean') {
      return { data, hasMore: obj.hasMore, nextCursor, total: obj.total as number | undefined, ...extras };
    }

    // Offset-based: infer hasMore from total/limit/offset
    if (typeof obj.total === 'number' && typeof obj.limit === 'number' && typeof obj.offset === 'number') {
      return {
        data,
        hasMore: obj.offset + obj.limit < obj.total,
        nextCursor,
        total: obj.total,
        ...extras,
      };
    }

    // Cursor-based: hasMore if cursor present
    return { data, hasMore: !!nextCursor, nextCursor, total: obj.total as number | undefined, ...extras };
  }

  private sleep(ms: number, signal?: AbortSignal, idempotencyKey?: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const onAbort = (): void => {
        clearTimeout(timer);
        reject(abortedError(idempotencyKey));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
}
