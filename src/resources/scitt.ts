import { path } from '../path.js';
import type { HttpClient } from '../http.js';
import type {
  RequestOptions,
  ScittConfiguration,
  ScittCheckpoint,
  ScittSignedHead,
  ListScittCheckpointsParams,
  ScittConsistencyProof,
  ScittConsistencyProofParams,
  Page,
} from '../types.js';

/**
 * SCITT Transparency Service surface (draft-ietf-scitt-scrapi-09).
 *
 * Customers register Signed Statements (COSE_Sign1) and receive Receipts
 * (COSE_Sign1 carrying RFC 9162 Merkle inclusion proofs per
 * draft-ietf-cose-merkle-tree-proofs-18). Reads return Transparent Statements
 * (Signed Statement + Receipt(s) composed at unprotected label 394). The
 * Transparency Service's COSE_KeySet is available at `/.well-known/scitt-keys`
 * for offline Receipt verification.
 *
 * Wire types are `application/cose` for entries and `application/cose-key-set`
 * for keys. 4xx / 5xx return `application/concise-problem-details+cbor`
 * (RFC 9290), which the SDK decodes: `title`, `detail` and `type` on
 * the `AgledgerApiError` are the Server's, `code` is `'unknown'` (these bodies
 * carry no code; branch on `type`), and `rawBody` holds the bytes.
 */
export class ScittResource {
  readonly entries: ScittEntriesResource;
  readonly keys: ScittKeysResource;

  constructor(private readonly http: HttpClient) {
    this.entries = new ScittEntriesResource(http);
    this.keys = new ScittKeysResource(http);
  }

  /**
   * Fetch the SCRAPI discovery document (`/.well-known/scitt-configuration`,
   * unauthenticated): registration/resolution/checkpoint endpoints plus
   * supported signature algorithms and registration policies. Returns JSON.
   */
  getConfiguration(options?: RequestOptions): Promise<ScittConfiguration> {
    return this.http.get<ScittConfiguration>('/.well-known/scitt-configuration', undefined, {
      authOverride: 'none',
      ...options,
    });
  }

  /**
   * Fetch the org's signed SCITT log checkpoint (tree head). The signature
   * covers a canonical input prefixed by `logId`. Returns JSON.
   */
  getCheckpoint(options?: RequestOptions): Promise<ScittCheckpoint> {
    return this.http.get<ScittCheckpoint>('/v1/scitt/checkpoint', undefined, options);
  }

  /**
   * List the signed tree heads the org's log has published, oldest first: one
   * per tree size each registration reached, plus one per size and key that
   * {@link getCheckpoint} signed. `treeSize` narrows to the heads at one size,
   * which is how a monitor fetches the head at a past size to check a
   * consistency proof against. Keyset-paged.
   */
  listCheckpoints(params?: ListScittCheckpointsParams, options?: RequestOptions): Promise<Page<ScittSignedHead>> {
    return this.http.getPage<ScittSignedHead>('/v1/scitt/checkpoints', params as Record<string, unknown>, options);
  }

  /**
   * Fetch the RFC 9162 section 2.1.4 consistency proof that the tree of size
   * `first` is a prefix of the tree of size `second`, for a monitor holding two
   * signed heads. Needs `0 < first <= second <=` the current tree size. Verify
   * `consistencyPath` against the `rootHex` of the heads you hold
   * ({@link listCheckpoints}), not against the roots in the response.
   */
  getConsistencyProof(params: ScittConsistencyProofParams, options?: RequestOptions): Promise<ScittConsistencyProof> {
    return this.http.get<ScittConsistencyProof>('/v1/scitt/consistency-proof', params as unknown as Record<string, unknown>, options);
  }
}

/** What {@link ScittEntriesResource.register} returns. */
export interface ScittRegistration {
  /** The Receipt: tagged COSE_Sign1 bytes carrying the Merkle inclusion proof. */
  receipt: Uint8Array;
  /** The id of the entry created, read from `Location`; null when the response carried no such header. */
  entryId: string | null;
  /** The `Location` header as the Server sent it, or null. */
  location: string | null;
}

export class ScittEntriesResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * Register a customer-prepared Signed Statement.
   *
   * @param signedStatement Tagged COSE_Sign1 bytes (the Signed Statement).
   * @returns The Receipt as tagged COSE_Sign1 bytes, with the id of the entry
   *   the Server created (the last segment of its `Location` header, the id
   *   {@link get} takes) and that header as sent. Per SCITT spec, posting the
   *   same bytes twice creates two distinct entries.
   */
  async register(signedStatement: Uint8Array, options?: RequestOptions): Promise<ScittRegistration> {
    const { bytes, headers } = await this.http.requestBinaryResponse('POST', '/v1/scitt/entries', {
      ...options,
      body: signedStatement,
      contentType: 'application/cose',
      accept: 'application/cose',
    });
    const location = headers.get('location');
    const segment = (location ?? '').replace(/[?#].*$/s, '').split('/').findLast((part) => part !== '') ?? null;
    return { receipt: bytes, entryId: segment === null ? null : decodeURIComponent(segment), location };
  }

  /**
   * Read a Transparent Statement (Signed Statement + Receipt(s)) by entry id.
   */
  get(entryId: string, options?: RequestOptions): Promise<Uint8Array> {
    return this.http.requestBinary('GET', path`/v1/scitt/entries/${entryId}`, {
      ...options,
      accept: 'application/cose',
    });
  }
}

export class ScittKeysResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * Fetch the Transparency Service's COSE_KeySet (unauthenticated).
   *
   * Returned as CBOR bytes: an array of COSE_Key maps. Each carries `kid`
   * (label 2), `kty` (label 1) and `alg` (label 3) with its public key: `kty` 7
   * (AKP) and `pub` (label -1) for an ML-DSA key, the Server's default, or
   * `kty` 2 (EC2) with `crv`/`x`/`y` for ES384. Use the resolved key to verify
   * Receipts offline.
   */
  list(options?: RequestOptions): Promise<Uint8Array> {
    return this.http.requestBinary('GET', '/.well-known/scitt-keys', {
      ...options,
      accept: 'application/cose-key-set',
      authOverride: 'none',
    });
  }

  /** Fetch a single COSE_Key by kid (unauthenticated). */
  get(kid: string, options?: RequestOptions): Promise<Uint8Array> {
    return this.http.requestBinary('GET', path`/.well-known/scitt-keys/${kid}`, {
      ...options,
      accept: 'application/cose-key',
      authOverride: 'none',
    });
  }
}
