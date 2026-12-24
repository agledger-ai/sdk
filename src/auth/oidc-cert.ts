import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import type { ApiErrorResponse, BearerCredential, BearerTokenContext, IssueEphemeralCertResult } from '../types.js';
import { AgledgerApiError, ConfigurationError, ConnectionError } from '../errors.js';
import { withLowercaseIds } from '../body-uuids.js';

/** Domain-separation prefix the Server verifies a cert proof-of-possession under. */
const POP_CONTEXT = 'agledger.oidc.cert.v1\n';

/** Domain-separation prefix the Server verifies an agent body signature under. */
const AGENT_SIG_CONTEXT = 'agledger.agent.sig.v1\n';

const DEFAULT_REFRESH_FRACTION = 0.5;
const EXCHANGE_TIMEOUT_MS = 30_000;

/**
 * Longest wait before trying again after a refresh-point exchange failed while
 * the current cert still works.
 */
const RETRY_EXCHANGE_AFTER_MS = 30_000;

const REUSED_TOKEN_HINT =
  'getOidcToken returned a token that was already exchanged. The Server accepts each OIDC token id once, ' +
  'so getOidcToken must return a new token (a new jti) on every call.';

export interface OidcCertCredentialOptions {
  /**
   * Returns a new OIDC token (compact JWS) from your identity provider on
   * every call: a workload identity federation call, a token command, or a
   * projected Kubernetes service-account token read from disk. Called once
   * per exchange. The Server accepts each token id (`jti`) once, so a token
   * that was already exchanged is refused with 409.
   *
   * A source that cannot mint on demand, such as a token file the kubelet
   * rotates on its own schedule, can hand back the previous token at a
   * refresh. While the current cert is still valid the credential keeps using
   * it and asks again shortly; once the cert has expired, or after a request
   * made with it is refused, a reused token is an error.
   */
  getOidcToken: () => string | Promise<string>;
  /**
   * Optional assertion of the agent the cert binds to. It never chooses the
   * agent: the token does, through the trusted issuer's `claimMapping.agent_id`,
   * an agent carrying the token's `oidcIss`/`oidcSub`, or auto-provisioning.
   * When sent it must equal that agent, so the exchange fails with 403
   * `CERT_AGENT_BINDING_MISMATCH` rather than binding an agent you did not
   * expect (also when the token binds to no agent). Read the thrown
   * {@link OidcExchangeError}'s `recoveryHint` for the binding to make. To bind
   * an agent, `PATCH /v1/agents/{id}` with `oidcIss`/`oidcSub`, or set
   * `claimMapping.agent_id` on the trusted issuer.
   */
  agentId?: string;
  /**
   * Fraction of the cert's lifetime after which the next request re-exchanges
   * ahead of expiry. Default 0.5. Must be greater than 0 and at most 1.
   */
  refreshFraction?: number;
  /**
   * The algorithm of the key pair the cert binds. Default `ES384` (ECDSA
   * P-384): every Server from 4.0.0 verifies it, a FIPS-mode Server included, and its
   * request signature is 128 characters.
   *
   * `ML-DSA-87` and `ML-DSA-65` are the post-quantum choices. Before picking
   * one, read `capabilities.agentKeyAlgorithms` on `GET /v1/conformance`: a
   * FIPS-mode Server lists only `ES384` and refuses an ML-DSA key with 400.
   * Under ML-DSA-87 every request carries a signature header of 6172
   * characters and a cert of about 12 KB as its bearer, so any proxy between
   * you and the Server needs header room for both.
   */
  keyAlgorithm?: AgentKeyAlgorithm;
}

/** The algorithms a cert's key pair can be. */
export type AgentKeyAlgorithm = 'ES384' | 'ML-DSA-87' | 'ML-DSA-65';

/** A cert key's public half as sent at exchange: a P-384 EC JWK, or an AKP JWK (RFC 9964) for ML-DSA. */
export type AgentCertPublicKeyJwk =
  | { kty: 'EC'; crv: 'P-384'; x: string; y: string }
  | { kty: 'AKP'; alg: 'ML-DSA-87' | 'ML-DSA-65'; pub: string };

/** The credential {@link oidcCertCredential} returns. */
export interface OidcCertCredential extends BearerCredential {
  /**
   * The public half of the key every cert from this credential is bound to,
   * as the JWK sent at exchange. It is what an offline verifier needs to
   * re-check the agent signatures this credential sealed into the chain.
   */
  readonly publicKeyJwk: AgentCertPublicKeyJwk;
}

/**
 * The Server refused the OIDC-token-for-cert exchange. Carries the Server's
 * status and error body (read `recoveryHint`), with the OIDC token scrubbed
 * from anything that echoed it back.
 */
export class OidcExchangeError extends AgledgerApiError {
  constructor(status: number, body: ApiErrorResponse) {
    super(status, body);
    this.name = 'OidcExchangeError';
    this.message = `OIDC cert exchange failed (HTTP ${status}): ${this.message}`;
  }
}

/** The mint instant a cert JWS signs as `iat`, in milliseconds, or undefined when it carries none. */
function mintedAt(certJws: string): number | undefined {
  try {
    const payload = JSON.parse(Buffer.from(certJws.split('.')[1] ?? '', 'base64url').toString('utf8')) as { iat?: unknown };
    return typeof payload.iat === 'number' && Number.isFinite(payload.iat) ? payload.iat * 1000 : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A credential that exchanges your identity provider's OIDC token for a
 * short-lived AGLedger cert (`POST /v1/auth/oidc/cert`) and presents the cert
 * as the bearer. Pass it as `bearerToken`:
 *
 * ```ts
 * const client = new AgledgerClient({
 *   baseUrl: 'https://agledger.internal',
 *   bearerToken: oidcCertCredential({ getOidcToken: () => readFile(tokenPath, 'utf8') }),
 * });
 * ```
 *
 * It holds one key pair (`keyAlgorithm`, ES384 by default), generated in memory when the credential is
 * created and never written anywhere. Each exchange binds that key to a new
 * cert. The cert is re-exchanged once `refreshFraction` of its lifetime has
 * passed, and once more if a request made with it is refused with 401.
 * Concurrent requests share a single exchange.
 *
 * Because the credential holds the cert's key, it also signs every request
 * body: `X-Agent-Signature-Content-Hash` carries `sha256:<hex>` of the exact
 * bytes sent and `X-Agent-Signature` the key's signature over it. The Server
 * verifies it on every authenticated route and seals it into every chain entry
 * the request writes. Only this credential sends the headers: the Server
 * refuses them with 400 under any other credential (an API key, or an
 * admin or platform OIDC bearer).
 */
export function oidcCertCredential(options: OidcCertCredentialOptions): OidcCertCredential {
  if (typeof options?.getOidcToken !== 'function') {
    throw new ConfigurationError('oidcCertCredential needs getOidcToken, a function returning a fresh OIDC token.');
  }
  const refreshFraction = options.refreshFraction ?? DEFAULT_REFRESH_FRACTION;
  if (typeof refreshFraction !== 'number' || !(refreshFraction > 0 && refreshFraction <= 1)) {
    throw new ConfigurationError(
      `refreshFraction must be greater than 0 and at most 1; got ${String(options.refreshFraction)}.`,
    );
  }
  const { getOidcToken, agentId } = options;
  const keyAlgorithm = options.keyAlgorithm ?? 'ES384';
  if (!AGENT_KEY_ALGORITHMS.includes(keyAlgorithm)) {
    throw new ConfigurationError(`keyAlgorithm must be one of ${AGENT_KEY_ALGORITHMS.join(', ')}; got ${String(options.keyAlgorithm)}.`);
  }
  const { publicKey, privateKey } = generateAgentKeyPair(keyAlgorithm);
  const publicKeyJwk = publicJwk(publicKey, keyAlgorithm);
  /** The raw signature the Server reads: ML-DSA as it is, ES384 as the 96-byte r||s. */
  const signAgent = (input: string): string =>
    (keyAlgorithm === 'ES384'
      ? sign('sha384', Buffer.from(input, 'utf8'), { key: privateKey, dsaEncoding: 'ieee-p1363' })
      : sign(null, Buffer.from(input, 'utf8'), privateKey)
    ).toString('base64');

  let cached: { token: string; refreshAt: number; expiresAt: number } | undefined;
  let inflight: Promise<string> | undefined;
  // A cert is one Server's. Shared between clients for two Servers, each
  // would be handed the other's cert, refuse it, and spend an exchange.
  let server: string | undefined;

  async function exchange(ctx: BearerTokenContext): Promise<string> {
    const oidcToken = await getOidcToken();
    if (typeof oidcToken !== 'string' || oidcToken.trim() === '') {
      throw new ConfigurationError('getOidcToken returned no token.');
    }
    const token = oidcToken.trim();
    const sub = subjectOf(token);
    const proofOfPossession = signAgent(`${POP_CONTEXT}${sub}`);
    const body = JSON.stringify(
      withLowercaseIds('POST', '/v1/auth/oidc/cert', { oidcToken: token, publicKeyJwk, proofOfPossession, ...(agentId ? { agentId } : {}) }),
    );

    const url = `${ctx.baseUrl}/v1/auth/oidc/cert`;
    let response: Response;
    try {
      response = await ctx.fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body,
        signal: AbortSignal.timeout(EXCHANGE_TIMEOUT_MS),
      });
    } catch (err) {
      const cause = err as Error;
      throw new ConnectionError(`OIDC cert exchange failed: ${cause.message} (POST ${url})`, cause);
    }

    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      parsed = undefined;
    }
    if (!response.ok) {
      const errorBody = (scrub(parsed, token) ?? {
        error: 'unknown',
        detail: response.statusText || `HTTP ${response.status}`,
      }) as ApiErrorResponse;
      if (!errorBody.requestId) errorBody.requestId = response.headers.get('x-request-id') ?? undefined;
      if (response.status === 409) {
        // The source handed back a token the Server already exchanged. At a
        // refresh point getToken keeps the current cert; this is the error
        // for when there is no cert left to keep.
        const error = new OidcExchangeError(409, errorBody);
        error.message = `${error.message}. ${REUSED_TOKEN_HINT}`;
        throw error;
      }
      const error = new OidcExchangeError(response.status, errorBody);
      // The Server lists the key algorithms it binds when it refuses one. The
      // token is not consumed by that refusal, so a new credential can send it again.
      const binds = Array.isArray(errorBody.allowedValues) ? errorBody.allowedValues.filter((v): v is string => typeof v === 'string') : [];
      if (response.status === 400 && binds.length > 0 && !binds.includes(keyAlgorithm)) {
        error.message = `${error.message}. This Server binds ${binds.join(', ')} agent keys and this credential holds an ${keyAlgorithm} key: create the credential with keyAlgorithm: '${binds.includes('ES384') ? 'ES384' : binds[0]}'.`;
      }
      throw error;
    }

    const result = parsed as Partial<IssueEphemeralCertResult> | undefined;
    const certJws = result?.certJws;
    const issuedAt = Date.parse(result?.cert?.issuedAt ?? '');
    const expiresAt = Date.parse(result?.cert?.expiresAt ?? '');
    if (typeof certJws !== 'string' || !Number.isFinite(issuedAt) || !Number.isFinite(expiresAt)) {
      throw new OidcExchangeError(response.status, {
        error: 'invalid_exchange_response',
        detail: 'the response carried no certJws or no cert validity window',
      });
    }
    // Measure the refresh point on this machine's clock from the cert's own
    // lifetime, so clock skew against the Server cannot make a fresh cert
    // look stale or an expired one look fresh. The lifetime runs from the
    // mint, which the cert JWS signs as `iat`: `cert.issuedAt` is the start
    // of validity, which a Server sets before the mint to cover a replica
    // whose clock is behind, and time counted from it would outlast the cert.
    const lifetime = Math.max(0, expiresAt - (mintedAt(certJws) ?? issuedAt));
    const now = Date.now();
    cached = { token: certJws, refreshAt: now + refreshFraction * lifetime, expiresAt: now + lifetime };
    return certJws;
  }

  return {
    publicKeyJwk: Object.freeze({ ...publicKeyJwk }),

    async getToken(ctx: BearerTokenContext): Promise<string> {
      server ??= ctx.baseUrl;
      if (ctx.baseUrl !== server) {
        throw new ConfigurationError(
          `This OIDC cert credential holds a cert from ${server}, and a cert is good only on the Server that issued it. Build a separate oidcCertCredential() for ${ctx.baseUrl}.`,
        );
      }
      if (inflight) return inflight;
      const refused =
        !!cached && ctx.forceRefresh && (ctx.rejectedToken === undefined || ctx.rejectedToken === cached.token);
      const now = Date.now();
      if (cached && !refused && now < cached.refreshAt) return cached.token;
      // Only an ahead-of-expiry refresh has a cert to fall back on. A forced
      // exchange (the Server refused the cert) or one after expiry has none,
      // so its failure is the request's failure.
      const fallback = cached && !refused && now < cached.expiresAt ? cached : undefined;
      inflight = exchange(ctx)
        .catch((err: unknown) => {
          const t = Date.now();
          if (!fallback || cached !== fallback || t >= fallback.expiresAt) throw err;
          // The IdP or the Server is unavailable, or the source repeated a
          // token: keep the cert that still works and try again shortly.
          fallback.refreshAt = t + Math.max(1_000, Math.min(RETRY_EXCHANGE_AFTER_MS, (fallback.expiresAt - t) / 4));
          return fallback.token;
        })
        .finally(() => {
          inflight = undefined;
        });
      return inflight;
    },

    signBody(body: Uint8Array): Record<string, string> {
      const hex = createHash('sha256').update(body).digest('hex');
      const signature = signAgent(`${AGENT_SIG_CONTEXT}${hex}`);
      return {
        'X-Agent-Signature-Content-Hash': `sha256:${hex}`,
        'X-Agent-Signature': signature,
      };
    },
  };
}

const AGENT_KEY_ALGORITHMS: readonly AgentKeyAlgorithm[] = ['ES384', 'ML-DSA-87', 'ML-DSA-65'];

function generateAgentKeyPair(algorithm: AgentKeyAlgorithm): { publicKey: KeyObject; privateKey: KeyObject } {
  if (algorithm === 'ES384') return generateKeyPairSync('ec', { namedCurve: 'secp384r1' });
  try {
    return generateKeyPairSync(algorithm === 'ML-DSA-87' ? 'ml-dsa-87' : 'ml-dsa-65');
  } catch (err) {
    throw new ConfigurationError(
      `This runtime cannot generate an ${algorithm} key (${err instanceof Error ? err.message : String(err)}). Use keyAlgorithm: 'ES384', which every runtime and every Server from 4.0.0 supports.`,
    );
  }
}

/** The public key as the members the Server binds, and nothing else. */
function publicJwk(publicKey: KeyObject, algorithm: AgentKeyAlgorithm): AgentCertPublicKeyJwk {
  const jwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
  return algorithm === 'ES384'
    ? { kty: 'EC', crv: 'P-384', x: String(jwk['x']), y: String(jwk['y']) }
    : { kty: 'AKP', alg: algorithm, pub: String(jwk['pub']) };
}

/** The token's `sub`, read without verifying: the Server verifies the token. */
function subjectOf(token: string): string {
  // A compact JWS has exactly three segments, as the Python SDK requires.
  const segments = token.split('.');
  let sub: unknown;
  try {
    sub = segments.length === 3
      ? (JSON.parse(Buffer.from(segments[1] ?? '', 'base64url').toString('utf8')) as { sub?: unknown }).sub
      : undefined;
  } catch {
    sub = undefined;
  }
  if (typeof sub !== 'string' || sub === '') {
    throw new ConfigurationError(
      'The token from getOidcToken is not a JWT with a `sub` claim; the exchange signs over the subject.',
    );
  }
  return sub;
}

/**
 * The Server's 400 names the offending input, and for this route the input is
 * the OIDC token. An error object gets logged; the token must not go with it.
 */
function scrub(value: unknown, secret: string): unknown {
  if (typeof value === 'string') {
    if (value.includes(secret)) return value.split(secret).join('[redacted]');
    // A truncated echo is still most of a bearer.
    return value.length >= 16 && secret.includes(value) ? '[redacted]' : value;
  }
  if (Array.isArray(value)) return value.map((v) => scrub(v, secret));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v, secret)]));
  }
  return value;
}
