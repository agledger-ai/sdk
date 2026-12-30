/** A suggested next API call: guides agents through the lifecycle without prior state-machine knowledge. */
export interface NextStep {
  /** What to do next. */
  action: string;
  /** HTTP method. */
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Relative URL template (substitute {id} placeholders). */
  href: string;
  /** Why this step matters. */
  description: string;
  /** Action name expected to follow this one in the workflow, or absent at a terminal step. */
  afterThis?: string;
  /** Human-readable label for the workflow this step belongs to. */
  workflowLabel?: string;
  /** 1-indexed position of this step within its workflow. */
  workflowStep?: number;
  /** Total number of steps in this step's workflow. */
  workflowTotal?: number;
}


/** Rate limit metadata parsed from response headers. */
export interface RateLimitInfo {
  /** Max requests per window */
  limit: number;
  /** Remaining requests in current window */
  remaining: number;
  /** Seconds until the current window resets (the `x-ratelimit-reset` header), not a timestamp */
  reset: number;
}


/**
 * What the client hands a {@link BearerCredential} each time it needs a token.
 */
export interface BearerTokenContext {
  /** The client's base URL, trailing slashes removed. */
  baseUrl: string;
  /** The client's `fetch`, so a credential's own calls go through the same transport. */
  fetch: typeof globalThis.fetch;
  /**
   * True when the Server refused a request made with `rejectedToken` (401):
   * the credential must not hand that token out again.
   */
  forceRefresh: boolean;
  /**
   * The token the refused request carried. When the credential already holds
   * a different one (another request refreshed first), it can return that
   * instead of exchanging again.
   */
  rejectedToken?: string;
}

/**
 * A bearer the client drives rather than a fixed string: it is asked for a
 * token before every request, and asked again with `forceRefresh` once if a
 * request is refused with 401. {@link oidcCertCredential} is the one the SDK
 * ships.
 */
export interface BearerCredential {
  getToken(context: BearerTokenContext): Promise<string>;
  /**
   * Headers to attach to a request with a body, computed over the exact bytes
   * sent. Called once per request, before the first attempt.
   */
  signBody?(body: Uint8Array): Record<string, string> | Promise<Record<string, string>>;
}

/**
 * Client options. Pass exactly one of `apiKey` and `bearerToken`.
 */
export interface AgledgerClientOptions {
  /** API key (`agl_...`), sent as the bearer on every request. */
  apiKey?: string;
  /**
   * A bearer other than an API key, in one of three forms:
   *
   * - A string, sent as is.
   * - A function, called before every request (each retry included) with the
   *   result sent as the bearer. The client caches nothing, so the function
   *   decides freshness. Use it to hand the Server an admin OIDC token from
   *   your IdP directly. If the operator turned on `jtiSingleUse` for that
   *   trusted issuer, each token is accepted once, so the function must mint
   *   a fresh token on every call rather than return a cached one.
   * - A {@link BearerCredential}, such as {@link oidcCertCredential}, which
   *   exchanges an OIDC token for a short-lived cert and refreshes it.
   */
  bearerToken?: string | (() => string | Promise<string>) | BearerCredential;
  /**
   * Base URL of your AGLedger instance, e.g. `https://agledger.internal`.
   * Required: every deployment is self-hosted, so there is no default to fall
   * back to. Omitting it throws `ConfigurationError` at construction rather
   * than failing later against a placeholder host. Optional in
   * the type only so the error can carry a useful message.
   */
  baseUrl?: string;
  /** Max retries for 429/5xx/network errors (default: 3) */
  maxRetries?: number;
  /** Request timeout in ms (default: 30_000) */
  timeout?: number;
  /** Custom fetch implementation (for testing or non-standard runtimes) */
  fetch?: typeof globalThis.fetch;
  /** Prefix prepended to auto-generated idempotency keys */
  idempotencyKeyPrefix?: string;
}

export interface RequestOptions {
  /** Override idempotency key for this request */
  idempotencyKey?: string;
  /** Abort signal for cancellation. An abort ends the call with a `ConnectionError`; it is never retried. */
  signal?: AbortSignal;
  /** Override timeout for this request (ms). Covers reading the response body as well as waiting for the response. */
  timeout?: number;
  /**
   * Override authentication for this request.
   * - `'none'`: omit the Authorization header entirely (used for federation register/revoke).
   * - Any other string: sent as `Bearer <value>` (used for federation gateway bearer tokens).
   * - `undefined` (default): use the client's configured credential.
   *
   * An override also turns off body signing for the request.
   */
  authOverride?: 'none' | (string & {});
  /**
   * RFC 8693 delegation token (the token-exchange result your IdP issued) for
   * work done on behalf of a person or another party. Sent as the
   * `AGLedger-On-Behalf-Of` header beside your own credential, never instead
   * of it. Accepted on Record create, bulk create, update, transitions, verdict,
   * references, completion submit, disputes, compliance filings, and A2A; any
   * other call throws `ConfigurationError` before it is sent. The Server
   * validates it against a trusted issuer whose `appliesTo` is `principal` or
   * `any` and seals the delegation into the signed chain entry.
   */
  onBehalfOf?: string;
  /** Custom headers to merge with defaults for this request. */
  headers?: Record<string, string>;
}


/**
 * Request options for a `/v1/schemas/{type}` read or write, plus the publisher
 * scope.
 *
 * A bare `type` names a schema only while one publisher offers it. Once two do
 * (an imported peer manifest alongside a local registration), the Server
 * refuses with 422 `/problems/ambiguous-publisher` and lists the candidates on
 * `AgledgerApiError.publishers` rather than picking. Pass `publisher` to pin
 * one. Single-publisher orgs never need it.
 */
export interface SchemaScopeOptions extends RequestOptions {
  /** Publisher label to scope this call to, e.g. `local` or `acme-corp`. */
  publisher?: string;
}


/**
 * Pagination is not uniform across the API. Most listings page by cursor only
 * (keyset), a handful also take a numeric `offset`, and a few take neither.
 * The querystring rejects unknown properties, so offering a parameter an
 * endpoint does not take is a 400 rather than a no-op. These shapes exist so
 * each list method advertises only what its own route accepts.
 */
export interface LimitParams {
  limit?: number;
}

/** A list endpoint that pages by opaque cursor. */
export interface CursorListParams extends LimitParams {
  cursor?: string;
}

/**
 * A list endpoint that accepts both paging styles: the sub-Record, schema and
 * federation peer listings. Every other paginated listing is keyset only and
 * takes {@link CursorListParams}; sending `offset` there is a 400. Offset
 * paging skips or repeats rows on a listing that is written to while you walk
 * it, so prefer `cursor` here too.
 */
export interface ListParams extends LimitParams {
  offset?: number;
  cursor?: string;
}

/**
 * One page of a cursor-paginated list endpoint. A route that sends no cursor
 * returns {@link Listing} instead.
 */
export interface Page<T> {
  data: T[];
  hasMore: boolean;
  nextCursor?: string | null;
  total?: number;
  /** Suggested next actions, on the listings that carry guidance. */
  nextSteps?: NextStep[];
  /** Org-admin cross-party reads only: the chain entry this read appended. */
  recordRead?: RecordReadCompletion;
}

/**
 * The whole set a list endpoint holds, in one response. The route takes no
 * cursor and sends no `hasMore`; `total` is the row count.
 */
export interface Listing<T> {
  data: T[];
  total: number;
  /** Suggested next actions, on the listings that carry guidance. */
  nextSteps?: NextStep[];
  /** Org-admin cross-party reads only: the chain entry this read appended. */
  recordRead?: RecordReadCompletion;
}

/** Options for auto-pagination. */
export interface AutoPaginateOptions {
  /**
   * Cap the walk at this many pages. Unset, the walk runs to the end of the
   * listing behind a 100-page runaway guard, and hitting that guard throws
   * `PaginationLimitError` rather than returning a prefix silently. Set this
   * and the cap is yours, so the walk stops at it quietly.
   */
  maxPages?: number;
  /** Maximum total items to yield before stopping (default: unlimited). An integer, 1 or more; anything else throws a RangeError. */
  maxItems?: number;
}


export interface BatchResult<T> {
  results: Array<{
    index: number;
    status: 'created' | 'skipped' | 'failed';
    data?: T;
    error?: string;
  }>;
  summary: {
    total: number;
    created: number;
    skipped: number;
    failed: number;
  };
}

export interface BulkCreateResult {
  results: Array<{
    index: number;
    status: 'created' | 'replayed' | 'error';
    data?: RecordRow;
    error?: string;
    /** Error class of a `status: 'error'` item, e.g. `ValidationError`. */
    errorCode?: string;
    /**
     * RFC 9457 problem URI when the failure carries a narrower one than its
     * class, e.g. `/problems/ambiguous-publisher`. Branch on this rather than
     * on the `error` prose.
     */
    problemType?: string;
    /**
     * Structured extras from the failure, matching the singleton error body.
     * For `/problems/ambiguous-publisher` this carries `publishers` (the
     * candidate labels) and `recordType`.
     */
    context?: Record<string, unknown>;
    /**
     * What to do next about this item, when the failure carries a pointer.
     * Mirrors the `recoveryHint` a singleton caller gets in the RFC 9457 body.
     * For `/problems/idempotency-key-reuse` the fix is a fresh
     * `idempotencyKey`: resending the same item unchanged fails identically
     * until the key expires.
     */
    recoveryHint?: string;
    /**
     * The bounds the item broke, as a singleton caller gets them in the RFC
     * 9457 body: `field`, `parentValue`, `childValue`, `reason`, and
     * `tolerance` where one applies. Carried for the criteria byte cap, the
     * reference attributes byte cap, and constraints inherited from the parent.
     */
    constraintViolations?: Record<string, unknown>[];
    /**
     * The values the refused field may take, as a singleton caller gets them in
     * the RFC 9457 body. For an unregistered `type`, the set registered for the org.
     */
    allowedValues?: Array<string | number>;
    /**
     * The singleton 400's rebuild kit, carried on a refused item exactly as
     * `POST /v1/records` carries it in its error body: what the schema
     * refused (`validationErrors`), where the schema is (`schemaUrl`), which
     * type it is (`recordType`), the fields it needs and allows, and a
     * payload that passes. Resend the item rebuilt from these.
     */
    validationErrors?: Record<string, unknown>[];
    schemaUrl?: string;
    recordType?: string;
    requiredFields?: string[];
    optionalFields?: string[];
    examplePayload?: Record<string, unknown>;
  }>;
  summary: {
    total: number;
    succeeded: number;
    failed: number;
    /** Items answered as `replayed` (also counted in `succeeded`). */
    replayed?: number;
  };
  nextSteps?: NextStep[];
}


/**
 * Record Type identifier.
 *
 * The API ships NO built-in contract types: your org owns its entire type
 * namespace and you register your own via the Schema Development Toolkit
 * (`POST /v1/schemas`). Every new org is auto-seeded with five example
 * contracts you can use as-is, edit, rename, or delete:
 *   - `notarize-generic-v1` (notarize-only; the on-ramp)
 *   - `principal-gate-generic-v1` (completion + principal verdict)
 *   - `terminal-outcome-v1` (auto-gate child pattern)
 *   - `delegated-workflow-v1` (delegation-chain root)
 *   - `work-context-v1` (Agent Work Context checkpoints)
 *
 * Listed here only as a discovery hint; the type accepts any string, and these
 * may not be present if an org deleted them. The canonical set for an org is
 * `GET /v1/schemas`.
 */
export type RecordType =
  | 'notarize-generic-v1'
  | 'principal-gate-generic-v1'
  | 'terminal-outcome-v1'
  | 'delegated-workflow-v1'
  | 'work-context-v1'
  | (string & {});

/**
 * A row from the Type catalog (`GET /v1/schemas`): one entry per
 * (publisher, type). Lighter than {@link TypeSchema}: enough to triage the
 * catalog and pick a type to read in full via `schemas.get(type)`.
 */
export interface SchemaListItem {
  /** Type identifier (e.g. `acme-po-v1`). */
  type: RecordType;
  /** Latest version number for this type. */
  version?: number;
  /** Lifecycle status. `DISABLED` types reject new records. */
  status?: 'ACTIVE' | 'DISABLED' | (string & {});
  /** Human-readable name, or null. */
  displayName?: string | null;
  /** Customer-defined taxonomy label (no Server semantics), or null. */
  category?: string | null;
  /** Truncated preview of the per-type description (full text on `schemas.get(type)`), or null. */
  description?: string | null;
  /** URL to fetch a forkable template seeded from this type. */
  templateUrl?: string;
  /** Publisher label that owns this row. */
  publisher?: string;
  /** Owning org id, or null for platform-bundled types. Present only on platform-key reads without `orgId`. */
  orgId?: string | null;
  /**
   * The gate mode the type declares for Records that omit `gateMode`, or
   * `null` when it declares none, which a gated type may too. Mirrors
   * `defaultGateMode` on `schemas.get(type)`; {@link lifecycle} says whether
   * the type is gated.
   */
  defaultGateMode?: GateMode | null;
  /**
   * What Records of this type do: `notarize` (terminal at RECORDED on create),
   * `gated` (a completion, then a verdict) or `permit` (an action an approver
   * decides on). Absent from a Server that predates permits.
   */
  lifecycle?: SchemaLifecycle;
  /** The approval terms of a permit type; null on any other. */
  approval?: SchemaApproval | null;
}

export interface TypeSchema {
  type: RecordType;
  displayName?: string | null;
  description?: string | null;
  category?: string | null;
  version?: number;
  latestVersion?: number;
  status?: SchemaVersionStatus;
  /**
   * Whether this version is retired on its own (`schemas.disableVersion()`).
   * A retired version stays DISABLED through a type-level enable.
   */
  versionDisabled?: boolean;
  /**
   * Publisher label of the registration that answered this read. `local` for
   * Server-authored types, anything else for file-imported ones.
   *
   * This is how a publisher-pinned read confirms which registration replied.
   * Pin with the `publisher` option; an unpinned read of a type two publishers
   * offer is refused with a 422 `/problems/ambiguous-publisher` rather than
   * resolved arbitrarily, so on a 200 this field names the schema you got.
   */
  publisher?: string;
  /** `sha256:<hex>` of the JCS-canonicalized manifest. Federation peers compare schemas by this value. */
  manifestDigest?: string;
  /** How this row was authored. Federation digest-echo treats both identically. */
  trustClass?: 'local' | 'imported' | (string & {});
  /** Whether this Server exposes the schema to federated peer hubs. Row-only metadata, not in the canonical manifest. */
  federatable?: boolean;
  /**
   * V1 sharing default for Records of this type. `null` inherits the global
   * `AGLEDGER_DEFAULT_SHARE`; `true` or `false` is an explicit per-type
   * decision. A per-record `share` overrides it. Row-only metadata, not in the
   * canonical manifest.
   */
  defaultShare?: boolean | null;
  /**
   * Default gate mode for records of this type when the create payload omits
   * `gateMode`. `auto` (Server default) auto-settles against the principal's
   * pre-configured predicates; `principal` forces a principal-held verdict. An
   * explicit per-record `gateMode` always wins. Row-only metadata, not
   * canonicalized into the manifest digest.
   */
  defaultGateMode?: GateMode | null;
  /**
   * Bilateral co-signed Settlement Signal opt-in. `null` or `false` fires
   * signals single-signature (the firing Server only); `true` requests a
   * counter-signature from the counterparty before firing.
   */
  coSignRequired?: boolean | null;
  /**
   * When `true` (the default), opening a dispute against a Record of this type
   * flips `record.status` to DISPUTED while the dispute is in flight, restored
   * to the pre-dispute status on resolve or withdraw. When `false` the Record
   * holds its status throughout.
   */
  flipRecordStatusOnDispute?: boolean;
  /**
   * When `true` (the default), disputes on federated Records of this type
   * propagate to peers: the originator's dispute lifecycle emits federation
   * outbound jobs that update the counterparty.
   */
  federateDisputes?: boolean;
  recordSchema: Record<string, unknown>;
  completionSchema: Record<string, unknown>;
  rulesConfig?: SchemaRulesConfig;
  quickStart?: SchemaQuickStart | null;
  /** What Records of this Type do. */
  lifecycle?: SchemaLifecycle;
  /** The approval terms of a permit Type; null or absent on any other. */
  approval?: SchemaApproval | null;
}

/** Copy-pasteable example payloads for a contract type. */
export interface SchemaQuickStart {
  /** Minimal valid criteria example, synthesized from the record schema. Copy and modify. */
  criteria: Record<string, unknown>;
  /** Minimal valid completion evidence. `null` on notarize-only Types: no completion phase, so there is no `/completions` call to make. */
  evidence: Record<string, unknown> | null;
  /**
   * One entry per registered fieldMapping, keyed by its `toleranceField` (or
   * its `ruleId`). Keys ending in `Pct`/`_pct` are percentages. `null` when
   * the type registers none.
   */
  tolerance?: Record<string, number> | null;
  /**
   * Present on permit types only, whose create requires it: the top-level
   * `requestedBy` of `POST /v1/records`, beside `criteria`. The subject is a
   * placeholder: replace it with the party you authenticated.
   */
  requestedBy?: PermitRequester;
  /**
   * Present on types with a completion phase: the top-level `POST /v1/records`
   * fields (such as `deadline`) that belong beside `criteria`, not inside it,
   * each mapped to a description of where it goes and what it does. Names
   * only, no sample values.
   */
  recordFields?: Record<string, string>;
  /** Present only when the type declares a `defaultGateMode`. Include it in the `POST /v1/records` payload. */
  gateMode?: GateMode;
  /**
   * Schema rules the generated `criteria` and `evidence` could not satisfy
   * (a `pattern` or `format` the generator has no placeholder for), each as
   * a JSON pointer plus the rule. Empty or absent when the examples validate
   * as generated; otherwise edit those fields before sending.
   */
  unsatisfied?: string[];
}

export interface SchemaValidationResult {
  valid: boolean;
  /** Publisher label of the registration the evidence was validated against. */
  publisher?: string;
  errors?: Array<{
    keyword: string;
    message: string;
    instancePath?: string;
    schemaPath?: string;
  }> | null;
  nextSteps?: NextStep[];
}


/**
 * Lifecycle status of a registered schema version. Known values: ACTIVE,
 * DISABLED. Accepts any string for forward compatibility.
 *
 * `DEPRECATED` and `DELETED` were named here and appear nowhere in the API,
 * while `DISABLED`, the value the listing and detail routes actually serve, was
 * missing. Disabling a Type is `schemas.disable()`, not a status write.
 */
export type SchemaVersionStatus = 'ACTIVE' | 'DISABLED' | (string & {});

/**
 * Schema compatibility mode. Known values: none, backward, forward, full.
 * Accepts any string for forward compatibility.
 *
 * Lowercase, which is what every request site declares: `POST /v1/schemas`,
 * `POST /v1/schemas/preview`, the import manifest's `compatibility`, and the
 * version PATCH all carry `enum: [none, backward, forward, full]`. This type
 * named the uppercase forms, so all four documented values were a 400. Response
 * sites declare a bare string, so nothing constrains them either way.
 */
export type SchemaCompatibilityMode = 'none' | 'backward' | 'forward' | 'full' | (string & {});

/**
 * Documentation for one helper function callable inside a gate-rule expression.
 *
 * `semantics` states the edge behavior (invalid-input result, rounding
 * direction, coercion) and is worth reading before relying on a helper in a
 * rule: `daysBetween`, for example, counts whole elapsed 24h periods between
 * UTC instants (floored, order-independent) rather than calendar days, and
 * fails the rule, naming the argument, when one is missing or names no date.
 */
export interface ExpressionHelperDoc {
  /** The call shape, e.g. `daysBetween(a, b)`. */
  signature: string;
  /** Edge behavior: what the helper does with invalid input, how it rounds. */
  semantics: string;
}

/** Meta-schema describing constraints and limits for custom schema authoring. */
export interface MetaSchema {
  constraints: {
    maxDepth: number;
    maxNodes: number;
    maxSizeBytes: number;
    maxCombinerEntries: number;
    rootTypeMustBe: string;
    rootMustHaveRequired: boolean;
    blockedKeywords: string[];
    /** JSON Schema applicators the validator supports. */
    supportedApplicators?: string[];
    /** True when `$id` is refused inside a registered schema. */
    noIdAllowed?: boolean;
    [key: string]: unknown;
  };
  allowedFormats: string[];
  allowedRefs: string[];
  limits: {
    contractTypeMaxLength: number;
    maxFieldMappings: number;
    ruleIdPattern: string;
    ruleIdMaxLength: number;
    reservedPrefixes: string[];
  };
  fieldMappingValueTypes: string[];
  /** Per valueType: the evidence shape it expects and how it compares. */
  fieldMappingValueTypeSpec?: Record<string, { evidenceShape: string; comparator: string }>;
  /** Variable roots available inside an expression field mapping, with what each holds. */
  expressionBindings?: Record<string, string>;
  /** An expression must evaluate to true or false; any other result is refused. */
  expressionMustReturnBoolean?: boolean;
  /** Verbs a `<valueType>:<verb>` ruleId may use, keyed by valueType. */
  verbVocabulary?: Record<string, Record<string, string>>;
  /** Default verb per valueType for a free-form ruleId. */
  verbVocabularyDefaults?: Record<string, string>;
  builtinRuleIds: string[];
  /**
   * Helper functions callable inside an expression, keyed by name.
   *
   * Each entry carries the helper's signature and semantics, so the edge
   * behavior travels with the helper.
   */
  expressionHelpers?: Record<string, ExpressionHelperDoc>;
  expressionLimits?: {
    maxLength: number;
    maxAstNodes: number;
    maxAstDepth: number;
    maxOperations: number;
    allowedContexts: string[];
  };
  sharedSchemas: Record<string, unknown>;
  examples: {
    minimalRecord: Record<string, unknown>;
    minimalCompletion: Record<string, unknown>;
    conditionalCompletion?: Record<string, unknown>;
  };
}

/** Known values for SchemaFieldMapping.valueType. Accepts 'expression' for expression-based rules. */
export type SchemaFieldMappingValueType = 'number' | 'denomination' | 'string' | 'boolean' | 'datetime' | 'expression';

/** Field mapping between Record criteria and completion evidence for verification rules. */
export interface SchemaFieldMapping {
  ruleId: string;
  criteriaPath: string;
  evidencePath: string;
  toleranceField?: string;
  valueType: SchemaFieldMappingValueType;
  /** Safe expression string. Required when valueType is 'expression'. */
  expression?: string;
  /**
   * Cap on the per-record tolerance a caller may pass for this rule.
   * `0` forbids any tolerance (the rule is an undodgeable threshold
   * gate); a positive value pins the widest band a record may declare.
   * Omitted = uncapped. The cap applies in whatever unit the tolerance key
   * uses (percent for `*Pct`/`*_pct` keys, absolute otherwise). Enforced
   * with 400 at every tolerance write (create, bulk, update). Must be >= 0.
   */
  maxTolerance?: number;
}

/** Template for creating a new Record type schema. */
export interface SchemaTemplate {
  sourceType: RecordType | null;
  template: {
    type: string;
    displayName: string;
    description: string;
    recordSchema: Record<string, unknown>;
    completionSchema: Record<string, unknown>;
    /** Who renders the verdict on Records of the Type. Present when the source Type declares one. */
    defaultGateMode?: GateMode;
    fieldMappings: SchemaFieldMapping[];
    /** The approval terms of a permit Type. Present when the source Type's lifecycle is `permit`. */
    approval?: SchemaApproval;
  };
}

/** Input for previewing a schema before registration. */
export interface SchemaPreviewInput {
  type: string;
  displayName?: string;
  description?: string;
  category?: string;
  /** Default gate mode for records of this type; see {@link RegisterSchemaParams.defaultGateMode}. */
  defaultGateMode?: GateMode;
  recordSchema: Record<string, unknown>;
  completionSchema?: Record<string, unknown>;
  fieldMappings?: SchemaFieldMapping[];
  compatibilityMode?: SchemaCompatibilityMode;
  /**
   * Sharing default for records of this type. Omit to inherit the global
   * `AGLEDGER_DEFAULT_SHARE`; a per-record `share` overrides it. Not part of
   * the manifest digest.
   */
  defaultShare?: boolean;
  /**
   * Opt into bilateral co-signed Settlement Signals for records of this type:
   * before firing a terminal signal, the firing Server obtains the
   * counterparty's counter-signature. Omit for single-signature signals.
   */
  coSignRequired?: boolean;
  /**
   * Whether opening a dispute flips `record.status` to DISPUTED while it is in
   * flight (default true). When false, the dispute is observable only through
   * `disputeStatus`, `disputeId` and `disputeCount` on the record.
   */
  flipRecordStatusOnDispute?: boolean;
  /** Whether disputes on federated records of this type propagate to peers (default true). */
  federateDisputes?: boolean;
  /**
   * Publisher label. Omit (or pass `local`) for an Server-authored schema. A
   * non-`local` label is one two federated Servers agree on out of band, so
   * cross-peer `schemaRef` matching resolves on both sides. The label is part
   * of the manifest digest.
   */
  publisher?: string;
}

/** Result of a schema preview or validation. */
/** One side (record or completion schema) of a preview's compatibility check. */
export interface SchemaCompatibilitySide {
  compatible: boolean;
  /** Each change, with the direction it breaks in `breaksBackward` and `breaksForward`. */
  changes: SchemaDiffChange[];
}

/** `compiled` on a schema preview: what registration would compile, and its compatibility check. */
export interface SchemaPreviewCompiled {
  recordProperties?: string[];
  recordRequired?: string[];
  completionProperties?: string[];
  completionRequired?: string[];
  ruleIds?: string[];
  fieldMappingCount?: number;
  /**
   * The check against the version this one would follow, under that version's
   * `compatibilityMode`. Null when there is no earlier version, and when the
   * body repeats the latest one (`unchanged`).
   */
  compatibilityCheck?: { record: SchemaCompatibilitySide; completion: SchemaCompatibilitySide } | null;
  /** The version registration would assign. */
  estimatedVersion?: number;
  [key: string]: unknown;
}

export interface SchemaPreviewResult {
  valid: boolean;
  compiled?: SchemaPreviewCompiled;
  errors?: SchemaPreviewError[];
  warnings?: SchemaKeywordWarning[];
  /**
   * Present (true) when the body repeats the latest version: `POST /v1/schemas`
   * then answers 200 with that version and registers nothing, and
   * `compiled.compatibilityCheck` is null.
   */
  unchanged?: boolean;
  /**
   * Present when the schema is incompatible with a registered version under the
   * type's compatibility mode: the version it conflicts with and that mode.
   */
  incompatibleWith?: {
    compatibilityMode?: SchemaCompatibilityMode;
    status?: 'ACTIVE' | 'DISABLED';
    version?: number;
    versionsInScope?: number;
  };
  nextSteps?: NextStep[];
}

/**
 * An advisory warning on a schema registration or preview. The registration
 * stands either way. Absent when there are none.
 *
 * Most name a keyword in a submitted schema that the validator does not
 * enforce and therefore ignores. Usually a misspelling (`maxLenght` for
 * `maxLength`), and worth acting on: the constraint the author intended is not
 * applied, so every value passes. Prefix a deliberate annotation with `x-` to
 * keep it out of this list.
 *
 * A warning with `keyword: 'format'` names a rule that reads a date from a
 * path the schema does not declare with `format: 'date-time'` or
 * `format: 'date'` (or admits without declaring): a fieldMapping with
 * `valueType: 'datetime'`, or an expression passing a `criteria.` or
 * `evidence.` path to `daysBetween`. Its `path` is the fieldMapping member
 * (`fieldMappings.criteriaPath`, `fieldMappings.evidencePath` or
 * `fieldMappings.expression`). Without the format, nothing refuses a value
 * that is not RFC 3339 before the gate reads it. `criteria.deadline` and
 * `evidence.submitted_at`, which the gate writes itself, raise none.
 */
export interface SchemaKeywordWarning {
  /**
   * Location of the keyword within the submitted schema, or the fieldMapping
   * member for a `format` warning.
   */
  path?: string;
  /** The unrecognized keyword, or `format` for an undeclared date format. */
  keyword?: string;
  message?: string;
}

/** Individual error from schema preview/validation. */
export interface SchemaPreviewError {
  code: string;
  message: string;
  path?: string;
  /** How to correct this error, where it has a specific remedy. Every `COMPATIBILITY` error carries one. */
  recoveryHint?: string;
}

/** Result of diffing two schema versions. */
export interface SchemaDiffResult {
  type: RecordType;
  /** `approval` is present on a version of a permit Type: its approval terms at that version. */
  from: { version: number; createdAt: string; status: string; approval?: SchemaApproval };
  to: { version: number; createdAt: string; status: string; approval?: SchemaApproval };
  record: { changes: SchemaDiffChange[] };
  completion: { changes: SchemaDiffChange[] };
  overallCompatibility: { backward: boolean; forward: boolean };
}

/** Result of deleting a Type schema registration. */
export interface SchemaDeleteResult {
  type: RecordType;
  /**
   * Publisher label this delete targeted, always the one the call resolved to.
   * Rows under any OTHER publisher of the same type are untouched and still in
   * the catalog: this field, not the absence of the type, is what says which
   * registration went away.
   */
  publisher: string;
  versionsDeleted: number;
  /** Suggested next API calls (e.g. list remaining types). */
  nextSteps?: NextStep[];
}

/** Individual change in a schema diff. */
export interface SchemaDiffChange {
  path: string;
  type: string;
  breaking: boolean;
  /** True when a Record written under the older version fails the newer one. */
  breaksBackward?: boolean;
  /** True when a Record written under the newer version fails the older one. */
  breaksForward?: boolean;
  detail: string;
}

/**
 * Response of `schemas.getManifest()`: this Server's registration of a type,
 * shaped exactly as `schemas.import_()` accepts it.
 *
 * The bytes are JCS-canonicalized before hashing, so `manifestDigest` matches
 * what a peer computes on import. Mirror a schema by passing the whole response
 * to the peer's `import_()`, which sends the digest for the Server to check.
 */
export interface SchemaManifestExport {
  manifest: SchemaManifest;
  /** `sha256:<hex>` digest of the JCS-canonicalized manifest. */
  manifestDigest: string;
  nextSteps?: NextStep[];
}

/**
 * A third-party schema manifest for `POST /v1/schemas/import`. The manifest is
 * JCS-canonicalized and SHA-256 hashed server-side; the digest persists on the
 * subject row so federation peers can verify schema equality by digest, not
 * name. The API rejects unknown manifest keys (`additionalProperties: false`).
 */
export interface SchemaManifest {
  /** Envelope version (currently `"1.0"`). */
  manifestVersion: string;
  /** Publisher coordination label (1-64 lowercase alphanumerics + hyphens). `local` and `local-*` / `*-local` are reserved. */
  publisher: string;
  /** Type identifier. */
  type: string;
  /** SemVer-ish version string; the major component is stored as the subject version. */
  version: string;
  recordSchema: Record<string, unknown>;
  completionSchema?: Record<string, unknown>;
  publishedAt?: string;
  displayName?: string;
  description?: string;
  category?: string;
  compatibility?: SchemaCompatibilityMode;
  deprecation?: { since?: string; replacedBy?: string } | null;
  /** Advisory documentation only; the Server never reads this field. */
  previousVersion?: string | null;
  fieldMappings?: Record<string, unknown>[];
  tolerances?: Record<string, unknown>;
}

/** Parameters for listing the Type schema catalog (`GET /v1/schemas`). */
export interface ListSchemasParams extends ListParams {
  /** Include this org's custom types (requires auth). */
  orgId?: string;
  /** Include DISABLED types. Default false, meaning ACTIVE only. */
  includeDisabled?: boolean;
}

/**
 * Row-only metadata options accepted alongside the manifest on
 * `POST /v1/schemas/import`. None of these are canonicalized into the
 * manifest digest.
 */
export interface SchemaImportParams {
  /** Override target org (platform keys only). */
  orgId?: string;
  /**
   * `sha256:<hex>` digest the manifest must hash to (JCS-canonicalized), as
   * `schemas.getManifest()` returns it. A mismatch is refused with 400 and
   * nothing is written. Omit to import without the check.
   */
  manifestDigest?: string;
  /** Whether this Server exposes the schema to federated peer hubs. Default true. */
  federatable?: boolean;
  /** V1 sharing default for records of this type. Omit to inherit the global default. */
  defaultShare?: boolean;
  /** Default gate mode for records of this type when the create payload omits `gateMode`. */
  defaultGateMode?: GateMode;
  coSignRequired?: boolean;
  flipRecordStatusOnDispute?: boolean;
  federateDisputes?: boolean;
}

/** Parameters for registering a new custom Type schema. */
export interface RegisterSchemaParams {
  type: string;
  displayName?: string;
  description?: string;
  category?: string;
  /**
   * Declares a permit Type: a Record of it is one proposed action that waits
   * for an approver, and is then redeemed before the action runs.
   */
  approval?: SchemaApproval;
  /**
   * Default gate mode applied to records of this type when the create payload
   * omits `gateMode`. Omit for the Server default (`auto`). Set `principal` so
   * records created from the quickStart cannot silently auto-settle. An explicit
   * per-record `gateMode` always wins.
   */
  defaultGateMode?: GateMode;
  recordSchema: Record<string, unknown>;
  completionSchema?: Record<string, unknown>;
  fieldMappings?: SchemaFieldMapping[];
  compatibilityMode?: SchemaCompatibilityMode;
  /**
   * Sharing default for records of this type. Omit to inherit the global
   * `AGLEDGER_DEFAULT_SHARE`; a per-record `share` overrides it. Not part of
   * the manifest digest.
   */
  defaultShare?: boolean;
  /**
   * Opt into bilateral co-signed Settlement Signals for records of this type:
   * before firing a terminal signal, the firing Server obtains the
   * counterparty's counter-signature. Omit for single-signature signals.
   */
  coSignRequired?: boolean;
  /**
   * Whether opening a dispute flips `record.status` to DISPUTED while it is in
   * flight (default true). When false, the dispute is observable only through
   * `disputeStatus`, `disputeId` and `disputeCount` on the record.
   */
  flipRecordStatusOnDispute?: boolean;
  /** Whether disputes on federated records of this type propagate to peers (default true). */
  federateDisputes?: boolean;
  /**
   * Publisher label. Omit (or pass `local`) for an Server-authored schema. A
   * non-`local` label is one two federated Servers agree on out of band, so
   * cross-peer `schemaRef` matching resolves on both sides. The label is part
   * of the manifest digest.
   */
  publisher?: string;
}

/** Verification-rule configuration echoed on schema reads and writes. */
export interface SchemaRulesConfig {
  type?: string;
  syncRuleIds: string[];
  asyncRuleIds: string[];
  fieldMappings?: SchemaFieldMapping[];
}

/**
 * Result of `schemas.getRules()`. The registered rules config plus the label
 * of the registration it came from.
 */
export interface SchemaRulesResult extends SchemaRulesConfig {
  /**
   * Publisher label of the registration these rules came from, echoing the
   * resolved value. On a type two publishers offer, the rules differ per
   * publisher, so this is what says which set you are reading.
   */
  publisher?: string;
}

/** Result of `schemas.disable()` and `schemas.enable()`. */
export interface SchemaLifecycleResult {
  type: RecordType;
  /**
   * Publisher label this call targeted, always the one it resolved to. Rows
   * under any other publisher of the same type are untouched.
   */
  publisher?: string;
  /** Post-state of the type after this call. */
  status: 'ACTIVE' | 'DISABLED' | (string & {});
  /** Versions moved to DISABLED. Present on `disable()`. */
  versionsDisabled?: number;
  /** Versions moved to ACTIVE. Present on `enable()`. */
  versionsEnabled?: number;
  /** Suggested next API calls. */
  nextSteps?: NextStep[];
}

/**
 * A schema-version subject row, returned by `schemas.register()`,
 * `schemas.import_()`, `schemas.updateVersion()`, `schemas.getVersions()`
 * and `schemas.getVersion()`.
 *
 * `getVersion()` projects the row differently: it includes `recordSchema` and
 * `completionSchema` (and may include `latestVersion`) but omits `id`,
 * `orgId`, `compatibilityMode`, `createdAt` and `updatedAt`, so those
 * fields are optional here. Absent fields are omitted from the wire entirely,
 * not sent as null.
 */
export interface SchemaVersionDetail {
  id?: string;
  type: RecordType;
  version: number;
  orgId?: string | null;
  displayName: string | null;
  description: string | null;
  category: string | null;
  compatibilityMode?: SchemaCompatibilityMode;
  status: SchemaVersionStatus;
  /**
   * True when this one version was retired with `schemas.disableVersion()`. It
   * stays retired through a type-level disable and enable; only
   * `schemas.enableVersion()` ends it.
   */
  versionDisabled?: boolean;
  /** Publisher label that owns this row (`local` for locally registered types). */
  publisher?: string;
  /** SHA-256 digest of the JCS-canonicalized manifest; peers verify schema equality by digest. */
  manifestDigest?: string;
  /** `local` for `POST /v1/schemas`; `imported` for `POST /v1/schemas/import`. */
  trustClass?: 'local' | 'imported';
  /**
   * On `schemas.versions()` rows: true on the version a create that omits
   * `contractVersion` binds under this row's `publisher` (the highest the org
   * registered, whatever its status, or the highest platform-scoped one when
   * the org has none).
   */
  current?: boolean;
  federatable?: boolean;
  defaultShare?: boolean | null;
  defaultGateMode?: GateMode | null;
  coSignRequired?: boolean | null;
  flipRecordStatusOnDispute?: boolean;
  federateDisputes?: boolean;
  rulesConfig?: SchemaRulesConfig;
  quickStart?: SchemaQuickStart | null;
  /** What Records of this Type do. */
  lifecycle?: SchemaLifecycle;
  /** The approval terms of a permit Type; null or absent on any other. */
  approval?: SchemaApproval | null;
  /** Present on `getVersion()` reads only. */
  recordSchema?: Record<string, unknown>;
  /** Present on `getVersion()` reads only. */
  completionSchema?: Record<string, unknown>;
  /** May appear on `getVersion()` reads. */
  latestVersion?: number;
  createdAt?: string;
  updatedAt?: string;
  /**
   * Keywords in the submitted schemas the validator ignores. Present on
   * register and version-update responses; absent when there are none.
   */
  warnings?: SchemaKeywordWarning[];
  /** Suggested next API calls (present on write responses). */
  nextSteps?: NextStep[];
}

/**
 * Parameters for updating a schema version.
 *
 * `compatibilityMode` is the only field the route accepts and it is required:
 * the body declares `additionalProperties: false`, so this
 * interface offers no `status`.
 */
export interface UpdateSchemaVersionParams {
  compatibilityMode: SchemaCompatibilityMode;
}

/**
 * Performer's response to a Record proposal. `BYPASSED` means register or
 * activate ran without the performer accepting; the proposal handshake is
 * optional, so that is a normal outcome.
 */
export type AcceptanceStatus = 'PROPOSED' | 'ACCEPTED' | 'REJECTED' | 'BYPASSED' | (string & {});

/**
 * Co-signature state of a Record or a Settlement Signal. `partial` is a
 * multi-peer co-sign where some counter-signatures came back and some did not.
 */
export type CoSignStatus = 'not_required' | 'pending' | 'succeeded' | 'partial' | 'failed';

/**
 * The Record statuses a status FILTER accepts, closed on purpose.
 *
 * {@link RecordStatus} stays open because the Server may ADD a status and a
 * response carrying one should still type. A filter is the other direction:
 * the querystring is a strict enum server-side, so a value outside this set is
 * a 400 rather than an empty page. A status the Server does not report is
 * not in this set.
 */
export type RecordStatusFilter =
  | 'CREATED'
  | 'PROPOSED'
  | 'ACTIVE'
  | 'PROCESSING'
  | 'REVISION_REQUESTED'
  | 'DISPUTED'
  | 'FULFILLED'
  | 'FAILED'
  | 'REMEDIATED'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'REJECTED'
  | 'RECORDED'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REDEEMED'
  | 'DENIED'
  | 'REVOKED';

/** Customer-facing Record statuses. The API maps internal states to these display statuses. Accepts any string for forward compatibility. */
export type RecordStatus = RecordStatusFilter | (string & {});

/**
 * Record transition action accepted by `POST /v1/records/{id}/transition`.
 *
 * Known values: register, propose, activate, cancel. Read `nextActions` on the
 * Record response for the exact set valid right now: display state `CREATED`
 * covers two internal states (DRAFT, REGISTERED) which accept different actions.
 */
export type RecordTransitionAction =
  | 'register'
  | 'propose'
  | 'activate'
  | 'cancel'
  | (string & {});

/**
 * What a Record's `nextActions` can name: the `/transition` actions, and on a
 * permit its own calls ({@link PermitAction}), each of which is its own route.
 */
export type RecordNextAction =
  | 'register'
  | 'propose'
  | 'activate'
  | 'cancel'
  | 'approve'
  | 'deny'
  | 'revoke'
  | 'redeem'
  | (string & {});

/**
 * A permit's own calls, as a permit's `nextActions` names them. Each is its
 * own route (`records.approve`, `deny`, `revoke`, `redeem`), not a
 * `/transition` action.
 */
export type PermitAction = 'approve' | 'deny' | 'revoke' | 'redeem';

/**
 * The party a permit is asked for, as the creating key authenticated it. An
 * approver whose identity matches it cannot approve.
 */
export interface PermitRequester {
  /**
   * The requesting party, exactly as the token of the identity provider that
   * authenticated it carries `sub`: the approver check compares it character
   * for character. A comma-separated list with an empty member, or one name
   * repeated (a header sent twice), is refused with 422
   * `reason: permit_requester_named_twice`.
   */
  subject: string;
  /**
   * URI of the identity provider `subject` is a name in, exactly as its token
   * carries `iss`. Without it, an
   * approver carrying this `subject` at any issuer is taken to be this party.
   */
  issuer?: string;
  /** The AGLedger agent this party is, when it is one. An agent in the Record's org. */
  agentId?: string;
}

/** What a Type's `approval` block declares, which makes it a permit Type. */
export interface SchemaApproval {
  /** How long a permit waits for a decision, in seconds. */
  pendingTtlSeconds: number;
  /** How long an approval lasts, in seconds. */
  approvedTtlSeconds: number;
  /** How many uses one approval covers. */
  maxRedemptions?: number;
}

/** What Records of a Type do: notarize-only, completion plus verdict, or approval before an action. */
export type SchemaLifecycle = 'notarize' | 'gated' | 'permit' | (string & {});

export type OperatingMode = 'cleartext' | 'encrypted';
/**
 * Gate mode. Known values: `auto` (the gate evaluates the principal's
 * pre-configured predicates and auto-settles) or `principal` (the Server runs an
 * advisory pass when rules exist, then the principal renders accept/reject).
 * Either way the verdict is the principal's; AGLedger holds the signed decision
 * and never renders it. Accepts any string for forward compatibility.
 */
export type GateMode = 'auto' | 'principal' | (string & {});

/**
 * EU AI Act risk tier (Article 5 prohibited → Annex III high → Article 50
 * limited → minimal). An AI impact assessment always asserts one of these.
 */
export type EuAiActRiskTier = 'unacceptable' | 'high' | 'limited' | 'minimal';

/**
 * A Record's risk classification: the canonical {@link EuAiActRiskTier} set
 * plus the ledger's sentinel value `unclassified` (nothing asserted yet, the
 * create-time default).
 */
export type RiskClassification = EuAiActRiskTier | 'unclassified';

/**
 * EU AI Act Annex III high-risk domains. Shared by a Record's `euAiActDomain`
 * and an AI impact assessment's `domain`, so the declared and formally-assessed
 * surfaces speak one taxonomy.
 */
export type EuAiActDomain =
  | 'biometrics'
  | 'critical_infrastructure'
  | 'education'
  | 'employment'
  | 'essential_services'
  | 'law_enforcement'
  | 'migration'
  | 'justice';

/** Constraint inheritance mode from parent Record. */
export type ConstraintInheritanceMode = 'none' | 'advisory' | 'enforced';

/** Dispute evidence types. */
export type EvidenceType = 'screenshot' | 'external_lookup' | 'document' | 'communication' | 'other' | (string & {});


/**
 * Inline tamper-evident completion for the head of a Record's audit chain.
 *
 * Lets a notarize-only caller verify the Record was chained without a
 * follow-up call to `/v1/records/{id}/audit-export`.
 */
export interface SignedStatement {
  /** Per-Record monotonic chain position of the head Signed Statement (1-indexed). */
  chainPosition: number;
  /** Hex sha256 over the canonical COSE_Sign1 envelope bytes. */
  leafHash: string;
  /** leafHash of the prior entry (null only on chainPosition === 1). */
  previousHash: string | null;
  /** ID of the vault signing key: resolves to a public key at GET /v1/verification-keys. */
  signingKeyId: string | null;
  /**
   * Signed instant of the head Signed Statement: the CWT `iat` claim (second
   * precision) sealed in the COSE_Sign1 protected header. THE
   * authoritative timestamp for time-anchored contracts (wait windows, notice
   * clocks); the Record's `createdAt` is a millisecond-precision DB clock that
   * only approximates it. Null if the envelope fails to decode.
   */
  signedAt?: string | null;
  /** Most recent signed checkpoint covering this chain position, or null until the next scheduled checkpoint. */
  signedCheckpointRef: string | null;
  /** Relative URL to the COSE_Sign1 attestation stream for this Record. */
  url: string;
  /** What attests the head entry: its own signature, a signed batch head, or nothing yet. */
  attestation: SignedStatementAttestation;
}

/** The members of {@link SignedStatementAttestation.state}. */
export type SignedStatementAttestationState = 'signed' | 'pending_batch' | 'unsigned';

/**
 * What attests a Record's head entry.
 *
 * `signed`: its own COSE signature or, when `batchId` is set, a signed batch
 * head (the batched signing cadence; the Record's audit export carries the head
 * and the entry's inclusion proof). `pending_batch`: written under the batched
 * cadence and not yet covered by a head, which the Server signs within its
 * configured wait; read the Record again to see it signed. `unsigned`: written
 * by a Server holding no vault key.
 */
export interface SignedStatementAttestation {
  state: SignedStatementAttestationState;
  /** The batch whose signed head covers the entry; null when the entry signs itself or no head covers it yet. */
  batchId: string | null;
}

/**
 * SCITT-style inclusion-proof completion. Present only on org-admin
 * cross-party reads: proves the read was logged.
 */
export interface RecordReadCompletion {
  /** Per-org monotonic leaf index in the org_admin_reads chain. */
  leafIndex: number;
  /** Hex sha256 of the canonical chain entry. */
  leafHash: string;
  /** Most recent signed checkpoint that includes this leaf, or null until a scheduled checkpoint covers it. */
  signedCheckpointRef: string | null;
}

/**
 * A Record: a registered commitment between a principal and a performer.
 * Records what was asked, by whom, and when. The contract is the product.
 *
 * Named `RecordRow` (matching the API's openapi schema name) to avoid
 * colliding with TypeScript's built-in `Record<K, V>` utility type.
 *
 * @example
 * ```ts
 * // Admin naming a principal
 * const record = await client.records.create({
 *   principalAgentId: 'agt_abc',
 *   type: 'ACH-PROC-v1',
 *   contractVersion: '1',
 *   platform: 'internal',
 *   criteria: { item_spec: 'widgets', quantity: { target: 100 } },
 * });
 * ```
 */
export interface RecordRow {
  /** Unique Record ID (UUID). */
  id: string;
  /** Org that owns this Record. */
  orgId: string;
  /** Agent assigned as performer, or null if unassigned. */
  performerAgentId: string | null;
  /**
   * The performer's latest answer to a notarized Record (`records.performerResponse()`),
   * or null while it has given none.
   */
  performerResponse?: RecordPerformerResponse | null;
  /**
   * Set when the performer handed the Record back (`records.decline()`): the
   * status it was declined from, the reason and the instant. Null otherwise.
   */
  performerDecline?: RecordPerformerDecline | null;
  /** Agent ID of the principal. */
  principalAgentId: string;
  /**
   * API key that created this Record (admin, agent, or platform). Null on a
   * federation-received Record (`federationStatus: 'inbound'`), which no key on
   * this Server created. The Record's signed chain (`records.getAuditExport()`)
   * names every party that wrote to it.
   */
  createdByKeyId: string | null;
  /** Record Type, e.g. 'ACH-PROC-v1'. */
  type: RecordType;
  /** Version of the Type schema. */
  contractVersion: string;
  /** Platform where this Record operates. */
  platform: string;
  /** External reference ID on the platform. */
  platformRef?: string | null;
  /** Current lifecycle status. Use `getValidTransitions()` to see allowed next states. */
  status: RecordStatus;
  /** Acceptance criteria: what the performer must deliver. Typed per Type. */
  criteria: Record<string, unknown>;
  /** Tolerance bands for numeric criteria (e.g., quantityPct: 5 allows 5% variance). */
  tolerance?: Record<string, unknown>;
  /** ISO 8601 deadline for completion. */
  deadline?: string | null;
  /** Operating mode: cleartext (default) or encrypted. */
  operatingMode?: OperatingMode;
  /**
   * Gate mode: auto (auto-settles against the principal's pre-configured
   * predicates), or principal (Server advisory pass, then the principal renders
   * accept/reject). Null on a notarize-only Record and on a permit, which have
   * no gate, and on a Record projected from a federation peer
   * (`federationOrigin` set), whose gate ran on the peer: read
   * `settlementSignal.reasonCode` there.
   */
  gateMode?: GateMode | null;
  /** EU AI Act risk classification. */
  riskClassification?: RiskClassification;
  /** EU AI Act high-risk domain (only when riskClassification=high). */
  euAiActDomain?: EuAiActDomain | null;
  /** Human oversight configuration for EU AI Act compliance. */
  humanOversight?: Record<string, unknown> | null;
  /** Performer's response to a proposed Record. */
  acceptanceStatus?: AcceptanceStatus | null;
  /** ISO 8601 timestamp when the performer responded to a proposal. */
  acceptanceRespondedAt?: string | null;
  /** Project grouping reference for related Records. */
  projectRef?: string | null;
  /**
   * Parent Record ID in a delegation chain. On a Record projected from a
   * federation peer it is the parent's id as the peer projected it.
   */
  parentRecordId?: string | null;
  /** Root Record ID at the top of the delegation chain, read from the projection as `parentRecordId` is. */
  rootRecordId?: string | null;
  /** Depth in the delegation chain (0 = root). */
  chainDepth?: number;
  /**
   * IDs of child Records in the delegation chain, OLDEST first by creation time
   * (present on single-Record fetch only). Do not read `[0]` as the latest child:
   * for the newest child of a type, use
   * `records.search({ parentRecordId, type })`, which returns newest first.
   * Children projected from a federation peer appear here and in that search
   * (for an agent key, those the agent is a party to);
   * `records.getSubRecords()` walks the local parent link alone.
   */
  childRecordIds?: string[];
  /**
   * The earlier Record this one replaces, asserted by the writer at create and
   * immutable thereafter. Orthogonal to delegation: `parentRecordId` says what
   * this Record is part of, `supersedesRecordId` says which earlier Record it
   * makes stale. It sits inside the create-time signature, so an offline
   * verifier reconstructs the same lineage the API reports. Null on a Record
   * that replaces none.
   */
  supersedesRecordId: string | null;
  /**
   * How many later Records name this one as their `supersedesRecordId`. 0 means
   * this Record is current. Greater than 1 is a FORK: two writers superseded the
   * same Record independently, so there are that many current heads and no single
   * answer; list them with `records.search({ supersedesRecordId: id })`.
   */
  supersededByCount: number;
  /** Delegation-shell indicator: true when parent's principal org equals this child's performer org. NULL on root and on children without a performer. Informational only. */
  parentPrincipalOrgMatchesPerformer?: boolean | null;
  /** Reason provided for the last state transition. */
  lastTransitionReason?: string | null;
  /** Actor who triggered the last state transition. */
  lastTransitionBy?: string | null;
  /** Reason from the most recent verdict or revision request. Persists across subsequent state changes. */
  lastVerdictReason?: string | null;
  /** ISO 8601 timestamp of the most recent verdict or revision request. */
  lastVerdictAt?: string | null;
  /** Number of completion submissions so far. */
  submissionCount: number;
  /** Maximum allowed submissions, or null for unlimited. */
  maxSubmissions: number | null;
  /** Number of revisions consumed by RESUBMIT_COMPLETION calls. */
  revisionCount?: number;
  /** Maximum revisions allowed before OVERFLOW_REJECT (default 3). Null on a notarize-only Record, which takes no completion to revise. */
  maxRevisions?: number | null;
  /** Number of disputes opened against this Record. */
  disputeCount?: number;
  /** Maximum disputes allowed (default 1). Null on a notarize-only Record. */
  maxDisputes?: number | null;
  /** True iff a deadline is set AND has passed. */
  pastDeadline?: boolean;
  /** Optimistic concurrency version. */
  version: number;
  /** ISO 8601 creation timestamp. */
  createdAt: string;
  /** ISO 8601 last update timestamp. */
  updatedAt: string;
  /** ISO 8601 timestamp when the Record was activated. */
  activatedAt?: string | null;
  /** ISO 8601 timestamp when the Record was fulfilled. */
  fulfilledAt?: string | null;
  /**
   * What the caller can do now. On most Records, the action names
   * `/transition` accepts; on a permit, its own calls ({@link PermitAction}).
   */
  nextActions?: RecordNextAction[];
  /** Valid target statuses from current state. */
  validTransitions?: string[];
  /**
   * Hint for completion evidence fields, or null if no completion expected.
   * Use `schemaUrl` for the full JSON Schema; it is publisher-scoped the same
   * way the Record-level `schemaUrl` is.
   */
  completionHint?: { requiredFields: string[]; optionalFields?: string[]; schemaUrl?: string } | null;
  /** What produced the work on this Record, as its creator stated it at create. Null when none was sent. */
  producedBy?: ProducedBy | null;
  /**
   * The W3C trace id (32 lowercase hex characters) of the version-00
   * `metadata.traceparent` this Record was created with. Fixed at create: a
   * later PATCH of `metadata` leaves it as it was. Null when the create sent no
   * valid traceparent, and on an imported Record or a peer's projection. Search
   * on it with `records.search({ traceId })`.
   */
  traceId?: string | null;
  /**
   * On a Record this Server received from a peer (`federationStatus: 'inbound'`):
   * which peer sent it and the id it sent. A projection is named by that pair,
   * not by the id alone. Null on a Record this Server created.
   * `records.search({ originRecordId })` lists every projection of one sent id.
   */
  federationOrigin?: FederationOrigin | null;
  /** The Record's outbound federation deliveries, one per peer and kind, with their attempts and last error. */
  federationLegs?: FederationLeg[];
  /** Advisory enforcement warnings from the most recent transition. */
  advisoryWarnings?: Array<{ rule: string; message: string; details?: Record<string, unknown> }>;
  /**
   * Publisher label of the registration this Record binds to. With `type` and
   * `contractVersion` it names exactly which schema the Record was validated
   * against, which `type` alone cannot once two publishers offer the same type.
   * Present whether or not `publisher` was pinned on create, so a
   * single-publisher org reads its one label (usually `local`).
   *
   * `null` means the Server never validated this Record against a local
   * registration, which leaves exactly one case: federation-received Records,
   * where the originator ran the gate against its own registration. Read
   * `null` as "ask the originator", not as "the schema is missing here".
   *
   * Records backfilled through the admin import route are NOT null. Import
   * binds the registration it validated against, so a backfilled Record reads
   * its publisher label and a `schemaUrl` scoped to it.
   */
  publisher?: string | null;
  /**
   * URL to the Type schema definition. Carries `?publisher=` whenever
   * `publisher` is known, so the link resolves even for a type two publishers
   * offer. Follow it verbatim; do not rebuild it from `type`.
   *
   * `null` on a federation-received Record whose schema this Server does not
   * hold, matching `publisher`. The Server returns null rather than a link
   * that lies: a receiver-scoped path would 404 where the type is absent, and
   * where the receiver happens to hold the same type name it would answer with
   * its own unrelated registration, whose requirements can differ. Read `null`
   * as "ask the originator".
   */
  schemaUrl?: string | null;
  /** Detailed per-rule gate-evaluation results with tolerance bands, or null if the gate has not run. */
  verdictChecks?: Record<string, unknown> | null;
  /** Phase 2 gate verdict: accept, reject, or null until the gate evaluation completes. */
  verdict?: Verdict | null;
  /** True when principal and performer are the same agent at creation. Auto-verdict is blocked on self-principal Records. */
  selfPrincipal?: boolean;
  /** Constraint inheritance mode from parent Record. */
  constraintInheritance?: ConstraintInheritanceMode;
  /** External task ID from the caller's system. */
  externalTaskId?: string | null;
  /** Record IDs this Record depends on. */
  dependsOn?: string[];
  /** Per-field enforcement overrides. */
  enforcementOverrides?: Record<string, unknown> | null;
  /** Arbitrary metadata attached to the Record. */
  metadata?: Record<string, unknown> | null;
  /** Free-form taxonomy of what kind of artifact this Record represents: denormalized from the Type at create. Immutable. */
  category?: string | null;
  /** Optional free-form outcome supplied at create. Stored on metadata.outcome and surfaced here regardless of Type. */
  outcome?: 'success' | 'failure' | 'denied' | 'partial' | (string & {}) | null;
  /** Optional grouping ID supplied at create. Multiple Records sharing a correlationId can be queried via /v1/records/search?correlationId=... */
  correlationId?: string | null;
  /**
   * Who asked for the work: a free-form identifier on most Records, and on a
   * permit the {@link PermitRequester} the creating key authenticated.
   */
  requestedBy?: string | PermitRequester | null;
  /**
   * On a permit, SHA-256 (lowercase hex) of the RFC 8785 canonical form of
   * `criteria`: the one action the approval covers. `actionDigest()` computes
   * the same value. Absent or null on any other Record.
   */
  actionDigest?: string | null;
  /** External entity references attached to this Record (present on single-Record fetch only). */
  references?: EntityReference[];
  /** Suggested next API calls based on current Record state. */
  nextSteps?: NextStep[];
  /** Inline tamper-evident head of this Record's audit chain (the Signed Statement at chainPosition). */
  signedStatement?: SignedStatement;
  /** SCITT-style inclusion-proof completion; present only on org-admin cross-party reads. */
  recordRead?: RecordReadCompletion;
  /** True when this Record has child (delegated) Records. */
  hasChildren?: boolean;
  /** ID of the most recent Completion submitted against this Record, or null. */
  latestCompletionId?: string | null;
  /** Which role the Record is currently awaiting, or null when not blocked on anyone. */
  awaitingActor?: 'principal' | 'performer' | 'system' | 'approver' | (string & {}) | null;
  /**
   * Terminal-state reason string, or null while non-terminal. A FULFILLED
   * Record projected from a federation peer reads the `reasonCode` of the
   * SETTLE signal the peer sent, null until that signal arrives. One the peer
   * fulfilled by overturning a rejection in a dispute gets a RELEASE instead
   * and stays null: read `settlementSignal.reasonCode` for it.
   */
  terminalReason?: string | null;
  /** ISO 8601 timestamp when the Record expired, or null. */
  expiredAt?: string | null;
  /** True iff the Record was imported from an external system. */
  imported?: boolean;
  /** Free-form identifier of the originating system, or null. */
  source?: string | null;
  /** True when an open dispute exists against this Record. */
  hasDispute?: boolean;
  /** ID of the open/most-recent dispute, or null. */
  disputeId?: string | null;
  /** Lifecycle status of the dispute, or null when none. */
  disputeStatus?: DisputeStatus | null;
  /** Whether a co-signature is required before settlement, or null when not configured. */
  coSignRequired?: boolean | null;
  /** Co-signature state, or null when co-sign is not configured. */
  coSignStatus?: CoSignStatus | null;
  /** The counterparty Server's counter-signature from the most recent successful co-sign (ML-DSA-87 by default and ES384 on a FIPS-mode Server, as base64url without padding with ES384 as the P1363 `r||s`; lowercase hex under the Ed25519 key a Server before 4.0.0 signed with), verifiable offline against the counterparty's federation key. Null when co-sign is not configured or not yet completed. */
  counterSignature?: string | null;
  /** Settlement Signal projected onto the Record (SETTLE/HOLD/RELEASE), or null until a terminal verdict produces one. */
  settlementSignal?: SettlementSignalSummary | null;
  /**
   * Federation delivery status for this Record's outbound state, `inbound` on a
   * Record received from a peer, or null when not federated.
   */
  federationStatus?: RecordFederationStatus | null;
  /** Peer Server IDs this Record has been shared to via federation. */
  sharedToPeers?: string[];
  /** Whether this Record participates in revenue share, or null when not configured. */
  share?: boolean | null;
  /**
   * Tamper-evidence result, present only when the Record was read with
   * `?integrity=true` ({@link GetRecordParams.integrity}). Re-verifies the full
   * audit chain AND cross-checks that the fields in this response match what the
   * chain asserts. `verified: false` means this body may not match the signed
   * evidence; treat the audit-export as authoritative.
   */
  integrity?: RecordIntegrity;
}

/**
 * {@link RecordRow.federationStatus}: the delivery state of a Record's outbound
 * federation (`pending`, `delivered`, `partial`, `failed`), or `inbound` on a
 * Record received from a peer. Open, so a status a newer Server adds is not a
 * compile break.
 */
export type RecordFederationStatus = 'pending' | 'delivered' | 'partial' | 'failed' | 'inbound' | (string & {});

/**
 * A {@link NextStep} as served under `view: 'compact'`: the call alone, without
 * the `description`, `afterThis` and `workflow*` fields the full view carries.
 */
export interface NextStepCompact {
  /** What to do next. */
  action: string;
  /** HTTP method. */
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Relative URL template (substitute {id} placeholders). */
  href: string;
}

/** Response form of a Record read. `full` (the Server's default) is the whole Record. */
export type RecordView = 'full' | 'compact';

/** The {@link RecordRow} fields whose value can be null. */
type NullableRecordRowKey = {
  [K in keyof RecordRow]-?: null extends RecordRow[K] ? K : never;
}[keyof RecordRow];

/**
 * A {@link RecordRow} as served under `view: 'compact'`
 * (`RecordRowCompact` in the OpenAPI document). Every top-level field whose
 * value is null is left out, so each field the full view types `| null` is
 * optional here and never null; an absent field was null, or is one the full
 * view also leaves out on that read. Each `nextSteps` entry carries only
 * `action`, `method` and `href`. Only the top level is touched: a null inside
 * `criteria` or `metadata` stays.
 *
 * Meant for an agent loop that re-reads Records it has already seen in full.
 * Read once without `view: 'compact'` to get the step descriptions.
 */
export type RecordRowCompact = Omit<RecordRow, NullableRecordRowKey | 'nextSteps'> & {
  [K in Exclude<NullableRecordRowKey, 'nextSteps'>]?: Exclude<RecordRow[K], null>;
} & {
  /** Suggested next calls, trimmed to the call. */
  nextSteps?: NextStepCompact[];
};

/**
 * A page of {@link RecordRowCompact} rows. The envelope's own `nextSteps` are
 * trimmed the same way as each row's.
 */
export type RecordCompactPage = Omit<Page<RecordRowCompact>, 'nextSteps'> & {
  nextSteps?: NextStepCompact[];
};

/** What a performer answers to a notarized Record. */
export type PerformerResponseKind = 'ACKNOWLEDGED' | 'CONTESTED';

/** The performer's latest answer to a notarized Record. */
export interface RecordPerformerResponse {
  response: PerformerResponseKind;
  statement: string | null;
  respondedAt: string;
}

/** A performer's hand-back of a Record, as the Record reads it. */
export interface RecordPerformerDecline {
  /** The status the Record held when the performer declined it. */
  declinedFrom: RecordStatus;
  reason: string | null;
  declinedAt: string;
}

/**
 * Whether a Record's signed `schemaRef` matches the registration it names:
 * `verified`, `not_signed` (the chain carries no `schemaRef`), `not_checked`,
 * or `schema_ref_drift` (the registration no longer matches what was signed).
 */
export type RecordSchemaBinding = 'not_checked' | 'not_signed' | 'schema_ref_drift' | 'verified';

/** Tamper-evidence result attached to a Record read with `?integrity=true`. */
export interface RecordIntegrity {
  /**
   * True iff the full audit chain re-verifies (hash re-derive, linkage,
   * signatures, checkpoint cross-check) AND the record fields served here match
   * what the chain asserts. False ⇒ read the audit-export as the source of truth.
   */
  verified: boolean;
  /**
   * Strength of the chain verification: whether every entry was signed or only
   * hash-linked. `unverifiable_here` means the Server's host could not compute
   * an entry's signature algorithm and nothing else is wrong; it is not a
   * tamper signal.
   */
  integrityLevel: 'hash_chain_only' | 'hash_chain_partial_signatures' | 'hash_chain_and_signatures' | 'unverifiable_here' | 'invalid';
  /**
   * Failure class when `verified` is false; null when verified. `record_projection_drift`
   * = the served row diverges from the verified chain (see {@link driftFields}).
   */
  reason: string | null;
  /** Number of audit-chain entries verified. */
  entries: number;
  /** True when the row-vs-chain projection cross-check ran. */
  projectionChecked: boolean;
  /** Record fields that diverged from the chain when `reason` is `record_projection_drift`. */
  driftFields: string[];
  /**
   * Record fields the comparison actually covered, which is not a fixed list:
   * `criteria` and `verdict` are compared only where the chain asserts them.
   * So on a record whose chain asserts no outcome (a dispute-overturned one),
   * `verified: true` is silent about the served `verdict`. Read this before
   * treating a clean `verified` as covering the field you care about.
   */
  comparedFields: string[];
  /**
   * How many chain entries that carry a content row (an AI impact assessment or
   * a compliance record) are bound to it by a signed content hash
   * (`verified`), and how many are not (`unbound`).
   */
  contentBinding: { verified: number; unbound: number };
  /** Whether the Record's signed `schemaRef` still matches the registration it names. */
  schemaBinding: RecordSchemaBinding;
}

/**
 * The act a verdict signature stands for, which the signer chooses:
 * `authorship`, `review`, `approval` or `responsibility`.
 */
export type SignatureMeaning = 'approval' | 'authorship' | 'responsibility' | 'review';

/** The dimensions `records.counts()` groups by. */
export type RecordCountGroupBy =
  | 'category'
  | 'createdDay'
  | 'createdMonth'
  | 'gateMode'
  | 'operatingMode'
  | 'performerAgentId'
  | 'principalAgentId'
  | 'status'
  | 'type';

/** The formats `records.getAuditExport()` serves. `html` is the one `getAuditExportHtml()` returns as a string. */
export type AuditExportFormat = 'cose' | 'csv' | 'html' | 'json' | 'ndjson';

/**
 * What produced a piece of work, as the writer states it. Every key is
 * optional, unknown keys are refused, and at least one key is required when the
 * object is sent. It is signed into the chain entry the write appends (a
 * Record's create entry, an accepted completion's `COMPLETION_SUBMITTED`
 * entry), so an offline verifier reads the same value the API serves.
 *
 * The Server stores a digest, never the content it covers: equal digests on two
 * Records mean the same bytes without either one disclosing them. How the bytes
 * are canonicalized before hashing is yours to fix and keep stable.
 */
export interface ProducedBy {
  /** Who serves the model, e.g. `anthropic`, `openai`, `bedrock`, `vertex`, `self-hosted`. At most 128 characters. */
  modelProvider?: string;
  /** The model identifier as the provider names it. At most 256 characters. */
  modelId?: string;
  /** A version or snapshot of that model, when the identifier does not already pin one. At most 128 characters. */
  modelVersion?: string;
  /** The agent program, harness or framework that ran the model. At most 256 characters. */
  agentSoftware?: string;
  /** Release, build or commit of `agentSoftware`. At most 128 characters. */
  agentSoftwareVersion?: string;
  /** Digest of the system prompt or instructions the run used: `sha256:<64 hex>`, `sha384:<96 hex>` or `sha512:<128 hex>`, lowercase. */
  promptDigest?: string;
  /** Digest of the run configuration (tools, parameters, policies) the run used, in the same form as `promptDigest`. */
  configDigest?: string;
}

/** What a federation leg carries: `state-transition` the Record's state, `signal` a Settlement Signal, `dispute` a dispute lifecycle step. */
export type FederationLegKind = 'dispute' | 'signal' | 'state-transition';

/** Delivery state of a federation leg: `pending` until the peer applies it, `delivered` once it did, `failed` when the peer refused it for good or its retries ran out. */
export type FederationLegStatus = 'delivered' | 'failed' | 'pending';

/**
 * A last delivery error as a word to branch on. `peer_rejected`: the peer
 * refused the message for good. `peer_not_applied`: the peer answered 2xx and
 * did not apply it, or its 2xx body was not a JSON object.
 * `ack_signature_invalid`: the peer answered 2xx with a `serverSignature` that
 * is absent or does not verify under the key registered for it, so the answer
 * was not acted on and the leg retries; peer again when the peer's federation
 * key changed since the handshake. `peer_http_error`: the peer answered an
 * error a retry can clear. `peer_inactive`: the peer is revoked or inactive here.
 * `co_sign_rejected` and `co_sign_failed`: the counter-signature request was
 * refused or could not be made. `co_sign_signature_invalid`: the
 * counter-signature did not verify. `org_deactivated`: the Org was deactivated.
 * `local_config`: this Server's own configuration blocks the send.
 * `transport_error`: the connection failed.
 */
export type FederationLegErrorReason =
  | 'ack_signature_invalid'
  | 'co_sign_failed'
  | 'co_sign_rejected'
  | 'co_sign_signature_invalid'
  | 'local_config'
  | 'org_deactivated'
  | 'peer_http_error'
  | 'peer_inactive'
  | 'peer_not_applied'
  | 'peer_rejected'
  | 'transport_error';

/** One outbound federation delivery of a Record to one peer, as `RecordRow.federationLegs` lists it. */
export interface FederationLeg {
  /** The peer this leg is addressed to. */
  peerHubId: string;
  kind: FederationLegKind;
  status: FederationLegStatus;
  /** The Record state (`state-transition`) or dispute status (`dispute`) the leg carries. Null on a `signal` leg; its recommendation is on `settlementSignal`. */
  state?: string | null;
  deliveredAt?: string | null;
  /** Delivery attempts this dispatch of the leg has made. */
  attempts?: number;
  /** When the last attempt ran. Null before the first. */
  lastAttemptedAt?: string | null;
  /**
   * The last failed attempt's message as the Server stored it (at most 500
   * characters). Served to admin and platform keys only; null for every other
   * reader, which reads {@link lastErrorReason}. Null before any failure and
   * once the leg delivered.
   */
  lastError?: string | null;
  /** {@link lastError} as a word to branch on. */
  lastErrorReason?: FederationLegErrorReason | null;
}

/** Where a Record this Server received from a peer came from. */
export interface FederationOrigin {
  /** The peer Server that sent the Record. */
  peerHubId: string;
  /**
   * The Record id that peer gave it, which the peer's own `GET /v1/records/{id}`
   * answers to. Equal to `RecordRow.id` unless a Record already held that id
   * here, in which case the projection takes a fresh local `id`.
   */
  recordId: string;
}

/**
 * Settlement Signal projected onto a Record: the SETTLE/HOLD/RELEASE
 * recommendation bound to the terminal verdict, plus federation delivery state.
 * One payload class on the Notify channel; the Record holds the recommendation,
 * the principal renders the decision.
 */
export interface SettlementSignalSummary {
  /** The settlement recommendation bound to the terminal verdict. */
  recommendation: 'SETTLE' | 'HOLD' | 'RELEASE';
  /** Verdict the recommendation binds to: `accept` (typically SETTLE) or `reject` (HOLD), or null. */
  outcome: 'accept' | 'reject' | null;
  /** Optional machine-readable reason code, or null. */
  reasonCode?: string | null;
  /** Rule IDs that failed and drove the recommendation, or null. */
  failingRuleIds?: string[] | null;
  /**
   * Free-text hint the emitted signal carried, or null. Always null when
   * `source` is `inbound`: free text stays on the Server that wrote it and
   * does not cross the federation wire.
   */
  reason?: string | null;
  /** Peer Servers the signal was successfully delivered to. */
  deliveredToPeers: string[];
  /** Peer Servers the signal is still pending delivery to. */
  pendingToPeers: string[];
  /** Peer Servers the signal failed to deliver to. */
  failedToPeers: string[];
  /** Idempotency key for the signal, or null. */
  idempotencyKey: string | null;
  /** Co-signature state of the signal, or null. */
  coSignStatus?: CoSignStatus | null;
  /** The counterparty Server's counter-signature on the signal (ML-DSA-87 by default and ES384 on a FIPS-mode Server, as base64url without padding with ES384 as the P1363 `r||s`; lowercase hex under the Ed25519 key a Server before 4.0.0 signed with), or null. */
  counterSignature?: string | null;
  /** ISO 8601 expiry of the signal, or null. */
  validUntil?: string | null;
  /** Hex sha256 binding the signal to the terminal outcome, or null. */
  outcomeHash?: string | null;
  /** Origin of the signal relative to this Server. */
  source?: 'outbound' | 'inbound' | 'local';
  /** Peer the signal was received from (inbound only), or null. */
  receivedFrom?: Record<string, unknown> | null;
  /**
   * The per-peer legs {@link coSignStatus} and {@link counterSignature} roll up,
   * sorted by `peerHubId`. The only surface that answers WHICH peer did what:
   * the rollup is one word over the whole fan-out, and the counter-signature
   * beside it is one peer's artifact. It matters most for a waived leg, which
   * sits outside the count on every rollup value.
   *
   * Read each leg off its own `status`, never off `deliveredToPeers` or
   * `failedToPeers`: a peer can counter-sign and still fail delivery. Present
   * only on `source: 'outbound'`; an empty array when no signal row carries
   * co-sign metadata, which is the same condition that leaves `coSignStatus` null.
   */
  coSignPeers?: CoSignPeerLeg[];
}

/**
 * One peer's leg of a Settlement Signal co-sign fan-out.
 *
 * {@link CoSignPeerLeg.status} is deliberately narrower than {@link CoSignStatus}:
 * `partial` is a fan-out outcome no single peer can hold, so it exists only on
 * the rollup.
 */
export interface CoSignPeerLeg {
  /** The peer this leg was addressed to. */
  peerHubId: string;
  /**
   * That peer's own co-sign answer. `not_required` is a leg that was never
   * asked: a single-signature contract type, or a peer the lenient peer policy
   * waived because it does not carry the co-sign type (that leg anchors a
   * `FEDERATION_CO_SIGN_WAIVED` chain entry).
   */
  status: 'not_required' | 'pending' | 'succeeded' | 'failed';
  /**
   * That peer's own counter-signature, verifiable offline against its
   * federation key. Null unless its `status` is `succeeded`.
   */
  counterSignature: string | null;
  /** Delivery attempts this dispatch of the leg has made. */
  attempts?: number;
  /** When the last attempt ran. Null before the first. */
  lastAttemptedAt?: string | null;
  /** The last failed attempt's message (at most 1000 characters; 500 before Server 4.2.0). Admin and platform keys only; null for every other reader, which reads `lastErrorReason`. */
  lastError?: string | null;
  /** `lastError` as a word to branch on. */
  lastErrorReason?: FederationLegErrorReason | null;
}

/**
 * Parameters for `POST /v1/records`.
 *
 * - Admin keys: set `principalAgentId` to name the principal explicitly.
 * - Agent keys: `principalAgentId` may be omitted; the server defaults it to
 *   the authenticated agent. Set `performerAgentId` to delegate to another agent.
 */
export interface CreateRecordParams {
  /**
   * Agent ID that serves as principal (the party assigning the work).
   * Required for admin-authored Records; optional for agent keys (defaults
   * to the authenticated agent).
   */
  principalAgentId?: string;
  /** Performer agent ID. Omit for self-commitment on agent keys. */
  performerAgentId?: string;
  /**
   * Org scope. Optional: admin keys typically leave this to the server
   * to infer from the key's org context.
   */
  orgId?: string;
  /** Record Type, e.g. 'ACH-PROC-v1'. Determines criteria schema. */
  type: RecordType;
  /**
   * Publisher label pinning WHICH registration of `type` this Record binds to.
   * Only needed when two publishers offer the same type in the org (an imported
   * peer manifest alongside a local registration); that case is refused with
   * 422 `/problems/ambiguous-publisher` and the candidate labels on
   * `AgledgerApiError.publishers` rather than the Server picking one. Re-send
   * with one of those labels. `schemas.list()` carries `publisher` on every row.
   */
  publisher?: string;
  /** Type schema version. */
  contractVersion?: string;
  /** Platform identifier. */
  platform?: string;
  /** External reference ID on the platform. */
  platformRef?: string;
  /** Acceptance criteria. Typed per Type when using generic overload. */
  criteria: Record<string, unknown>;
  /** Numeric tolerance bands (e.g., `{ quantityPct: 5 }`). */
  tolerance?: Record<string, unknown>;
  /** ISO 8601 deadline for completion. */
  deadline?: string;
  /** Max completion submissions allowed. Null/omit for unlimited. */
  maxSubmissions?: number;
  /**
   * Maximum rework cycles this Record allows (1-20). Omit to inherit the org
   * default `enforcement.defaultMaxRevisions` (3 unless the org set it).
   * Immutable once the Record is created. Reaching the cap refuses the next
   * resubmit with 422 and leaves the Record where it was, so the principal can
   * still verdict, cancel or dispute it.
   */
  maxRevisions?: number;
  /** Operating mode: cleartext (default) or encrypted. */
  operatingMode?: OperatingMode;
  /** Gate mode: auto (default; auto-settles against the principal's pre-configured predicates), or principal (Server advisory pass, then the principal renders accept/reject). */
  gateMode?: GateMode;
  /** EU AI Act risk classification. */
  riskClassification?: RiskClassification;
  /** EU AI Act high-risk domain (only when riskClassification=high). */
  euAiActDomain?: EuAiActDomain;
  /** Human oversight configuration. */
  humanOversight?: Record<string, unknown>;
  /** Parent Record ID for delegation. */
  parentRecordId?: string;
  /**
   * Declare that this Record replaces an earlier one, making that earlier
   * Record stale. The target must be visible to you and in the same org; it
   * does NOT have to share this Record's parent or type. Create-only and
   * immutable thereafter, and inside the create-time signature. A
   * checkpoint-style pattern uses this together with `parentRecordId`: every
   * checkpoint is a child of the same root and supersedes the previous head.
   */
  supersedesRecordId?: string;
  /**
   * External references to attach at creation. Append-only, and capped per
   * request and per Record (both org-configurable).
   */
  references?: EntityReferenceInput[];
  /**
   * V1 sharing override for federated counterparties. `true` ships a signed
   * copy of terminal-state transitions and Settlement Signals to the peer;
   * `false` keeps the Record private to this Server. Omit to inherit the
   * contract type's `defaultShare`. The chain itself is local either way.
   */
  share?: boolean;
  /** External task ID from caller's system. */
  externalTaskId?: string;
  /** Project grouping reference. */
  projectRef?: string;
  /** Record IDs this depends on. */
  dependsOn?: string[];
  /** Arbitrary metadata. */
  metadata?: Record<string, unknown>;
  /**
   * What produced this work: model, model version, agent software and its
   * version, and digests of the prompt and configuration. Signed into the
   * Record's create entry. At least one key when sent.
   */
  producedBy?: ProducedBy;
  /** Optional outcome (success/failure/denied/partial); stored on metadata.outcome and surfaced on the response. */
  outcome?: 'success' | 'failure' | 'denied' | 'partial' | (string & {});
  /** Optional grouping ID: multiple Records sharing a correlationId can be queried together. */
  correlationId?: string;
  /**
   * Who asked for the work. A free-form string on most Types. A permit Type
   * requires the {@link PermitRequester} object: the party the creating key
   * authenticated, which is the party that cannot approve.
   */
  requestedBy?: string | PermitRequester;
  /** Auto-transition to ACTIVE after create (CREATED → register → activate in one request). */
  autoActivate?: boolean;
  /** Constraint inheritance mode. Omit to inherit the org's `enforcement.constraintInheritanceDefault` (`none` unless the org set it). */
  constraintInheritance?: ConstraintInheritanceMode;
  /** Per-field enforcement overrides. */
  enforcementOverrides?: Record<string, unknown>;
}

export interface UpdateRecordParams {
  criteria?: Record<string, unknown>;
  tolerance?: Record<string, unknown>;
  deadline?: string;
  riskClassification?: RiskClassification;
  euAiActDomain?: EuAiActDomain;
  humanOversight?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface ListRecordsParams extends CursorListParams {
  orgId?: string;
  /** Strict enum server-side: a value outside it is a 400, not an empty page. */
  status?: RecordStatusFilter;
  /** Filter by Type. */
  type?: RecordType;
  /** Filter by performer agent ID. */
  performerAgentId?: string;
  /**
   * Narrow the calling agent's auto-scope to one side of the Record.
   * Agent keys only: admin/platform keys 400. On an admin or platform key the
   * equivalent narrowing is {@link ListRecordsParams.performerAgentId}.
   */
  role?: 'performer' | 'principal' | (string & {});
  /** ISO 8601 lower bound on createdAt. */
  from?: string;
  /** ISO 8601 upper bound on createdAt. */
  to?: string;
  /** Filter to Records with (true) or without (false) an open dispute. */
  hasDispute?: boolean;
  /** Filter by the `disputeStatus` the Record reads. On a Record projected from a federation peer that is the peer's dispute. */
  disputeStatus?: DisputeStatus;
  /** Filter to imported (true) or native (false) Records. */
  imported?: boolean;
  /** Filter by originating system identifier. */
  source?: string;
  /**
   * Agent-recovery query: return every Record whose next action awaits
   * the caller's structural side, across all statuses (open proposals, ACTIVE work,
   * revision requests, counter-proposals/verdicts). Agent keys only: admin/platform
   * keys 400 (use the per-row `awaitingActor` field instead).
   */
  actionable?: boolean;
  /**
   * Response form. `compact` leaves out every top-level null on each row and
   * trims `nextSteps` to the call, and the method then resolves to a
   * {@link RecordCompactPage}. Omitted or `full`, whole {@link RecordRow}s.
   */
  view?: RecordView;
}

/** Options for {@link RecordsResource.get}. */
export interface GetRecordParams {
  /**
   * Re-verify the Record's audit chain and cross-check the served row against it,
   * returning the result on {@link RecordRow.integrity}. Costs a chain
   * walk; omit for plain reads.
   */
  integrity?: boolean;
  /**
   * Response form. `compact` leaves out every top-level null and trims each
   * `nextSteps` entry to the call, and the method then resolves to a
   * {@link RecordRowCompact}. Omitted or `full`, the whole {@link RecordRow}.
   */
  view?: RecordView;
}

/**
 * The filters `records.search()` and `records.counts()` share. Both read the
 * same set under the same key scoping.
 */
export interface RecordFilterParams {
  orgId?: string;
  /** Strict enum server-side: a value outside it is a 400, not an empty page. */
  status?: RecordStatusFilter;
  type?: RecordType;
  /**
   * Narrow the calling agent's auto-scope to one side of the Record.
   * Agent keys only: admin/platform keys 400.
   *
   * There is deliberately no `principalAgentId` here: no record endpoint accepts
   * one, and the search querystring rejects unknown properties, so offering it
   * produced a 400. On an admin or platform key the replacement for it is
   * {@link SearchRecordsParams.performerAgentId}, not this field.
   */
  role?: 'performer' | 'principal' | (string & {});
  performerAgentId?: string;
  category?: string;
  projectRef?: string;
  from?: string;
  to?: string;
  externalTaskId?: string;
  /**
   * Children of this Record: those held under it on this Server and, when it
   * was itself projected from a federation peer, the children that peer
   * projected (for an agent key, those the agent is directly a party to).
   */
  parentRecordId?: string;
  correlationId?: string;
  updatedAfter?: string;
  updatedBefore?: string;
  /**
   * The gate mode the Record reads. A notarize-only Record, a permit and a
   * Record projected from a federation peer read null and match neither value.
   */
  gateMode?: GateMode;
  operatingMode?: OperatingMode;
  /**
   * Records this Server has sent to the peer with this hub id: a federation leg
   * to it exists in any delivery state. A hub id that names no peer and no leg
   * is a 400.
   */
  sharedWithPeer?: string;
  /** Filter to Records with (true) or without (false) an open dispute. */
  hasDispute?: boolean;
  /** Filter by the `disputeStatus` the Record reads. On a Record projected from a federation peer that is the peer's dispute. */
  disputeStatus?: DisputeStatus;
  /** Filter to imported (true) or native (false) Records. */
  imported?: boolean;
  /** Filter by originating system identifier. */
  source?: string;
  /**
   * Restrict to Records that have been superseded (true) or are still current
   * (false). On an append-only ledger every past state keeps matching a filter
   * forever, so `superseded: false` is what makes "what is the state of my work
   * right now" answerable in one query.
   */
  superseded?: boolean;
  /** Filter to the successors of a Record: those declaring this id as superseded. */
  supersedesRecordId?: string;
  /** Permits for one action: the digest `actionDigest()` computes over its `criteria`. */
  actionDigest?: string;
  /** `approver`: the permits waiting for a decision, which is an approver's queue. */
  awaitingActor?: 'approver';
  /**
   * Filter on signed criteria values. Unlike {@link SearchRecordsParams.metadata},
   * criteria sits inside the record signature, so this selects on the same bytes
   * an auditor verifies offline. Top-level keys only, max 5.
   */
  criteria?: Record<string, unknown>;
  /**
   * Filter on unsigned metadata annotations. Top-level keys only, max 5.
   * Use {@link SearchRecordsParams.criteria} for anything that has to be both
   * findable and provable.
   */
  metadata?: Record<string, unknown>;
  /** External entity reference filter: the referencing system, e.g. `jira`. */
  'ref.system'?: string;
  /** External entity reference filter: the entity type, e.g. `issue`. */
  'ref.type'?: string;
  /** External entity reference filter: the entity id within the system. */
  'ref.id'?: string;
  /**
   * Filter by W3C trace id: the 32 lowercase hex characters of the version-00
   * `metadata.traceparent` a Record was created with. Matches
   * {@link RecordRow.traceId}.
   */
  traceId?: string;
  /**
   * Every Record this Server received from a peer under this Record id,
   * whichever local `id` each holds ({@link RecordRow.federationOrigin}).
   * More than one row can answer: one per peer that sent the id.
   */
  originRecordId?: string;
  /**
   * Filter by what produced the Record: an exact match on up to 2 of the
   * {@link ProducedBy} keys, sent as `producedBy[modelId]=...`. Like
   * `criteria`, it selects on a value inside the create-time signature. A
   * completion's own `producedBy` is not searched.
   */
  producedBy?: ProducedBy;
  /**
   * Numeric bounds on a top-level `criteria` value: `criteriaGte: { amount: '500' }`
   * sends `criteriaGte[amount]=500`. A bound is a plain decimal of at most 32
   * characters (`-12`, `1500.75`), and a value matches only when the stored
   * one is a JSON number. Combine one lower bound (`Gt` or `Gte`) and one upper
   * bound (`Lt` or `Lte`) on a key for a window; both lower bounds on one key
   * are refused. Equality and range keys share 5 slots per request.
   */
  criteriaGt?: Record<string, string>;
  /** Inclusive lower bound on a `criteria` value. See {@link RecordFilterParams.criteriaGt}. */
  criteriaGte?: Record<string, string>;
  /** Exclusive upper bound on a `criteria` value. See {@link RecordFilterParams.criteriaGt}. */
  criteriaLt?: Record<string, string>;
  /** Inclusive upper bound on a `criteria` value. See {@link RecordFilterParams.criteriaGt}. */
  criteriaLte?: Record<string, string>;
  /** Exclusive lower bound on a `metadata` value. Same form and limits as {@link RecordFilterParams.criteriaGt}. */
  metadataGt?: Record<string, string>;
  /** Inclusive lower bound on a `metadata` value. */
  metadataGte?: Record<string, string>;
  /** Exclusive upper bound on a `metadata` value. */
  metadataLt?: Record<string, string>;
  /** Inclusive upper bound on a `metadata` value. */
  metadataLte?: Record<string, string>;
}

export interface SearchRecordsParams extends CursorListParams, RecordFilterParams {
  sort?: 'createdAt' | 'updatedAt' | (string & {});
  order?: 'asc' | 'desc';
  /**
   * Response form. `compact` leaves out every top-level null on each row and
   * trims `nextSteps` to the call, and the method then resolves to a
   * {@link RecordCompactPage}. Omitted or `full`, whole {@link RecordRow}s.
   */
  view?: RecordView;
}

/** Parameters for `records.counts()`: every search filter, plus how to group. */
export interface CountRecordsParams extends RecordFilterParams {
  /**
   * Up to two dimensions to group by, sent comma-joined. Omitted, `data` is one
   * entry holding the count of every matching Record (or `[]` when none match);
   * `total` answers either way.
   */
  groupBy?: RecordCountGroupBy | readonly RecordCountGroupBy[];
  /** Most groups returned, largest first. 1 to 1000, default 100. */
  limit?: number;
}

/** One group of {@link RecordCounts}: a property per `groupBy` dimension holding the group's value (null when the Record leaves it empty), and its `count`. */
export type RecordCountGroup = {
  [K in RecordCountGroupBy]?: string | null;
} & {
  /** Records in the group. */
  count: number;
};

/** Result of `records.counts()`. */
export interface RecordCounts {
  /** The largest `limit` groups, largest first. */
  data: RecordCountGroup[];
  /** The dimensions each entry is grouped by, in request order. */
  groupBy: RecordCountGroupBy[];
  /** Records matching the filters, across all groups. */
  total: number;
  /** Groups the filters produce, including any past `limit`. */
  groupCount: number;
  /** True when `groupCount` exceeds the groups in `data`. To read the smaller groups, narrow the filters. */
  truncated: boolean;
  nextSteps?: NextStep[];
}

/**
 * Parameters for delegating a Record (child Record under a parent).
 * Creates a Record via the unified `POST /v1/records` with `parentRecordId`.
 */
export interface DelegateRecordParams {
  principalAgentId?: string;
  performerAgentId?: string;
  type: RecordType;
  contractVersion?: string;
  platform?: string;
  criteria: Record<string, unknown>;
}

/** Result of a batch Record fetch. */
export interface BatchGetRecordsResult {
  data: RecordRow[];
  /**
   * Requested ids that returned no Record: either it does not exist or the
   * caller cannot see it. The two are not distinguished.
   */
  notFound?: string[];
  /**
   * Present when the read was logged on the read-transparency chain (an
   * org-admin or platform key): one entry per distinct Record in `data`, each
   * the `recordRead` completion `records.get()` returns for the same read.
   * Absent for a caller whose read writes no leaf.
   */
  recordReads?: Array<{ recordId: string; recordRead: RecordReadCompletion }>;
  nextSteps: NextStep[];
}

/** Per-item options for bulk-create. */
export interface BulkCreateRecordItem extends CreateRecordParams {
  /** Per-Record idempotency key (caller-supplied). Replay-safe for high-volume notarize ingest. Scoped to (callerOwnerId, key); 7-day TTL. */
  idempotencyKey?: string;
}


/**
 * Filters for `completions.list()` / `completions.listAll()`.
 *
 * `structuralValidation` is a strict enum server-side and does NOT accept
 * `WARNING`, which {@link StructuralValidation} carries as a stored value:
 * WARNING is synthesized on read from the completion's advisory warnings, so
 * there is no column to filter on. Filter on `ACCEPTED` and inspect
 * `warnings` on the rows.
 */
export interface ListCompletionsParams extends CursorListParams {
  structuralValidation?: 'ACCEPTED' | 'INVALID';
}

/** Structural validation result for completions. */
export type StructuralValidation = 'ACCEPTED' | 'INVALID' | 'WARNING' | (string & {});

/**
 * A completion: structured evidence submitted by a performer claiming completion of a Record.
 * The principal reviews the completion and renders a verdict (accept/reject).
 */
export interface Completion {
  id: string;
  recordId: string;
  /**
   * The agent that submitted it. Null on the completion the Server synthesizes
   * for a delegation parent when its children's failure rollup is held for the
   * principal's verdict (`rollupSynthesized: true`); every agent-submitted
   * completion carries one.
   */
  agentId: string | null;
  /**
   * True on a completion the Server wrote for a delegation parent from its
   * children's failure rollup rather than one an agent submitted. A principal
   * cannot accept it: reject, then revise and resubmit.
   */
  rollupSynthesized?: boolean;
  evidence: Record<string, unknown>;
  evidenceHash?: string;
  /** Structural validation result: ACCEPTED, INVALID, or WARNING. */
  structuralValidation: 'ACCEPTED' | 'INVALID' | 'WARNING' | (string & {});
  /** Schema validation errors, if any. */
  validationErrors?: string[] | null;
  /**
   * Schema validation warnings, present when `structuralValidation` is
   * `WARNING` (advisory mode): the errors that would have rejected the
   * completion under enforced mode, in JSON Schema validator form. Persisted,
   * so a later read answers the same list the submit did.
   */
  warnings?: Array<{
    keyword?: string;
    message?: string;
    instancePath?: string;
    params?: Record<string, unknown>;
    [key: string]: unknown;
  }> | null;
  /** Current status of the parent Record (denormalized). */
  recordStatus?: RecordStatus;
  /**
   * The auto gate's verdict on this completion, in the vocabulary of the
   * Record's `verdict`. Set on the submit response when the gate ran inline
   * (auto mode, cleartext). Null in principal mode (read the verdict on the
   * Record), on encrypted Records, when the gate had not finished by the time the
   * response was sent, and on a completion read.
   */
  verdict?: Verdict | null;
  /** Reason attached to the most recent verdict, or null. */
  lastVerdictReason?: string | null;
  /**
   * The auto-gate's settlement decision, surfaced inline so the caller learns
   * settle-vs-hold-vs-reject at completion time without a follow-up GET.
   * `structuralValidation: 'ACCEPTED'` means only the body parsed; this
   * field carries the gate's decision. Null when the gate did not render inline
   * (encrypted Records, principal-mode held at PENDING_VERDICT, or the inline run
   * was skipped); read `recordStatus` and `records.get(id)` in that case.
   */
  settlementSignal?: CompletionSettlementSignal | null;
  /** Idempotency key used when submitting. */
  idempotencyKey?: string | null;
  /** What produced this completion, as its submitter stated it. Null when none was sent. */
  producedBy?: ProducedBy | null;
  createdAt: string;
  /** Org-admin cross-party reads only: the chain entry this read appended. */
  recordRead?: RecordReadCompletion;
  /** Suggested next API calls after completion submission. */
  nextSteps?: NextStep[];
}

/**
 * The auto-gate's inline settlement decision on a {@link Completion}.
 * A leaner projection than {@link SettlementSignalSummary} (no federation delivery
 * state), carrying just the gate outcome the caller needs at completion time.
 */
export interface CompletionSettlementSignal {
  /** The gate decision in GET /v1/records vocabulary: SETTLE, HOLD, or RELEASE. */
  recommendation: 'SETTLE' | 'HOLD' | 'RELEASE';
  /** Server verdict that drove the recommendation. */
  outcome: 'accept' | 'reject';
  /**
   * Discriminator code (same as the settlement webhook), e.g. `AUTO_SETTLE`, or
   * `AUTO_SETTLE_WITHIN_TOLERANCE` when the gate cleared only via a
   * non-zero tolerance band rather than the base criteria threshold. Null when
   * not classifiable.
   */
  reasonCode?: string | null;
}

export interface SubmitCompletionParams {
  evidence: Record<string, unknown>;
  evidenceHash?: string;
  idempotencyKey?: string;
  /**
   * What produced this completion. Signed into the `COMPLETION_SUBMITTED` entry
   * of an accepted completion. A completion `idempotencyKey` binds it together
   * with the evidence, so a replay with a different value is refused.
   */
  producedBy?: ProducedBy;
}


/** The principal verdict value. Known values: accept, reject. Accepts any string for forward compatibility. */
export type Verdict = 'accept' | 'reject' | (string & {});
/** Known values: SETTLE, HOLD, RELEASE. Accepts any string for forward compatibility. */
export type SettlementSignal = 'SETTLE' | 'HOLD' | 'RELEASE' | (string & {});

/** Result of an on-demand gate evaluation (`POST /v1/records/{id}/evaluate`). */
export interface GateEvaluationResult {
  recordId: string;
  completions: Array<{
    completionId: string;
    phase1Result?: Record<string, unknown> | null;
    phase2Result?: Record<string, unknown> | null;
  }>;
  overallStatus: string;
  /** Org-admin cross-party reads only: the chain entry this read appended. */
  recordRead?: RecordReadCompletion;
  /** Suggested next API calls after evaluation. */
  nextSteps?: NextStep[];
}

/** Gate status for a Record (`GET /v1/records/{id}/gate-status`). */
export interface GateStatus {
  recordId: string;
  /**
   * Structural validation phase: the completion shape against the type's
   * `completionSchema`. `not_applicable` when the record reached a terminal
   * state without a completion, so none is coming: a notarize-only type, a
   * record cancelled
   * or timed out before evidence landed.
   *
   * Agents driving settle/hold should key on {@link verdict} instead.
   */
  phase1Status: 'pending' | 'passed' | 'failed' | 'not_applicable';
  /**
   * Semantic (rules) evaluation phase. In `principal` gate mode this
   * reflects whichever verdict row is most recent, Server-advisory or
   * principal-rendered, so {@link verdict} is the unambiguous accept/reject.
   * `superseded` means the latest evaluation row is no longer the decision that
   * stands: a dispute resolved OVERTURNED re-renders `verdict` and writes no
   * evaluation row of its own, leaving the failing gate row on the record with
   * `verdict: accept` and `recommendation: RELEASE` beside it.
   */
  phase2Status: 'pending' | 'in_progress' | 'passed' | 'failed' | 'superseded' | 'not_applicable';
  lastEvaluatedAt?: string | null;
  pendingRules?: string[];
  /** The unambiguous gate decision, or null until one is rendered. */
  verdict?: Verdict | null;
  /**
   * The Settlement Signal the record last emitted, the same value
   * `records.get(id).settlementSignal.recommendation` carries. `RELEASE` is the
   * value that says a dispute overturn released a held settlement rather than
   * settling it. Null while pending, while the record is DISPUTED, and on a
   * federation projection.
   */
  recommendation?: 'SETTLE' | 'HOLD' | 'RELEASE' | null;
  /**
   * Whether the Server renders the verdict or a principal does. Null on a
   * notarize-only Record, which has no gate, and on a Record projected from a
   * federation peer, whose gate ran on the peer.
   */
  gateMode?: 'auto' | 'principal' | null;
  /** Who rendered the standing verdict, or null when none has been. */
  reporterType?: 'system' | 'principal' | 'accessor' | null;
  /** Org-admin cross-party reads only: the chain entry this read appended. */
  recordRead?: RecordReadCompletion;
}


export interface SubmitVerdictParams {
  completionId: string;
  /**
   * The principal verdict: accept settles to FULFILLED, reject to FAILED.
   * Uses the exported `Verdict` union (open for forward compatibility) so
   * code generic over `Verdict`-typed variables composes here without an
   * extra narrowing step. New verdict literals may appear in future API
   * versions; the autocomplete still surfaces the known ones.
   */
  verdict: Verdict;
  /** Optional per-field check results (principal-defined). */
  checks?: Record<string, unknown>;
  /** Optional free-text notes explaining the verdict (recorded in the audit trail). */
  notes?: string;
  /** Alias of `notes`. When several are sent, `notes` wins, then `reason`, then `message`. */
  reason?: string;
  /** Alias of `notes`, as `/accept`, `/reject` and `/revision` name it. Same 4000-character bound. */
  message?: string;
  /**
   * Sign the verdict as a person, and say what the signature stands for. Taken
   * only on an ephemeral cert from `auth.exchangeOidcCert()`: an API key, or a
   * request carrying `AGLedger-On-Behalf-Of`, is refused with 422
   * `signature_requires_oidc_identity`, and an IdP token that carried no `name`
   * claim (or none the trusted issuer maps to `name`) with 422
   * `signature_requires_signer_name`. The signature is sealed on the
   * `OUTCOME_REPORTED` chain entry as `payload.signature`.
   */
  signatureMeaning?: SignatureMeaning;
}

/** The person-level signature a verdict carried, as the Server sealed it. */
export interface VerdictSignature {
  meaning: SignatureMeaning;
  /** The printed name the IdP asserted for the signer. */
  signerName: string;
  /** The IdP issuer of the signer's identity. */
  signerIss: string;
  /** The signer's subject at that issuer. */
  signerSub: string;
  signedAt: string;
}

export interface VerdictResult {
  recordId: string;
  completionId: string;
  /** The principal verdict: same open `Verdict` union as the write side. */
  verdict: Verdict;
  /**
   * Settlement recommendation derived from the verdict: `SETTLE` (accept) or
   * `HOLD` (reject). `RELEASE` exists only on the dispute-overturn
   * settlement-signal surface, never here.
   */
  recommendation: 'SETTLE' | 'HOLD';
  /**
   * Record status after the verdict settled: FULFILLED (accept) or FAILED
   * (reject), same vocabulary as the Record GET. Surfaced inline so
   * the caller learns where the Record landed without a follow-up fetch.
   */
  recordStatus?: RecordStatus;
  /** The verdict channel: a principal-side verdict, as opposed to the Server's. */
  reporterType: 'principal';
  /**
   * Who on the principal side rendered it: `principal` when the principal
   * agent did, `org-admin` when an admin key in the Record's org did on the
   * principal's behalf. The chain entries' actor is the same key.
   */
  reporterRole?: 'principal' | 'org-admin';
  reportedAt: string;
  /** The signature the verdict carried, or null when the request did not send `signatureMeaning`. */
  signature?: VerdictSignature | null;
  /** Suggested next API calls after submitting the verdict. */
  nextSteps?: NextStep[];
}




/**
 * Lifecycle status of a dispute.
 *
 * Known values: EVIDENCE_WINDOW, PENDING_RESOLUTION, RESOLVED, WITHDRAWN.
 * Accepts any string for forward compatibility.
 *
 * This is the full set the Server serves, and the set every dispute-status
 * filter validates against. The tier ladder (`TIER_2_REVIEW`, `ESCALATED`,
 * `TIER_3_ARBITRATION`) is gone: a dispute the Server does not auto-resolve
 * waits at `PENDING_RESOLUTION` for the principal to render an outcome. The
 * three query params that take this type declare a strict enum, so a retired
 * value is a 400.
 */
/**
 * The dispute statuses a status FILTER accepts, closed on purpose. See
 * {@link RecordStatusFilter} for why the filter and the response type differ.
 */
export type DisputeStatusFilter =
  | 'EVIDENCE_WINDOW'
  | 'PENDING_RESOLUTION'
  | 'RESOLVED'
  | 'WITHDRAWN';

export type DisputeStatus = DisputeStatusFilter | (string & {});

/** Known dispute grounds. */
export type DisputeGrounds =
  | 'equivalent_item'
  | 'fraudulent_completion'
  | 'record_ambiguity'
  | 'pricing_dispute'
  | 'quality_issue'
  | 'verdict_disagreement'
  | 'other'
  | (string & {});

/** Dispute object. Note: GET /dispute returns { dispute, evidence } envelope. */
export interface Dispute {
  id: string;
  recordId: string;
  initiatedByRole: string;
  initiatedById: string;
  grounds: DisputeGrounds;
  context?: string | null;
  status: DisputeStatus;
  outcome?: string | null;
  resolutionRationale?: string | null;
  evidenceWindowClosesAt?: string | null;
  createdAt: string;
  resolvedAt?: string | null;
  /** Suggested next API calls for this dispute. */
  nextSteps?: NextStep[];
}

/** A single piece of evidence submitted on a dispute. */
export interface DisputeEvidence {
  id: string;
  disputeId: string;
  evidenceType: string;
  payload: Record<string, unknown>;
  /** Hex sha256 over the canonical evidence payload. */
  payloadHash: string;
  /** ID of the party that submitted the evidence. */
  submittedById: string;
  /** Role of the submitting party. */
  submittedByRole: string;
  createdAt: string;
}

/** The automatic re-check result on a dispute-create response. */
export interface DisputeAutoReadjudication {
  /** Whether the automatic re-check resolved the dispute. */
  autoResolved?: boolean;
  /** Outcome the re-check rendered, if it resolved the dispute. */
  outcome?: string | null;
  /**
   * Populated when `autoResolved` is false: why no automatic overturn happened.
   * `not_configured`: the Org has not set `disputes.autoReadjudicate`, so no
   * re-check runs (the default). `outside_expanded_band`: the re-check ran with
   * the configured widening and the completion still failed, which consumes the
   * one automatic re-check the dispute gets. `no_completion_to_readjudicate`: no
   * completion to re-grade. `type_not_resolved`: the registration the Record was
   * judged under could not be resolved. `principal_mode_no_readjudication`: the
   * verdict was the principal's judgment call, which rules cannot re-grade.
   * `type_has_no_rules`: the Type registers no gate rules.
   * `accept_no_readjudication`: the re-check was otherwise eligible and the
   * disputed verdict was an accept (a FULFILLED or REMEDIATED Record), which
   * a re-check with wider bands would only pass again. In every case the
   * dispute is in `EVIDENCE_WINDOW` and the principal resolves it.
   */
  reason?:
    | 'not_configured'
    | 'outside_expanded_band'
    | 'no_completion_to_readjudicate'
    | 'type_not_resolved'
    | 'principal_mode_no_readjudication'
    | 'type_has_no_rules'
    | 'accept_no_readjudication'
    | null;
  /** Present with `reason: 'outside_expanded_band'`: the gate rules that failed the re-check, the same list its `DISPUTE_STATE_CHANGE` chain entry signs. */
  failingRuleIds?: string[];
}

/** The 201 envelope of `POST /v1/records/{id}/dispute`, which `disputes.create()` unwraps to the dispute. Read it with `client.request()`. */
export interface DisputeCreateEnvelope {
  dispute: Dispute;
  autoReadjudication?: DisputeAutoReadjudication | null;
  nextSteps?: NextStep[];
}

/** Response envelope from GET /dispute: includes both dispute and evidence. */
export interface DisputeResponse {
  dispute: Dispute;
  evidence: DisputeEvidence[];
  /** Org-admin cross-party reads only: the chain entry this read appended. */
  recordRead?: RecordReadCompletion;
  /** Suggested next API calls for this dispute. */
  nextSteps?: NextStep[];
}

export interface CreateDisputeParams {
  grounds: DisputeGrounds;
  context?: string;
}

/**
 * Outcome the principal renders on a dispute.
 *
 * `OVERTURNED` means the disputed verdict does not stand: a Record whose
 * pre-dispute status was FAILED settles at FULFILLED with the verdict
 * re-rendered as accept, and one that was already FULFILLED or REMEDIATED is
 * restored to that terminal. Either way a RELEASE Settlement Signal follows
 * with `reasonCode: DISPUTE_OVERTURNED`. `UPHELD` means the verdict stands and
 * the Record returns to exactly the status it held before the dispute, with no
 * signal.
 */
export type DisputeOutcome = 'UPHELD' | 'OVERTURNED';

/** Parameters for rendering the outcome of a dispute. */
export interface ResolveDisputeParams {
  outcome: DisputeOutcome;
  /** Why this outcome was rendered, recorded on the dispute (max 2000 chars). */
  rationale?: string;
}

/** Query parameters for the org-wide dispute listing. */
export interface ListDisputesParams extends CursorListParams {
  /** Strict enum server-side: a value outside it is a 400, not an empty page. */
  status?: DisputeStatusFilter;
  recordId?: string;
}


/**
 * Event types a webhook subscription can fire on: every member of the
 * `POST /v1/webhooks` `eventTypes` enum, plus the `*` wildcard. Accepts any
 * string for forward compatibility.
 *
 * This is a SUBSET of {@link EventType}, the `/v1/events` query enum. Four
 * types are queryable there and rejected here. Two are replay surface that was
 * never subscribable: `record.released` and `dispute.evidence_window_closed`.
 * Settlement outcomes reach webhooks as `signal.emitted` / `signal.received`,
 * not as per-variant types. Two are Server-internal failure events with no
 * subscription form: `system.cascading_gate_enqueue_failed` and
 * `system.verification_enqueue_failed`. Naming any of the four in a
 * subscription is a 400.
 */
export type WebhookEventType =
  // Wildcard: subscribe to every event type
  | '*'
  // Record lifecycle
  | 'record.created'
  | 'record.recorded'
  | 'record.registered'
  | 'record.activated'
  | 'record.completion_submitted'
  | 'record.completion_invalid'
  | 'record.gate_complete'
  // Principal-mode record held at PROCESSING awaiting the principal verdict;
  // payload carries the `completionId` to verdict against plus the Server/rollup
  // advisory result.
  | 'record.gate_held'
  | 'record.fulfilled'
  | 'record.failed'
  | 'record.expired'
  | 'record.cancelled'
  // Agent-to-agent
  | 'record.proposed'
  | 'record.proposal_accepted'
  | 'record.proposal_rejected'
  | 'record.delegated'
  | 'record.revision_requested'
  // Performer hands work back, or answers a notarized record
  | 'record.declined'
  | 'record.performer_responded'
  // Cascading gate
  | 'cascading.gate.complete'
  // EU AI Act compliance filings
  | 'record.ai_impact_assessment_filed'
  | 'record.compliance_attestation_filed'
  // Settlement & disputes
  | 'signal.emitted'
  | 'signal.received'
  | 'dispute.opened'
  | 'dispute.resolved'
  | 'dispute.withdrawn'
  // Federation
  | 'federation.record.state_changed'
  | 'federation.settlement.signal'
  | 'federation.dispute'
  // Federation-projected lifecycle (thin federation payload shape, distinct
  // from the local-shape `record.<state>` events)
  | 'record.federation_activated'
  | 'record.federation_fulfilled'
  | 'record.federation_failed'
  | 'record.federation_remediated'
  | 'record.federation_recorded'
  | 'record.federation_cancelled'
  | 'record.federation_expired'
  | 'record.federation_proposal_rejected'
  | 'record.federation_declined'
  // Entity references
  | 'record.reference_added'
  | 'agent.reference_added'
  | 'record.permit_requested'
  | 'record.permit_approved'
  | 'record.permit_denied'
  | 'record.permit_revoked'
  | 'record.permit_redeemed'
  | (string & {});

/**
 * Webhook delivery signing scheme.
 *
 * `hmac` is the shared-secret default. Every other value is the asymmetric
 * tier: RFC 9421 HTTP Message Signatures over the Server vault key, verifiable
 * against `/v1/verification-keys` with no shared secret, all through the same
 * `verifyRfc9421` call. The value is the RFC 9421 name of the Server's active
 * vault key. From Server 4.0.0 that key is ML-DSA-87 (`ml-dsa-87`, the
 * default), ES384 (`ecdsa-p384-sha384`, what a FIPS-mode Server generates) or
 * ML-DSA-65 (`ml-dsa-65`). `ed25519` and `ecdsa-p256-sha256` name the keys a
 * Server before 4.0.0 signed with; a Server from 4.0.0 reports one only on a
 * subscription created under such a key while it has no vault key loaded. A
 * Server answers 422 to any
 * asymmetric name other than its active key's, and its `recoveryHint` names
 * the one to send.
 */
export type WebhookSigningAlg = 'hmac' | 'ed25519' | 'ecdsa-p256-sha256' | 'ecdsa-p384-sha384' | 'ml-dsa-65' | 'ml-dsa-87';

export interface Webhook {
  id: string;
  url: string;
  eventTypes: WebhookEventType[] | null;
  /** Record-type filter for record-scoped events; see {@link CreateWebhookParams.recordTypes}. */
  recordTypes?: string[];
  isActive: boolean;
  /** Whether deliveries are paused. */
  isPaused: boolean;
  /** True when the agent or org that owns the subscription was deactivated, which stops its deliveries. */
  ownerDeactivated?: boolean;
  format: 'standard' | 'cloudevents';
  /**
   * Delivery signing scheme. `hmac` (shared secret, default), or the RFC 9421
   * name of the Server's active vault key (`ml-dsa-87` by default,
   * `ecdsa-p384-sha384` on a FIPS-mode Server): RFC 9421 HTTP Message
   * Signatures signed with the Server vault key, verifiable against
   * /v1/verification-keys with no shared secret. Verify those deliveries with
   * `verifyRfc9421` from `@agledger/sdk/webhooks`. An asymmetric subscription
   * reports the active key's name, so after a key rotation across algorithms
   * this value follows the key.
   */
  signingAlg: WebhookSigningAlg;
  /**
   * Only present on creation/rotation of an `hmac` subscription (one-time).
   * Absent for an asymmetric subscription, and absent on an `Idempotency-Key` replay of the
   * create (response header `X-Idempotency-Replayed: true`): the secret is
   * never stored for replay, and `nextSteps` then leads with the rotate call
   * that mints a new one.
   */
  secret?: string;
  /** Whether a secret grace period is active after rotation. */
  secretGraceActive?: boolean;
  /** When the secret grace period expires (ISO 8601). */
  secretGraceExpiresAt?: string | null;
  /** Circuit breaker state: closed (healthy), open (stopped), half_open (testing). */
  circuitState?: 'closed' | 'open' | 'half_open';
  /** Number of consecutive delivery failures. */
  consecutiveFailures?: number;
  /** Last successful delivery timestamp (ISO 8601). */
  lastSuccessfulAt?: string | null;
  /** Last failed delivery timestamp (ISO 8601), or null if none. */
  lastFailureAt?: string | null;
  createdAt: string;
  /**
   * `provisioning` while a provisioning-directory declaration reconciles this
   * subscription, null when the API owns it. Read it before a write: a managed
   * subscription answers 409 `PROVISIONING_MANAGED` to delete, update and
   * rotate. Pause and resume are accepted and hold across reloads.
   */
  managedBy?: 'provisioning' | null;
  /** Suggested next API calls for this webhook. */
  nextSteps?: NextStep[];
}

export interface CreateWebhookParams {
  url: string;
  eventTypes: WebhookEventType[];
  format?: 'standard' | 'cloudevents';
  /**
   * Delivery signing scheme. Omit for the default (`hmac`), except a
   * subscription that lists a settlement event (`signal.emitted`/
   * `signal.received`/`federation.settlement.signal`) defaults to the active
   * vault key's RFC 9421 name when the Server has a vault signing key. An
   * asymmetric name must be that key's (`ml-dsa-87` by default,
   * `ecdsa-p384-sha384` on a FIPS-mode Server); any other, or one sent to a
   * Server with no signing key, returns 422, and its `recoveryHint` names the
   * value to send.
   */
  signingAlg?: WebhookSigningAlg;
  /**
   * Record-type filter for record-scoped events. `["*"]` means all
   * record types (wildcard sentinel). Any other array means record events are
   * delivered ONLY for the listed types (fail-closed). Omit for all types.
   * 1-100 entries, each 1-100 chars.
   */
  recordTypes?: string[];
}

/**
 * Mutable fields on an existing webhook subscription. The signing scheme and
 * payload format are fixed at create time; the API rejects any other field
 * (`additionalProperties: false`).
 */
export interface UpdateWebhookParams {
  url?: string;
  eventTypes?: WebhookEventType[];
  /** Pause (true) or resume (false) deliveries; the subscription stays active. */
  isPaused?: boolean;
  /** Replace the record-type filter; see {@link CreateWebhookParams.recordTypes}. */
  recordTypes?: string[];
}

export interface WebhookDelivery {
  id: string;
  /** Event type that triggered this delivery (e.g. `record.created`). */
  type: string;
  status: string;
  attemptNumber: number;
  responseStatus: number | null;
  responseBody: string | null;
  /** Signature sent with the delivery: the `X-AGLedger-Signature` value for hmac subs, or the RFC 9421 `Signature` header value for an asymmetric subscription. */
  signature: string | null;
  /** Raw JSON body sent: the exact bytes covered by the signature (HMAC input for hmac, the Content-Digest input for an asymmetric subscription). */
  requestBody: string | null;
  nextRetryAt: string | null;
  createdAt: string;
  deliveredAt: string | null;
  /**
   * The `X-AGLedger-Idempotency-Key` header sent: the event id, the same on
   * every attempt of one event, and the delivery id on a `webhook.test` ping.
   * Null on an attempt refused before a request was built.
   */
  idempotencyKey?: string | null;
  /**
   * The RFC 9421 `Signature-Input` header sent with an asymmetric delivery,
   * verbatim. With `requestBody`, `idempotencyKey` and `signature` it rebuilds
   * the signature base. Null on an hmac delivery and on an attempt refused
   * before a request was built.
   */
  signatureInput?: string | null;
}

export interface WebhookTestResult {
  statusCode: number;
  body: string;
  durationMs: number;
  success: boolean;
  deliveryId: string;
  nextSteps?: NextStep[];
}


/** Parameters for `GET /v1/agents/{agentId}/drift`. */
export interface GetAgentDriftParams {
  /** Window length in days, 1 to 365. Default 7. */
  window?: number;
  /** Narrow `byType` to one type. `overall` is unaffected. */
  type?: string;
}

/** Parameters for `GET /v1/agents/drift`. */
export interface ListFleetDriftParams extends CursorListParams {
  /** Window length in days, 1 to 365. Default 7. */
  window?: number;
}

/** The two windows a drift reading was computed over. */
export interface DriftWindow {
  days: number;
  currentFrom: string;
  currentTo: string;
  baselineFrom: string;
  baselineTo: string;
}

/** Counts of what an agent did inside one window. */
export interface DriftBucket {
  from: string;
  to: string;
  /**
   * Records created in the window with this agent as the acting party: named
   * as performer, or as principal when no performer is named.
   */
  records: number;
  /** Completions this agent submitted that passed structural validation. */
  completions: number;
  /**
   * Gate verdicts rendered on this agent's records: the final verdict on each
   * completion, so a principal-gated record counts the principal's verdict and
   * not the Server's structural pass before it. Zero for a notarize-only agent.
   */
  verdicts: number;
  accepted: number;
  rejected: number;
  /** Disputes resolved OVERTURNED in the window on this agent's records. */
  overturned: number;
  /** `accepted / verdicts`. Null when the window holds no verdict. */
  acceptanceRate: number | null;
  /**
   * Median milliseconds from record activation to completion submitted. A
   * resubmission after a revision request measures from the original
   * activation. Null when the window holds no completion.
   */
  medianCompletionMs: number | null;
}

/**
 * `current` minus `baseline`, field by field. The sign says the direction;
 * nothing here says whether a direction is good. Null where either side is.
 */
export interface DriftChange {
  records: number;
  completions: number;
  verdicts: number;
  overturned: number;
  acceptanceRate: number | null;
  medianCompletionMs: number | null;
}

/** One series: the current window, the window before it, and the difference. */
export interface DriftSeries {
  current: DriftBucket;
  baseline: DriftBucket;
  change: DriftChange;
}

/** Drift for one agent, overall and per type. */
export interface AgentDrift {
  agentId: string;
  window: DriftWindow;
  overall: DriftSeries;
  /**
   * One entry per type the agent touched in either window. Always the
   * complete set; this listing does not page.
   */
  byType: Array<DriftSeries & { type: string }>;
}

/** One agent's roll-up row in the org-wide fleet listing. */
export interface FleetDriftRow extends DriftSeries {
  agentId: string;
  displayName: string;
}

/** A page of {@link FleetDriftRow}, with the window every row was computed over. */
export interface FleetDriftPage extends Page<FleetDriftRow> {
  window: DriftWindow;
}

/** Filters for `GET /v1/agents/{agentId}/history`. */
export interface AgentHistoryParams extends CursorListParams {
  /** Filter by type. */
  type?: string;
  /** Filter by gate verdict. */
  outcome?: Verdict;
  /** Records created on or after this instant (ISO-8601). */
  from?: string;
  /** Records created on or before this instant (ISO-8601). */
  to?: string;
}

/** One record in an agent's history. */
export interface AgentHistoryEntry {
  recordId: string;
  type: string;
  /** Record status at the time of the read. */
  status: RecordStatus;
  /**
   * The structural role this agent held on the record: `performer` it was
   * assigned the work, `principal` it registered the work, `both` it is on both
   * sides. An agent-created notarize record defaults its performer to its
   * principal, so `both` is the ordinary case. Same vocabulary as `role` on
   * `records.list()`, plus `both` for the overlap a filter does not need to name.
   */
  role: 'performer' | 'principal' | 'both';
  /** Gate verdict: `accept`, `reject`, or `PENDING` when none has been rendered. */
  outcome: string;
  createdAt: string;
  completedAt?: string | null;
}

/** A single counterparty-pair row in {@link VerdictStatistics}. */
export interface VerdictStatisticsRow {
  /** Performer in the pair (present on `asPrincipal` rows). */
  performerAgentId?: string;
  /** Principal in the pair (present on `asPerformer` rows). */
  principalAgentId?: string;
  /** Count of transitions into FULFILLED (accept verdict) for this pair. */
  verdictAcceptCount: number;
  /** Count of transitions into VERDICT_REJECTED (reject verdict) for this pair. */
  verdictRejectCount: number;
  /** Count of CANCELLED_IN_PROGRESS terminations after at least one completion was submitted. */
  cancelAfterCompletionCount: number;
  /** When the first counted event occurred for this pair. */
  firstEventAt: string;
  /** When the most recent counted event occurred for this pair. */
  lastEventAt: string;
}

/**
 * Own verdict-distribution counters from `/v1/records/me/verdict-statistics`,
 * decomposed by the calling agent's structural role on each counterparty pair.
 */
export interface VerdictStatistics {
  /** The calling agent. */
  agentId: string;
  /** Counters for pairs where the calling agent acted as principal (rows keyed by performer). */
  asPrincipal: { data: VerdictStatisticsRow[]; total: number };
  /** Counters for pairs where the calling agent acted as performer (rows keyed by principal). */
  asPerformer: { data: VerdictStatisticsRow[]; total: number };
}


/**
 * Event types queryable on `GET /v1/events` via {@link ListEventsParams.eventType}.
 *
 * A deliberate superset of {@link WebhookEventType}, by four members: the two
 * replay-only types (`record.released`, `dispute.evidence_window_closed`) and
 * the two Server-internal failure events (`system.cascading_gate_enqueue_failed`,
 * `system.verification_enqueue_failed`). There is no `*` member, because the
 * wildcard is a subscription filter and not a type any event carries. The enum
 * is closed on the Server: a type it does not list is a 400 carrying
 * `allowedValues`. The union accepts any string so a type a newer Server adds
 * is not a compile break.
 *
 * API 2.0 removed `record.settled` (query `record.fulfilled`, the type it was
 * an alias for, or `signal.emitted` for every settlement-signal variant),
 * `dispute.escalated` and `record.proposal_counter_proposed`.
 */
export type EventType =
  | 'agent.reference_added'
  | 'cascading.gate.complete'
  | 'dispute.evidence_window_closed'
  | 'dispute.opened'
  | 'dispute.resolved'
  | 'dispute.withdrawn'
  | 'federation.dispute'
  | 'federation.record.state_changed'
  | 'federation.settlement.signal'
  | 'record.activated'
  | 'record.ai_impact_assessment_filed'
  | 'record.cancelled'
  | 'record.completion_invalid'
  | 'record.completion_submitted'
  | 'record.compliance_attestation_filed'
  | 'record.created'
  | 'record.declined'
  | 'record.delegated'
  | 'record.expired'
  | 'record.failed'
  | 'record.federation_activated'
  | 'record.federation_cancelled'
  | 'record.federation_declined'
  | 'record.federation_expired'
  | 'record.federation_failed'
  | 'record.federation_fulfilled'
  | 'record.federation_proposal_rejected'
  | 'record.federation_recorded'
  | 'record.federation_remediated'
  | 'record.fulfilled'
  | 'record.gate_complete'
  | 'record.gate_held'
  | 'record.performer_responded'
  | 'record.proposal_accepted'
  | 'record.proposal_rejected'
  | 'record.proposed'
  | 'record.recorded'
  | 'record.reference_added'
  | 'record.registered'
  | 'record.released'
  | 'record.revision_requested'
  | 'signal.emitted'
  | 'signal.received'
  | 'system.cascading_gate_enqueue_failed'
  | 'system.verification_enqueue_failed'
  | 'record.permit_requested'
  | 'record.permit_approved'
  | 'record.permit_denied'
  | 'record.permit_revoked'
  | 'record.permit_redeemed'
  | (string & {});

/** Query parameters for the global event listing (`GET /v1/events`). */
export interface ListEventsParams extends CursorListParams {
  /** ISO timestamp: events created at or after this instant (inclusive). Required. */
  since: string;
  /**
   * ISO timestamp: events created strictly before this instant (exclusive).
   * Pair it with `since` to close the window and make the page reproducible;
   * consecutive windows compose without overlap when the next `since` equals
   * the previous `until`.
   */
  until?: string;
  /** Only events attached to this record (UUID). */
  recordId?: string;
  /**
   * Only events of this type. The `/v1/events` enum is a superset of the
   * subscribable {@link WebhookEventType} set, so `record.released` and
   * `dispute.evidence_window_closed` are queryable here.
   */
  eventType?: EventType;
  /** Sort order by creation time (default: `asc`). */
  order?: 'asc' | 'desc';
}

/** A page of {@link AgledgerEvent}s from `GET /v1/events`. */
export interface EventPage extends Page<AgledgerEvent> {
  /**
   * The exclusive upper bound this walk serves: the earlier of `until` and the
   * instant below which every event has committed, fixed on the first page.
   * Send it as the next window's `since` so consecutive windows neither
   * overlap nor skip.
   */
  visibleBefore?: string;
}

export interface AgledgerEvent {
  id: string;
  /** Event type (e.g. `record.created`). Wire field is `type`, not `eventType`. */
  type: string;
  recordId: string | null;
  agentId: string | null;
  /** Event-specific payload. Wire field is `data`, not `payload`. */
  data: Record<string, unknown>;
  createdAt: string;
}


export interface ComplianceExport {
  exportId: string;
  /** Always `ready`: the export is assembled synchronously at create time, so there is nothing to poll. */
  status: 'ready';
  /** The format this export was created in, which `downloadUrl` serves. */
  format?: 'csv' | 'json' | 'html';
  downloadUrl?: string;
  createdAt?: string;
  expiresAt?: string;
  /**
   * Rows in the export. Capped at 10000, newest first. Read `truncated`
   * before treating this as the size of the match set.
   */
  recordCount?: number;
  /**
   * True when the filters matched more than the 10000-row export cap. The
   * export holds the newest matching rows, at most 10000: it ends at a
   * millisecond boundary, so it holds fewer when rows at the cap share a
   * millisecond. To fetch the rest, re-run the export with the same filters
   * and `filters.to` set to {@link resumeTo}, window by window, until an export
   * comes back with `truncated: false`.
   *
   * On a download, the same answer rides the `X-AGLedger-Export-Truncated`
   * response header, which is the only carrier for a `csv` download: the body
   * is raw rows, and a notice line would corrupt the parse.
   */
  truncated?: boolean;
  /**
   * Present only when `truncated`. The inclusive `filters.to` for the next
   * window, at microsecond precision: re-run with the same filters and
   * `filters.to` set to this value, copied verbatim, and that export holds
   * exactly the matching records this one left out, with none repeated. Every
   * record this export holds is in a later millisecond than every record it
   * left out, so the bound falls between them.
   *
   * Absent when more than 10000 matching records share the millisecond of the
   * oldest one, which no time window can split; narrow by
   * `filters.contractTypes`, `filters.ref` or `filters.recordIds` then. On
   * `getExportStatus()` it is read back from the export's oldest `createdAt`,
   * so it is also absent there when the export did not carry `createdAt` or
   * every row it holds shares one millisecond; the create response carries it
   * in the first case.
   */
  resumeTo?: string;
  /**
   * Present when the window had no `filters.to`, or one at or past this instant.
   * The export reads only records created before it, the point below which every
   * record was already committed. It is the inclusive `filters.from` for the next
   * incremental export: copy it verbatim and that export starts with the first
   * record this one did not read, with none repeated and none skipped.
   */
  nextFrom?: string;
  /**
   * Total rows the filters matched at creation time, before the cap. Equals
   * `recordCount` unless `truncated`. Header twin on a download:
   * `X-AGLedger-Export-Total-Records`.
   */
  totalRecords?: number;
  /**
   * The read-transparency batch this export left, one manifest and one leaf
   * per exported record on the org whose records were read, under one
   * `exportBatchId`. Read it back with `audit.listOrgReads()`; `queryHash` is
   * the SHA-256 of the canonical filter set, so the same filters leave the
   * same hash.
   */
  bulkExport?: {
    exportBatchId: string;
    manifestId: string;
    recordCount: number;
    queryHash: string;
  };
  /**
   * On the create response only: whole seconds by which this export's
   * visibility ceiling stopped short of the moment it was built, because a
   * transaction open on the Server database had not committed yet. Also the
   * `X-AGLedger-Stream-Holdback-Seconds` header. 0 reads right up to the build.
   */
  holdbackSeconds?: number;
  /** On the create response only: the session that held the ceiling back. Null when `holdbackSeconds` is 0. */
  heldBy?: HeldBy | null;
  /** Suggested next API calls. */
  nextSteps?: NextStep[];
}

export interface ExportComplianceParams {
  /**
   * `csv` / `json` are SIEM-ingest shapes; `html` renders an inspector-ready
   * report (narrative + per-record table + /attestation URLs) sized for EU AI
   * Act Article 12 inspector audits.
   */
  format: 'csv' | 'json' | 'html';
  filters?: {
    orgId?: string;
    from?: string;
    to?: string;
    contractTypes?: string[];
    /**
     * Scope the export to the records tagged with this entity reference. At
     * least one of `system`, `refType` and `refId`; a partial reference
     * matches on the sub-fields supplied.
     */
    ref?: { system?: string; refType?: string; refId?: string };
    /** Explicit record ids to export (up to 1000), for records that carry no reference tag. Org scope still applies. */
    recordIds?: string[];
    /**
     * Scope to one delegation tree: the root and its descendants held on this
     * Server and, under a root projected from a federation peer, the records
     * that peer projected under it. Records
     * in sibling trees joined only by a shared reference are outside it, so
     * use `ref` for a pack that spans actors.
     */
    rootRecordId?: string;
  };
  /**
   * Optional column selection. Omit for the default rich row (~24 accountability
   * fields, including the EU AI Act `assessment*` and `complianceAttestation*`
   * columns). Pass to thin the export for SIEM or widen it for regulator packets
   * (e.g. `criteria`, `complianceAttestations`, `chainIntegrity`). Unknown names
   * 400 with the allowed set in the response body. Max 64.
   */
  fields?: string[];
  /**
   * Inline cryptographic evidence into the packet so a regulator can verify each
   * claim offline without calling back to the API. Currently the only
   * value is `signed-statements` (embeds each record's full COSE_Sign1 chain plus a
   * `verification` block); omit for a reference-only export.
   */
  embed?: string[];
}

export interface AiImpactAssessment {
  id: string;
  recordId: string;
  /** The formally-assessed tier; always one of the four tiers (never `unclassified`). */
  riskLevel: EuAiActRiskTier;
  domain: EuAiActDomain;
  humanOversight?: Record<string, unknown>;
  testingResults?: Record<string, unknown>;
  createdAt: string;
  /** Org-admin cross-party reads only: the chain entry this read appended. */
  recordRead?: RecordReadCompletion;
  /** Suggested next API calls, on create. */
  nextSteps?: NextStep[];
}

export interface CreateAiImpactAssessmentParams {
  riskLevel: EuAiActRiskTier;
  domain: EuAiActDomain;
  humanOversight?: Record<string, unknown>;
  testingResults?: Record<string, unknown>;
}



export type ComplianceRecordType = 'workplace_notification' | 'affected_persons' | 'input_data_quality' | 'fundamental_rights_impact_assessment' | (string & {});

export interface ComplianceRecord {
  id: string;
  recordId: string;
  orgId: string;
  recordType: ComplianceRecordType;
  attestation: Record<string, unknown>;
  attestedBy: string;
  attestedAt: string;
  createdAt: string;
  /** Org-admin cross-party reads only: the chain entry this read appended. */
  recordRead?: RecordReadCompletion;
  /** Suggested next API calls, on create. */
  nextSteps?: NextStep[];
}

export interface CreateComplianceRecordParams {
  recordType: ComplianceRecordType;
  attestation: Record<string, unknown>;
  attestedBy: string;
  attestedAt?: string;
}


export interface AuditExportEntry {
  /** Per-record monotonic chain position (1-indexed). */
  chainPosition?: number;
  /** When the entry was appended. */
  createdAt?: string;
  recordId?: string;
  /** API-key id of the credential that performed this state-change. */
  actorId?: string | null;
  actorRole?: 'admin' | 'agent' | 'platform' | null;
  /** Owner id of the API key, one of org id (admin), agent id (agent), or platform sentinel. */
  actorOwnerId?: string;
  /** Human-readable label for the actor owner. Display PROJECTION, NOT signature-covered. */
  actorDisplayName?: string | null;
  /** Owner table discriminator; pairs with `actorOwnerId`. */
  actorOwnerType?: 'agent' | 'org' | 'platform' | null;
  /**
   * OIDC issuer URI when the request authenticated via an admin OIDC bearer.
   * NULL on API-key paths. Paired with `actorOidcSub`. The same
   * identity is signature-covered inside `predicate.on_behalf_of.oidc`; an
   * offline verifier cross-checks them via `@agledger/sdk/verify`.
   */
  actorOidcIss?: string | null;
  /** OIDC subject (stable user id at the IdP), paired with `actorOidcIss`. */
  actorOidcSub?: string | null;
  /**
   * `true` iff the Server synthesized `actorOidcIss/Sub` (admin OIDC / WIF
   * path) rather than them riding in a delegated `on_behalf_of` claim. Input
   * for the offline verifier's OIDC-actor cross-check; without it that check
   * stays `skipped_no_input`. Servers from v0.26.x.
   */
  actorOidcSynthesized?: boolean;
  entryType: string;
  /**
   * Auditor-readable label for `entryType` (e.g. RECORD_STATE_CHANGE →
   * "Record state transitioned"). Display PROJECTION, NOT signature-covered;
   * the canonical machine-readable name stays in `entryType`. Replaced the
   * pre-launch `description` placeholder (Server v0.26.x+).
   */
  humanReadableLabel?: string;
  payload: Record<string, unknown>;
  /**
   * Present only when the export was fetched with `?evidence=true`: the
   * completion evidence body on a COMPLETION_SUBMITTED entry, or the filed
   * payload on a DISPUTE_EVIDENCE entry. UNSIGNED projection, bound to the
   * chain by hash only: SHA-256 over the RFC 8785 (JCS) canonicalization of
   * this object is `payload.evidenceHash` (completion) or `payload.payloadHash`
   * (dispute evidence), which `verifyExport` checks. Encrypted-mode records
   * inline the stored ciphertext envelope; their `evidenceHash` is
   * client-supplied over the cleartext.
   */
  evidence?: Record<string, unknown>;
  integrity: {
    /** sha256 of the canonical COSE_Sign1 envelope bytes (chain linkage value). */
    payloadHash: string;
    previousHash: string | null;
    /**
     * Base64-encoded canonical COSE_Sign1 (RFC 9052, tag 18) envelope
     * over an in-toto v1 Statement payload. Feed to `@agledger/sdk/verify` with
     * the matching `signingKeyId` public key for cryptographic verification.
     */
    coseSign1: string;
    signingKeyId: string | null;
    /** Server-side per-entry validity at export time. Cross-checked offline. */
    valid: boolean;
    /**
     * Optional base64-encoded SCITT Receipt (COSE_Sign1 per
     * draft-ietf-cose-merkle-tree-proofs-18) for this leaf. Present only when
     * `?receipts=true` AND the Server has a signing key configured. Carries the
     * per-record Merkle root signed at issuance + an RFC 9162 inclusion proof
     * at unprotected label 396.
     */
    receipt?: string;
    /** The entry's inclusion proof in a signed batch head, on an entry written under the batched signing cadence once a head covers it. */
    batch?: AuditEntryBatchProof;
    /** Whether the content row this entry signs a hash of still matches it. */
    contentBinding?: AuditEntryContentBinding;
    /** Whether this entry's signed `schemaRef` still matches the registration it names. */
    schemaBinding?: RecordSchemaBinding;
  };
}

/** Per-entry content binding on an audit export (`unbound`: the entry signs no content hash). */
export type AuditEntryContentBinding =
  | 'content_field_drift'
  | 'content_hash_mismatch'
  | 'content_row_missing'
  | 'content_row_record_mismatch'
  | 'not_checked'
  | 'unbound'
  | 'verified';

/**
 * Per-entry signature coverage discriminator surfaced on the export envelope.
 * A green `chainIntegrity: true` does NOT imply every entry was cryptographically
 * signed; read this to tell hash-chain-only from hash-chain-and-signatures apart.
 */
export interface AuditSignatureCoverage {
  /** Entries a signature attests: signed as written, or under the batched cadence covered by a signed batch head. */
  signed: number;
  /**
   * Entries with signing_key_id IS NULL. Only entries written before the
   * install registered its first signing key count here; an unsigned entry
   * after that is the `signature_missing` break.
   */
  unsigned: number;
  /** Entries the batched signing cadence wrote that no batch head covers yet. Zero under the per-entry cadence. */
  pendingBatch: number;
  /** `signed + unsigned + pendingBatch`. */
  total: number;
}

/**
 * An audit export entry's inclusion proof in a signed batch head, present on an
 * entry written under the batched signing cadence once a head covers it. The
 * entry's protected header carries the batch marker and its signature is
 * empty; this proof binds it to a head in `exportMetadata.batchHeads`. A
 * batched entry without it has no head yet, and is pending, not verified.
 */
export interface AuditEntryBatchProof {
  batchId: string;
  leafIndex: number;
  treeSize: number;
  /** Sibling hashes, leaf to root, lowercase hex (RFC 9162 section 2.1.3.2). */
  auditPath: string[];
}

/**
 * A signed batch head an export's entries name. `coseSign1` (base64, cty
 * `application/vnd.agledger.batch-head+cbor`) signs the RFC 9162 Merkle root
 * of the batch's leaves; verify it under the key `signingKeyId` names, inside
 * its window at `createdAt`.
 */
export interface VaultBatchHead {
  id: string;
  signingKeyId: string;
  coseSign1: string;
  createdAt: string;
}

/**
 * A history seal: one ML-DSA signature over an RFC 9162 Merkle root of every
 * chain's tip, written when a vault key of another algorithm (Ed25519, ES256 or
 * ES384) is retired by a process signing with ML-DSA, so the entries such keys
 * signed stay bound to a post-quantum signature. One seal per retired key.
 *
 * `coseSign1` (base64, cty `application/vnd.agledger.history-seal+cbor`) is
 * the signed head; verify it under the key `signingKeyId` names. The seal and
 * the closure statement the same retirement signed name each other.
 */
export interface VaultHistorySeal {
  id: string;
  /** The key whose retirement wrote this seal. */
  retiredKeyId: string;
  /** The ML-DSA key that signed the head, and the closure statement that names this seal. */
  signingKeyId: string;
  /** Chains sealed: one leaf per chain. */
  treeSize: number;
  /** The signed Merkle root, lowercase hex. */
  rootHash: string;
  coseSign1: string;
  /** The instant the seal was written, held against the signing key's window. */
  createdAt: string;
}

/** The leaf a history seal holds for one chain: that chain's tip at the retirement. */
export interface VaultHistorySealLeaf {
  /** A record id, the platform-ops sentinel `00000000-0000-0000-0000-000000000000`, or a schema chain's derived key. */
  chainKey: string;
  chainPosition: number;
  /** The sealed tip's `payloadHash`. */
  entryHash: string;
}

/**
 * A history seal as an audit export carries it, with the exported chain's
 * proof. `proof` is null when the seal holds no leaf for the chain, which is
 * every chain created after it.
 */
export interface AuditExportHistorySeal extends VaultHistorySeal {
  proof: {
    leaf: VaultHistorySealLeaf;
    leafIndex: number;
    /** Sibling hashes, leaf to root, lowercase hex. */
    auditPath: string[];
  } | null;
}

/** `compliance.listHistorySeals()`: every history seal the Server holds. */
export interface VaultHistorySealList {
  data: VaultHistorySeal[];
  total: number;
}

/**
 * `compliance.getHistorySealProof()`: one chain's tip as a leaf of a history
 * seal's signed root. Fold `auditPath` per RFC 9162 section 2.1.3.2 with
 * `leafIndex` and `treeSize`, compare with `rootHash`, and check `rootHash` is
 * the root the seal's signed head carries.
 */
export interface VaultHistorySealProof {
  sealId: string;
  treeSize: number;
  leafIndex: number;
  leaf: VaultHistorySealLeaf;
  /** Sibling hashes, leaf to root, lowercase hex. */
  auditPath: string[];
  rootHash: string;
}

/**
 * Why a Record's hash chain failed verification (top-level reason code).
 * The `cert_*` / `agent_signature_invalid` modes were added with OIDC
 * ephemeral-cert actor binding (API v0.25.x).
 */
export type AuditChainIntegrityReason = AuditChainIntegrityReasonCode | null;

/** The non-null members of {@link AuditChainIntegrityReason}. */
export type AuditChainIntegrityReasonCode =
  | 'chain_broken_at'
  /**
   * The record exists but its chain holds no entries. Every creation path
   * appends an entry in the same transaction as the record, so an empty chain
   * is every entry gone, not a record that was never chained. Reported rather
   * than passed as a trivially valid chain.
   */
  | 'audit_vault_empty'
  | 'audit_vault_row_missing_for_checkpoint'
  | 'checkpoint_hash_mismatch'
  /**
   * A checkpoint's own COSE_Sign1 signature did not verify against its
   * resolved key (`checkpoint_signature_invalid`); the checkpoint names a key
   * the registry cannot resolve (`checkpoint_key_unknown`); or its signed
   * claims do not match the checkpoint row they cover
   * (`checkpoint_claim_mismatch`). The entry chain can be intact while its
   * anchoring is not, so these are reported apart from the entry-level codes.
   */
  | 'checkpoint_signature_invalid'
  | 'checkpoint_key_unknown'
  | 'checkpoint_claim_mismatch'
  /**
   * The checkpoint names a key the registry holds but no signed key statement
   * anchors. Same meaning as `signing_key_unanchored`, applied to the
   * checkpoint that anchors the chain.
   */
  | 'checkpoint_key_unanchored'
  /**
   * The checkpoint's signature verifies, but the database wrote it after the
   * `retiredAt` (`checkpoint_key_expired`) or before the `activatedAt`
   * (`checkpoint_key_not_yet_active`) published for the key that signed it.
   * Same window rule as `key_expired` / `key_not_yet_active`, applied to the
   * checkpoint that anchors the chain.
   */
  | 'checkpoint_key_expired'
  | 'checkpoint_key_not_yet_active'
  /**
   * More than 1000 checkpoints that a `VAULT_DISTRUSTED_KEYS` entry accounts
   * for sit above the newest checkpoint of the chain it does not account for,
   * so the chain is reported rather than judged against what lies past them.
   */
  | 'checkpoint_accounted_run_exceeded'
  | 'payload_drift'
  | 'oidc_actor_drift'
  | 'cert_actor_drift'
  | 'cert_expired'
  | 'cert_missing'
  /**
   * The certificate's recorded expiry no longer matches the instant sealed in
   * `predicate.on_behalf_of.cert.expires_at` (API 1.8.0). That value is fixed
   * at issuance, so a divergence means the stored record was altered.
   */
  | 'cert_window_drift'
  | 'agent_signature_invalid'
  // API v1.3.2: the vault fails closed on per-entry signature
  // verification. `signature_invalid` = a COSE_Sign1 signature did not verify
  // against its resolved key; `signing_key_unknown` = the entry names a
  // signing_key_id the key registry cannot resolve; `signing_key_drift` = the
  // key recorded alongside the entry differs from the signature-covered kid
  // in the entry's protected header.
  | 'signature_invalid'
  | 'signing_key_unknown'
  | 'signing_key_drift'
  /**
   * The entry is unsigned where this install cannot have written an unsigned
   * entry: after a signed entry in the same chain, or at or after the earliest
   * `activated_at` in the key registry. Unsigned entries from before the
   * install's first key are reduced signature coverage, not this break.
   */
  | 'signature_missing'
  /**
   * A checkpoint written at or after the install's first key activation
   * carries no signature. Same rule as `signature_missing`, applied to the
   * checkpoint that anchors the chain.
   */
  | 'checkpoint_unsigned'
  /**
   * The entry falls outside its signing key's published window, or the key was
   * never published: signed after `retiredAt` (`key_expired`), stamped before
   * `activatedAt` (`key_not_yet_active`), or resolved to a key absent from
   * `/v1/verification-keys` (`signing_key_unpublished`). The signature itself
   * may be good; what fails is the key's right to have signed then.
   */
  | 'key_expired'
  | 'key_not_yet_active'
  | 'signing_key_unpublished'
  /**
   * The registry holds a row for the entry's key, and no signed key statement
   * links it to a key this Server trusts from outside the database (the key a
   * process signs with, its predecessor, or a configured trust anchor). A key
   * row and entries signed by it can be written by anything that can write the
   * database; the statement cannot. An offline verifier reports
   * `CHAIN_SIGNING_KEY_UNANCHORED`.
   */
  | 'signing_key_unanchored'
  /**
   * The entry is signed under a COSE algorithm this Server build cannot verify.
   * Not a tamper signal: the chain may be intact and simply need a newer
   * verifier. Check `minVerifierVersion` on the key in `/v1/verification-keys`.
   */
  | 'unsupported_algorithm'
  /**
   * The entry was signed by a key the operator listed as distrusted on the Server
   * (its `VAULT_DISTRUSTED_KEYS` setting) before a key this Server trusts retired it. The distrust entry and that
   * retirement account for it, so a vault scan lists it under
   * `distrustedEntries` rather than as a break; it is never verified, so the
   * export still fails.
   */
  | 'signing_key_distrusted'
  /**
   * Every entry verified, and the signing-key material the export carries does
   * not verify as a set, so every offline verifier fails the export. A vault
   * scan's `keyRegistry` block names each finding and its remedy.
   */
  | 'signing_key_material_invalid'
  /**
   * The batched signing cadence: an entry carrying the batch marker has an
   * empty signature and is attested by a signed batch head. No head covers it
   * past the grace period (`batch_unattested`); the batch leaf at its chain
   * position carries another hash (`batch_leaf_mismatch`); or the head
   * covering it does not verify, by its signature, its key's anchoring or
   * window, or its leaves against its root (`batch_head_invalid`).
   */
  | 'batch_head_invalid'
  | 'batch_leaf_mismatch'
  | 'batch_unattested'
  /**
   * Content-binding failures: an entry that signs a content hash for a row (an
   * AI impact assessment or compliance record) whose row is gone
   * (`content_row_missing`), has no signed entry (`content_row_unsigned`),
   * belongs to another Record (`content_row_record_mismatch`), hashes
   * differently (`content_hash_mismatch`) or differs in the fields
   * `driftFields` names (`content_field_drift`); and a signed `schemaRef` the
   * registration no longer matches (`schema_ref_drift`).
   */
  | 'content_field_drift'
  | 'content_hash_mismatch'
  | 'content_row_missing'
  | 'content_row_record_mismatch'
  | 'content_row_unsigned'
  | 'schema_ref_drift'
  | 'actor_drift';

/** Specific failure mode inside `chainIntegrityDetail`. */
export type AuditChainFailure = AuditChainFailureCode | null;

/** The non-null members of {@link AuditChainFailure}. */
export type AuditChainFailureCode =
  | 'previous_hash_mismatch'
  | 'payload_hash_mismatch'
  | 'checkpoint_anchor_mismatch'
  | 'audit_vault_truncated'
  | 'payload_drift'
  | 'oidc_actor_drift'
  | 'cert_actor_drift'
  | 'cert_expired'
  | 'cert_missing'
  /** See {@link AuditChainIntegrityReasonCode}. */
  | 'cert_window_drift'
  | 'agent_signature_invalid'
  /**
   * Per-entry signature failures. These can appear in `chainIntegrityDetail.failure`.
   * Same meanings as on
   * {@link AuditChainIntegrityReason}.
   */
  | 'signature_invalid'
  | 'signing_key_unknown'
  | 'signing_key_drift'
  /** See {@link AuditChainIntegrityReasonCode}. */
  | 'signature_missing'
  /** See {@link AuditChainIntegrityReasonCode}: same key-window meanings. */
  | 'key_expired'
  | 'key_not_yet_active'
  | 'signing_key_unpublished'
  /** See {@link AuditChainIntegrityReasonCode}. */
  | 'signing_key_unanchored'
  | 'unsupported_algorithm'
  /** See {@link AuditChainIntegrityReasonCode}. */
  | 'signing_key_distrusted'
  /** See {@link AuditChainIntegrityReasonCode}: the batched signing cadence. */
  | 'batch_head_invalid'
  | 'batch_leaf_mismatch'
  | 'batch_unattested'
  /**
   * Content-binding failures: an entry that signs a content hash for a row (an
   * AI impact assessment or compliance record) whose row is gone
   * (`content_row_missing`), has no signed entry (`content_row_unsigned`),
   * belongs to another Record (`content_row_record_mismatch`), hashes
   * differently (`content_hash_mismatch`) or differs in the fields
   * `driftFields` names (`content_field_drift`); and a signed `schemaRef` the
   * registration no longer matches (`schema_ref_drift`).
   */
  | 'content_field_drift'
  | 'content_hash_mismatch'
  | 'content_row_missing'
  | 'content_row_record_mismatch'
  | 'content_row_unsigned'
  | 'schema_ref_drift'
  | 'actor_drift';

export interface AuditChainIntegrityDetail {
  brokenAtPosition: number | null;
  brokenAtEntryId: string | null;
  expectedPreviousHash: string | null;
  actualPreviousHash: string | null;
  expectedPayloadHash: string | null;
  actualPayloadHash: string | null;
  failure: AuditChainFailure;
  /** On a content-binding failure: the row's id, or null when the row is missing. */
  contentRowId?: string | null;
  /** On a content-binding failure: which kind of content row the entry names. */
  contentRowKind?: 'ai_impact_assessment' | 'compliance_record';
  /** On a content-binding failure: the Record the content row belongs to. */
  contentRowRecordId?: string;
  /** On `content_field_drift`: the fields of the row that differ from the signed content. */
  driftFields?: string[];
  /** On a content-binding failure: the content hash the entry signs. */
  signedContentHash?: string;
  /** On a content-binding failure: the hash the stored row hashes to, null when none is stored. */
  storedContentHash?: string | null;
}

/** Audit export envelope returned by GET /v1/records/{id}/audit-export. */
export interface RecordAuditExport {
  /** Mirrors `exportMetadata.recordId`. */
  recordId?: string;
  /** Mirrors `exportMetadata.chainIntegrity`. */
  chainIntegrity?: boolean;
  chainIntegrityReason?: AuditChainIntegrityReason;
  chainIntegrityDetail?: AuditChainIntegrityDetail | null;
  signatureCoverage?: AuditSignatureCoverage;
  /**
   * Hash-chain + signature discriminator. `hash_chain_only` = chain valid,
   * zero entries signed (no signature to verify).
   * `hash_chain_partial_signatures` = chain valid + a subset signed; the
   * unsigned entries were written before the install registered its first
   * signing key (an unsigned entry after that, or after a signed entry in the
   * chain, is the `signature_missing` break instead). `hash_chain_and_signatures` = chain valid AND every entry
   * signed. `unverifiable_here` = chainIntegrity is false with reason
   * `unsupported_algorithm`: an entry is signed under an algorithm the
   * Server's host cannot compute (Ed25519 or ML-DSA history on a FIPS host),
   * nothing else is wrong, and the Server did not check that entry. Not a
   * tamper signal: verify the export offline on a host that computes the
   * algorithm. `invalid` = chainIntegrity is false for any other reason. Auditors should NOT conclude
   * "signature-verified" from chainIntegrity alone; read this.
   */
  integrityLevel?: 'hash_chain_only' | 'hash_chain_partial_signatures' | 'hash_chain_and_signatures' | 'unverifiable_here' | 'invalid';
  /** `2.0`: the COSE_Sign1 export format. */
  exportFormatVersion?: string;
  /** `RFC8949-CDE`: deterministic CBOR per RFC 8949 §4.2.1. */
  canonicalization?: string;
  signingPublicKey?: string | null;
  signingPublicKeys?: Record<string, string>;
  exportMetadata: {
    recordId: string;
    orgId: string | null;
    /** Record Type. */
    type: string;
    operatingMode?: 'cleartext' | 'encrypted';
    exportDate: string;
    totalEntries: number;
    /** Latest signed checkpoint position for this Record, or null if no checkpoint has been written yet. */
    expectedEntries?: number | null;
    chainIntegrity: boolean;
    chainIntegrityReason?: AuditChainIntegrityReason;
    chainIntegrityDetail?: AuditChainIntegrityDetail | null;
    signatureCoverage?: AuditSignatureCoverage;
    integrityLevel?: 'hash_chain_only' | 'hash_chain_partial_signatures' | 'hash_chain_and_signatures' | 'unverifiable_here' | 'invalid';
    /**
     * The schema reference the Record's creation entry signs, read from that
     * entry's envelope, never from the Record row. Null when the creation entry
     * signs none. A field the Server could not resolve is absent.
     */
    schemaRef?: { publisher?: string; type?: string; version?: string; manifestDigest?: string } | null;
    /** Whether the Record's signed `schemaRef` still matches the registration it names. */
    schemaBinding?: RecordSchemaBinding;
    /** The signed checkpoint and external anchor covering this chain, and how much of the chain they cover. */
    checkpointEvidence?: CheckpointEvidence;
    /** `2.0` since the COSE_Sign1 cutover. */
    exportFormatVersion: string;
    /** `RFC8949-CDE`: deterministic CBOR per RFC 8949 §4.2.1. */
    canonicalization: string;
    /** Active signing key at export time (SPKI DER base64). */
    signingPublicKey: string | null;
    /**
     * Map of keyId → SPKI DER base64 public key. Includes retired keys referenced
     * by entries in this export. Required for offline verification when keys
     * have rotated mid-trail.
     */
    signingPublicKeys?: Record<string, string>;
    /**
     * Map of keyId → activation/retirement window. Input for the offline
     * verifier's temporal key-validity check (`@agledger/sdk/verify`): an entry
     * written before its signing key's activation fails `CHAIN_KEY_NOT_YET_ACTIVE`,
     * and one written after retirement fails `CHAIN_KEY_EXPIRED`.
     * Additive since Server v0.26.x; older exports omit it and that check
     * stays `skipped_no_input`.
     */
    signingKeyWindows?: Record<
      string,
      {
        activatedAt: string;
        retiredAt: string | null;
        /** Present only when the Server's `VAULT_DISTRUSTED_KEYS` names this key: the
         * instant (RFC 3339 UTC) from which what the key signs counts for nothing.
         * When it is earlier than the signed retirement, `retiredAt` is this instant
         * (the window was cut by the distrust entry, not by a signed statement).
         * Absent on every key the setting does not name. */
        distrustedFrom?: string;
      }
    >;
    /**
     * Map of keyId → the signed statements that admit that key. Walk them from
     * a key you pinned out of band to decide which keys to trust; the windows
     * in `signingKeyWindows` are the values they sign. Only anchored keys
     * appear.
     */
    signingKeyStatements?: Record<string, SigningKeyStatement[]>;
    /**
     * `sha256:<hex>` of the SPKI of the key the exporting Server signs with, to
     * compare against a pin taken out of band. Never a substitute for one.
     */
    anchoredFrom?: string | null;
    /** The signed batch heads the entries' `integrity.batch` proofs name, each once. Present when the export holds batched entries. */
    batchHeads?: VaultBatchHead[];
    /** Every history seal the Server holds, each with this chain's proof. Present when the Server holds a seal. */
    historySeals?: AuditExportHistorySeal[];
  };
  entries: AuditExportEntry[];
  /** How to verify this export offline, step by step. */
  verificationGuide?: {
    summary: string;
    steps: string[];
    /** Fields in the export that no signature covers. */
    unsignedFields: string[];
    evidenceBinding: string;
    embeddedKeysHint: string;
    oobKeysHint: string;
    offlineVerifier: string;
  };
  /** Org-admin cross-party reads only: the chain entry this read appended. */
  recordRead?: RecordReadCompletion;
  nextSteps?: NextStep[];
}

/**
 * Which chain a checkpoint anchors (API v1.3.4).
 *
 * All three are the same signed-checkpoint construction over a different
 * chain. Only `record` is keyed by a real record id.
 */
export type VaultCheckpointChain = 'record' | 'schema' | 'admin';

/** A row from `GET /v1/audit-vault/checkpoints`: signed Merkle anchors. */
export interface VaultCheckpoint {
  id: string;
  /**
   * The uuid this checkpoint is keyed to. **Read `chain` before treating it
   * as a record id.** Only `chain: 'record'` rows point at a real record; on
   * `'schema'` and `'admin'` this is a derived key that resolves to no
   * record, and fetching it returns 404 by design.
   */
  recordId: string;
  /**
   * Which chain this row anchors. `record` is the per-record chain, `schema`
   * is an org's schema-registration chain (record-less), `admin` is the
   * platform-ops chain. Added in API v1.3.4; absent on older servers.
   */
  chain?: VaultCheckpointChain;
  chainPosition: number;
  /** sha256 of cose_sign1 envelope bytes. */
  payloadHash: string;
  /** Base64-encoded canonical COSE_Sign1 envelope (`vault-checkpoint` claim). */
  coseSign1: string;
  signingKeyId: string | null;
  createdAt: string;
}

/** Pagination + filter for vault checkpoints. */
export interface ListVaultCheckpointsParams {
  recordId?: string;
  cursor?: string;
  limit?: number;
}

/**
 * A page of vault checkpoints plus the sweep schedule the Server returns
 * alongside it. The schedule is what distinguishes "this install has not
 * checkpointed yet" from "checkpoints are missing", so it travels with the
 * page rather than requiring a second call.
 */
export interface VaultCheckpointPage extends Page<VaultCheckpoint> {
  checkpointing?: VaultCheckpointingSchedule;
}


/**
 * Where a SIEM stream poll starts. Pass `since` to open a walk or `cursor` to
 * continue one: exactly one of them, never both and never neither. The SDK
 * rejects either mistake before the request leaves the process, because the
 * endpoint 400s on both.
 */
export interface AuditStreamParams {
  /**
   * ISO timestamp: only events created strictly after this instant, compared at
   * microsecond resolution. Opens a walk. Omit it when resuming from `cursor`.
   */
  since?: string;
  /**
   * The previous response's {@link AuditStreamResult.cursor}, sent back
   * verbatim. Continues a walk exactly after the last row already handed over.
   *
   * Do not take this apart. It pairs a full-precision instant with a row id
   * because rows written in one transaction share a `created_at`, so a
   * time-only boundary cannot address a position inside that group and skips
   * every row sharing the newest instant.
   */
  cursor?: string;
  /** Max events to return per page (default: 100, max: 1000). */
  limit?: number;
  /** Response format: 'ocsf' (OCSF-mapped) or 'raw' (default: 'ocsf'). */
  format?: 'ocsf' | 'raw';
}

export interface AuditStreamResult {
  /** Parsed NDJSON events. Shape depends on format param. */
  events: Record<string, unknown>[];
  /**
   * Resume position after the last row on this page, as
   * `<RFC 3339 instant>_<uuid>`. Send it back verbatim as
   * {@link AuditStreamParams.cursor}. Null when the page is empty.
   */
  cursor: string | null;
  /**
   * Whether this page produced rows. On a cursor walk that is the only honest
   * local signal: a page shorter than `limit` is not the end of the stream,
   * because the Server holds back rows whose transaction has not committed.
   * A zero-row page means this poll is exhausted, not that the stream is.
   */
  hasMore: boolean;
  /**
   * Whole seconds by which this page stops short of now, because a transaction
   * open on the Server has not committed and rows stamped inside it are not yet
   * visible. `0` means the page runs up to the present; a large value means an
   * empty page is not evidence that nothing has happened. Null when the Server
   * sent no `X-AGLedger-Stream-Holdback-Seconds` header.
   */
  holdbackSeconds: number | null;
}


/**
 * Org-admin reads checkpoint (SCITT-style signed tree head). Wire fields: the
 * timestamp is `checkpointAt` (not `createdAt`) and the signed envelope is
 * `coseSign1Base64` (not `sthBytes`/`signature`).
 */
export interface OrgReadsCheckpoint {
  id: string;
  orgId: string;
  treeSize: number;
  rootHash: string;
  checkpointAt: string;
  logId?: string;
  /** Base64 of the canonical COSE_Sign1 (RFC 9052) envelope over the STH. */
  coseSign1Base64?: string;
  signingKeyId?: string | null;
  witnessSignature?: string | null;
  witnessKeyId?: string | null;
  witnessCosignedAt?: string | null;
  /** Suggested next API calls, on `cosign()`. */
  nextSteps?: NextStep[];
}

/**
 * Where the org-reads sweep schedule was read from.
 *
 * Named rather than inline so enum-member parity can see it: `parseUnions`
 * reads `export type X =` declarations, so a union spelled inside an interface
 * field is invisible to the guard that exists to catch enum drift.
 */
export type OrgReadsCheckpointingSource = 'worker' | 'config' | (string & {});

/**
 * When the org-reads checkpoint sweep runs, and when it last did.
 *
 * The sweep is time-driven, so an install that has logged qualifying reads
 * still returns an empty checkpoint list until the first run. Read this before
 * reporting checkpoints as missing.
 *
 * Distinct from {@link VaultCheckpointingSchedule}, which describes the
 * `/v1/audit-vault/checkpoints` sweep and carries `anchoringEnabled`. This
 * schedule has no anchoring posture.
 */
export interface OrgReadsCheckpointingSchedule {
  /** Schedule the Server runs the sweep on, as a cron expression in UTC. */
  cron: string;
  /** Cadence in minutes derived from `cron`. Null when the schedule is not a fixed interval. */
  intervalMinutes: number | null;
  /** ISO 8601 timestamp of the next scheduled sweep, or null. */
  nextRunAt: string | null;
  /** Newest checkpoint in the caller's org; null until the first sweep lands one. */
  lastCheckpointAt: string | null;
  /**
   * Leaves in the caller's org appended after the newest checkpoint. The next
   * sweep covers them. Absent on a Server that predates the field.
   */
  uncoveredLeaves?: number;
  /**
   * When the first leaf no checkpoint covers was written; null when
   * `uncoveredLeaves` is 0. A sweep covers every leaf written before it runs,
   * so an instant more than two intervals old means sweeps are not completing.
   * Absent on a Server that predates the field.
   */
  oldestUncoveredAt?: string | null;
  /** `worker` when the Server read the live schedule, `config` when it fell back to its configured default. */
  source: OrgReadsCheckpointingSource;
}

/**
 * A page of org-reads checkpoints plus the sweep schedule the Server returns
 * alongside it. The schedule always travels with the page, so an empty `data`
 * can be read against the cadence that produced it rather than requiring a
 * second call.
 */
export interface OrgReadsCheckpointPage extends Page<OrgReadsCheckpoint> {
  checkpointing: OrgReadsCheckpointingSchedule;
}

/**
 * One entry in the org's read-transparency log: a single qualifying cross-party
 * admin read. These rows are the Merkle leaves the signed checkpoints cover, so
 * an empty listing here is what separates "no qualifying reads have happened"
 * from "the sweep has not run yet".
 */
export interface OrgAdminRead {
  id: string;
  orgId: string;
  /** Position in the Merkle tree; the listing is ordered by it, oldest first. */
  leafIndex: number;
  /** sha256 hex of the row's COSE_Sign1 bytes: the leaf the checkpoints cover. */
  leafHash: string;
  recordId: string;
  /**
   * API key that performed the read. Null when the caller authenticated with an
   * OIDC bearer, which has no key: {@link callerOidc} names it then.
   */
  callerKeyId: string | null;
  /** The OIDC identity that performed the read, null for an API-key caller. */
  callerOidc?: { iss: string; sub: string } | null;
  /** The agent the reading key belongs to, when an agent read it (a permit's approver); null for any other reader. */
  callerAgentId?: string | null;
  filterApplied: string;
  /** `interactive`, `scheduled-job`, or `export-batch:<uuid>`. */
  readContext: string;
  exportBatchId: string | null;
  readAt: string;
}

/** Pagination for the org-reads checkpoint listing. Keyset only. */
export interface ListOrgReadsCheckpointsParams {
  /** 1..200, default 50. */
  limit?: number;
  /** `nextCursor` from the previous page, sent back with the same query parameters. */
  cursor?: string;
}

/** Pagination for the org-reads leaf listing (`GET /v1/audit/org-reads`). */
export interface ListOrgAdminReadsParams {
  /** 1..200, default 50. */
  limit?: number;
  /** Offset-based paging; ignored when `cursor` is set. */
  offset?: number;
  /** `nextCursor` from the previous page, sent back with the same query parameters. */
  cursor?: string;
}

/** Cosign payload for an org-reads checkpoint. */
export interface CosignCheckpointParams {
  /** Identifier for the witness key (verifier-supplied; e.g. fingerprint or DID). */
  witnessKeyId: string;
  /** Witness signature over the checkpoint's STH bytes. Format/algorithm is the customer's choice. */
  witnessSignature: string;
}

/**
 * Inclusion-proof response for a leaf within an org-reads checkpoint. Wire
 * fields: the audit path array is `path` (not `proof`); there is no
 * `checkpointId` on the response.
 */
export interface OrgReadsInclusionProof {
  leafIndex: number;
  leafHash: string;
  treeSize?: number;
  /** Sibling hashes from leaf up to the signed root. */
  path: string[];
  rootHash: string;
}

/**
 * SCITT Transparency Service configuration document
 * (`GET /.well-known/scitt-configuration`, unauthenticated). Mirrors the
 * SCRAPI discovery shape: endpoints and supported algorithms/policies.
 */
export interface ScittConfiguration {
  issuer?: string;
  registration_endpoint: string;
  resolution_endpoint: string;
  checkpoint_endpoint?: string;
  checkpoints_endpoint?: string;
  consistency_proof_endpoint?: string;
  jwks_uri: string;
  supported_signature_algorithms: string[];
  supported_registration_policies: string[];
  llms_txt?: string;
}

/**
 * A signed checkpoint (tree head) for the org's SCITT transparency log
 * (`GET /v1/scitt/checkpoint`). The signature covers the canonical
 * signature-input string, which is prefixed by `logId`.
 */
export interface ScittCheckpoint {
  treeSize: number;
  rootHex: string;
  logId: string;
  iat: number;
  kid: string;
  signature: string;
}


/** Vault scan job request body for `POST /v1/admin/vault/scan`. */
export interface StartVaultScanParams {
  /** Optional list of Record IDs to scan. Omit to scan all Records. */
  recordIds?: string[];
  /** Convenience: scan a single Record. Merged into recordIds if both are given. */
  recordId?: string;
}

/** Vault anchor verify request body. */
export interface VerifyVaultAnchorsParams {
  recordId: string;
  /** Specific chain position to verify (omit for latest 10). */
  chainPosition?: number;
}


/** Backfill source entry for `POST /v1/admin/records/import`. */
export interface BackfillRecord {
  principalAgentId: string;
  performerAgentId?: string | null;
  type: string;
  /**
   * Publisher label pinning which registration of `type` this item binds to.
   * Only needed when two publishers offer the same type in the org; that case
   * returns 422 `/problems/ambiguous-publisher` with the candidate list rather
   * than picking one, exactly as `POST /v1/records` does. The imported Record
   * binds to the registration named here, so it reads back with that
   * `publisher` and a `schemaUrl` scoped to it.
   */
  publisher?: string;
  contractVersion?: string;
  platform: string;
  platformRef?: string | null;
  criteria: Record<string, unknown>;
  /** Terminal status from the historical system. */
  terminalStatus:
    | 'FULFILLED'
    | 'REMEDIATED'
    | 'REJECTED'
    | 'RECORDED'
    | 'EXPIRED'
    | 'CANCELLED'
    | 'FAILED'
    | (string & {});
  createdAt: string;
  activatedAt?: string;
  /** Required when terminalStatus = 'FULFILLED'. */
  fulfilledAt?: string;
  metadata?: Record<string, unknown> | null;
}

export interface AdminImportRecordsParams {
  orgId: string;
  /** Free-form label identifying the source system. Recorded in every imported vault entry. */
  source: string;
  /** Up to 100 entries per batch. */
  records: BackfillRecord[];
}

/** One imported row, aligned 1:1 with the request `records[]`. */
export interface BackfillImportedRecord {
  /** Position in the request `records[]` array. */
  index: number;
  recordId: string;
  /** Vault chain position of the `BACKFILL_IMPORT` entry. */
  chainPosition: number;
  /** Violations this import was allowed past because the org configured the rule as advisory. */
  advisoryWarnings?: Array<{ rule?: string; message?: string; details?: Record<string, unknown> }>;
}

export interface AdminImportRecordsResult {
  /** Source label that was recorded in vault entries. */
  source: string;
  /** Number of Records imported. */
  count: number;
  /** One entry per imported Record, in request order. */
  imported: BackfillImportedRecord[];
  /** Suggested next API calls (e.g. spot-check audit export of the first imported Record). */
  nextSteps?: NextStep[];
}

/** Query parameters for `GET /v1/admin/records`. */
export interface QueryAdminRecordsParams extends CursorListParams {
  orgId?: string;
  /**
   * Strict enum server-side: a value outside it is a 400, not an empty page.
   */
  status?: RecordStatusFilter;
  type?: string;
  agentId?: string;
  sort?: 'createdAt' | 'updatedAt';
  order?: 'asc' | 'desc';
  from?: string;
  to?: string;
}

/**
 * One row of the platform-wide record listing (`GET /v1/admin/records`). A
 * summary, not a full {@link RecordRow}: fetch the Record by id for the rest.
 */
export interface AdminRecordSummary {
  id: string;
  orgId: string;
  /** Performer agent, or null on a Record with none. */
  agentId: string | null;
  principalAgentId: string;
  type: string;
  status: RecordStatus;
  operatingMode?: OperatingMode;
  /** Null on a notarize-only Record, a permit and a Record projected from a federation peer, as on `records.get(id)`. */
  gateMode?: GateMode | null;
  createdAt: string;
  updatedAt?: string;
}


export type { ApiKeyRole, KeyOwnerType } from './scopes.js';
import type { ApiKeyRole, KeyOwnerType, ScopeProfileName } from './scopes.js';

export interface AccountProfile {
  apiKeyId: string;
  role: ApiKeyRole;
  /**
   * Owner of the key. When `ownerType === 'agent'` this IS the agent id; when
   * it is `'org'` this is the org id. There is no separate `agentId` field:
   * `/v1/auth/me` returns no such field.
   */
  ownerId: string;
  ownerType: KeyOwnerType | (string & {});
  scopes: string[] | null;
  /** Org ID the key is scoped to, if any. */
  orgId?: string | null;
  name?: string | null;
  createdAt?: string | null;
  /** Expiry of this credential, or `null` when it does not expire. */
  expiresAt?: string | null;
  /** IP allowlist enforced on this key, or `null` when the key is unrestricted. */
  allowedIps?: string[] | null;
  /**
   * Credential class for this session. `ephemeral_cert` = OIDC-bound
   * short-lived signing cert (Mode 2); `oidc` = direct OIDC bearer (admin
   * Mode 1); `api_key` = long-lived `agl_` key.
   */
  authType?: 'api_key' | 'ephemeral_cert' | 'oidc';
  /** Present (non-null) only for `ephemeral_cert` sessions: the bound short-lived signing cert. */
  cert?: { id: string; thumbprint: string; expiresAt: string } | null;
  /**
   * Scopes the key holds that the Server's scope implications add to `scopes`
   * (a scope that implies others grants them). Absent on a session that holds
   * none.
   */
  impliedScopes?: string[];
  /**
   * Present (non-null) only for `oidc` sessions: where the bearer is taken (the
   * admin path prefixes and the other routes) and the scopes it holds that no
   * route it is taken on requires.
   */
  oidcBearer?: {
    adminPrefixes: string[];
    routes: Array<{ method: string; path: string }>;
    unusableScopes: string[];
  } | null;
  /** Present (non-null) for OIDC-bound sessions: the upstream IdP identity that minted the credential. */
  oidc?: {
    iss: string;
    sub: string;
    /**
     * On an `ephemeral_cert` session, the printed name the IdP asserted for this
     * person in the token the cert was exchanged from. A verdict sent with
     * `signatureMeaning` seals it as the signer's name, and is refused when this
     * is null. Always null on an `oidc` session.
     */
    name?: string | null;
  } | null;
}


export interface HealthResponse {
  status: 'ok' | 'degraded' | (string & {});
  version?: string;
  timestamp: string;
  /**
   * Whether this process may sign chain entries. `usable` is the healthy state.
   * `retired`: the key it holds was retired, so it signs nothing until the
   * operator supplies a current key. `unregistered`: its key is not in the
   * registry yet, and it retries. `signer_unreachable`: the signing service
   * holding the key is not answering, so the Server refuses every write.
   * `unanchored`: the registry already holds keys and no signed statement links
   * this process's key to them, so it signs nothing until the operator
   * corrects the key configuration. `unsigned`: no key is configured (dev and
   * test). Operators act on these states as described in the Server's
   * documentation at https://agledger.ai/docs.
   */
  signingKey?: {
    gate?: 'usable' | 'retired' | 'unregistered' | 'signer_unreachable' | 'unanchored' | 'unsigned' | (string & {});
    keyId?: string | null;
  };
}

export interface StatusComponent {
  name: string;
  status: string;
  latencyMs?: number | null;
  /**
   * On the Database component at `outage`: why the probe did not answer
   * (`unreachable`, `saturated`, `no_connection`, `pool_exhausted`,
   * `shutting_down`, `error`). On the Chain writes component at `degraded`:
   * `chain_rewind_detected`, meaning every chain write answers 409 until an
   * operator acknowledges with `admin.vault.rewind.acknowledge()`. On Chain
   * writes at `outage`: `database_unavailable` (the Database component is at
   * `outage`) or `signing_key_unusable` (this process's vault signing key may
   * not sign, so every chain write answers 503). On Workers:
   * `database_unavailable` at `outage`; at `degraded`, `no_worker_connected`
   * (no background processor is attached), `worker_not_consuming` (one is
   * attached but has stopped taking jobs), `worker_stalled` (one is attached
   * and reports no reason to hold, yet has made no progress on queued work for
   * an extended period), `not_checked` (the database could not be asked), or
   * `error`. `privilege_missing`: on Database at `degraded`, the database
   * account the Server uses lacks a permission it needs, so every request
   * needing it answers 500; on Chain writes at `outage`, the missing
   * permission is on the chain store. `admin.getSystemHealth()` names each
   * missing permission; the Server's documentation at https://agledger.ai/docs
   * says how an operator restores it.
   */
  reason?: StatusComponentReason;
}

/** The members of {@link StatusComponent.reason}. */
export type StatusComponentReason =
  | 'unreachable'
  | 'saturated'
  | 'no_connection'
  | 'pool_exhausted'
  | 'shutting_down'
  | 'error'
  | 'chain_rewind_detected'
  | 'database_unavailable'
  | 'signing_key_unusable'
  | 'privilege_missing'
  | 'no_worker_connected'
  | 'worker_not_consuming'
  | 'worker_stalled'
  | 'not_checked'
  | 'connections_overcommitted'
  | (string & {});

export interface StatusResponse {
  status: 'operational' | 'degraded' | 'outage' | (string & {});
  components: StatusComponent[];
  /** Process uptime in seconds. */
  uptime: number;
  timestamp: string;
}

export interface ConformanceResponse {
  /**
   * Feature capability flags: which features are wired on this install.
   * The set grows as the Server gains capabilities; read flags defensively
   * via the open-ended index signature rather than assuming a fixed shape.
   */
  capabilities?: {
    recordLifecycle?: boolean;
    twoPhaseGate?: boolean;
    auditVault?: boolean;
    hashChainIntegrity?: boolean;
    /**
     * Signature algorithms this Server can sign chain envelopes with on its
     * host: `ML-DSA-87` by default, `ES384` on a FIPS-mode host. History
     * signed under an algorithm not listed here still verifies; per-key
     * algorithm resolution for verification lives on
     * `GET /v1/verification-keys`.
     */
    signingAlgorithms?: string[];
    /**
     * When this Server signs chain entries. `per-entry`: each entry carries
     * its own COSE signature. `batched`: record and schema chain entries
     * carry an empty signature and a batch marker, and a signed batch head
     * attests each; `GET /v1/records/{id}/audit-export` carries the heads and
     * the per-entry inclusion proofs.
     */
    vaultSigningCadence?: 'per-entry' | 'batched' | (string & {});
    /** True when the Server process runs with the OpenSSL FIPS provider active. An ES384 key signs the same under either provider, so `signingAlgorithms` alone does not say whether the provider is loaded. */
    fipsMode?: boolean;
    /** Under the `batched` cadence: the longest, in milliseconds, an entry waits for its batch head. A Record whose `signedStatement.attestation.state` is `pending_batch` reads `signed` about this long after it was written. */
    vaultBatchMaxWaitMs?: number;
    /** Under the `batched` cadence: the most entries one batch head attests. A batch that fills is signed without waiting out `vaultBatchMaxWaitMs`. */
    vaultBatchMaxEntries?: number;
    /** Under the `batched` cadence: how many seconds an entry may stay `pending_batch` before chain verification reports it as `batch_unattested`. */
    vaultBatchPendingGraceSeconds?: number;
    /** Algorithms of the agent key an ephemeral cert may bind on this Server: `ES384`, and `ML-DSA-87` and `ML-DSA-65` where its host computes them. */
    agentKeyAlgorithms?: string[];
    delegationChains?: boolean;
    cascadingGate?: boolean;
    disputeResolution?: boolean;
    /**
     * `GET /v1/agents/{agentId}/drift` and `GET /v1/agents/drift`: what each
     * agent did in the current window against the window before it. A change
     * is the signal; there is no score.
     */
    agentDrift?: boolean;
    webhookDelivery?: boolean;
    /** `GET /v1/scitt/consistency-proof`: RFC 9162 consistency proofs between two tree sizes of the per-org SCITT log. */
    scittConsistencyProofs?: boolean;
    a2aProtocol?: boolean;
    encryptedMode?: boolean;
    euAiActCompliance?: boolean;
    scittRegistration?: boolean;
    signedStatementExport?: boolean;
    sigstoreBundleExport?: boolean;
    coseMerkleReceipts?: boolean;
    oidcWorkloadIdentity?: boolean;
    ephemeralCerts?: boolean;
    trustedIssuers?: boolean;
    agentSignatureCoSign?: boolean;
    /**
     * This Server can complete a federation handshake (instance id and
     * federation signing key configured). Says nothing about peers.
     */
    federation?: boolean;
    [key: string]: boolean | number | string | string[] | undefined;
  };
  /** Number of registered contract types in this org. */
  contractTypes?: number;
  /** URL to list all type schemas (criteria + evidence structure). */
  schemasUrl?: string;
  /** Supported settlement signal types (e.g. SETTLE, HOLD, RELEASE). */
  settlementSignals?: string[];
  /**
   * The numeric caps this install enforces. Read these rather than hardcoding:
   * several are org-configurable, so the value here is what THIS Server will
   * actually accept.
   */
  limits?: {
    /** Serialized UTF-8 criteria byte cap, org default. */
    criteriaMaxBytesDefault?: number;
    /** Max `references` entries in one attach call. */
    referencesMaxPerRequest?: number;
    /** Cumulative per-Record references cap, org default. */
    referencesMaxPerRecordDefault?: number;
    /** Max keys on a single reference's `attributes` object. */
    referenceAttributesMaxKeys?: number;
    /** Max top-level keys on Record `metadata`. */
    metadataMaxProperties?: number;
    /** Transport cap on the whole `POST /v1/records` body. */
    recordBodyMaxBytes?: number;
    /** Delegation chain depth cap, org default. */
    delegationMaxDepthDefault?: number;
    /** Absolute delegation depth ceiling; the per-org cap cannot exceed it. */
    delegationMaxDepthCeiling?: number;
    /** Shortest `cursor` every paginated route accepts. Tokens are opaque:
     *  round-trip `nextCursor` verbatim with the same query parameters. */
    cursorMaxLength?: number;
    /** A `?limit=` up to this value is accepted on every paginated listing.
     *  Some admin and compliance listings accept more; each route's own
     *  OpenAPI `maximum` is authoritative. */
    paginationLimitMax?: number;
    /** Cursor cap for `GET /v1/records/search`, wider than the shared one
     *  because that route binds its full filter set into the token. Size
     *  cursor storage to this value; no route mints a longer token. */
    searchCursorMaxLength?: number;
    /** Most levels of objects and arrays any JSON request body may nest, the outermost object counted as level 1. A deeper body is refused with 400. */
    jsonBodyMaxDepth?: number;
    /**
     * The listings whose `?limit=` cap differs from {@link paginationLimitMax},
     * keyed `"<METHOD> <path>"` as the OpenAPI document spells it (for example
     * `"GET /v1/events"`), each valued at that route's cap. A listing not
     * mounted on this Server is absent.
     */
    paginationLimitMaxByRoute?: Record<string, number>;
    [key: string]: number | Record<string, number> | undefined;
  };
  /**
   * License state of this install, readable without a platform key. Nothing is
   * gated on it. `notice` names the state an operator has to act on, or is null
   * on a valid in-scope license; the detail is on `GET /v1/admin/license`.
   */
  license?: {
    validity: LicenseValidity;
    notice: LicenseNoticeKind | null;
    /** True once the install is past the escalation age. */
    escalated: boolean;
  };
  /** AGLedger API version. */
  version?: string;
}


export interface AdminOrg {
  id: string;
  /** Display name (called `name` in the API). */
  name: string;
  recordCount?: number;
  createdAt: string;
  /**
   * When this account was deactivated, or null while it is active. A
   * deactivated account refuses every credential bound to it and cannot be
   * issued a new one; clear it with {@link AdminResource.reactivateOrg}.
   */
  deactivatedAt?: string | null;
  /**
   * `provisioning` while this row is reconciled from the provisioning
   * directory, null otherwise. A provisioning-managed row refuses deactivate
   * and reactivate with 409: remove it from the YAML and reload instead.
   */
  managedBy?: 'provisioning' | null;
  /** Suggested next API calls after org creation. */
  nextSteps?: NextStep[];
}

export interface AdminAgent {
  id: string;
  displayName: string | null;
  agentCardUrl?: string | null;
  recordCount?: number;
  createdAt: string;
  /**
   * When this account was deactivated, or null while it is active. A
   * deactivated account refuses every credential bound to it and cannot be
   * issued a new one; clear it with {@link AdminResource.reactivateAgent}.
   */
  deactivatedAt?: string | null;
  /**
   * `provisioning` while this row is reconciled from the provisioning
   * directory, null otherwise. A provisioning-managed row refuses deactivate
   * and reactivate with 409: remove it from the YAML and reload instead.
   */
  managedBy?: 'provisioning' | null;
}

/** Result of `POST /v1/admin/agents`. */
export interface CreateAgentResult {
  id: string;
  displayName?: string;
  agentCardUrl?: string | null;
  orgId?: string;
  createdAt?: string;
  nextSteps?: NextStep[];
}

/** Filters for `GET /v1/admin/orgs`. */
export interface AdminListOrgsParams extends CursorListParams {
  /** Case-insensitive substring match on the org name. */
  search?: string;
}

/** Filters for `GET /v1/admin/agents`. */
export interface AdminListAgentsParams extends CursorListParams {
  /** Only agents in this org. */
  orgId?: string;
  /** Case-insensitive substring match on the display name. */
  search?: string;
}

/** One row of `GET /v1/admin/agents/capabilities`. */
export interface FleetCapabilityEntry {
  agentId: string;
  displayName?: string | null;
  /** Contract types this agent has declared it can perform. */
  contractTypes: string[];
}

/** Filter for {@link AdminResource.getFleetCapabilities}. */
export interface FleetCapabilitiesParams {
  /** Only agents that declared this contract type. */
  type: string;
}

/**
 * Parameters for creating a new org via admin endpoint.
 * @example
 * ```ts
 * const org = await client.admin.createOrg({ name: 'Acme Corp' });
 * console.log(org.id);
 * ```
 */
export interface CreateOrgParams {
  /** Legal or internal name for the org. */
  name: string;
  /** Customer-facing display name. */
  displayName: string;
  /** Initial configuration object. */
  config?: Record<string, unknown>;
}

/**
 * Parameters for creating a new agent via admin endpoint.
 */
export interface CreateAgentParams {
  /** Org ID the agent belongs to. */
  orgId: string;
  /** The agent's name, unique within the org. */
  displayName: string;
  /** A2A agent card URL for verification. */
  agentCardUrl?: string;
  /**
   * Issuer URL of the external identity this agent answers to, matching a
   * registered trusted issuer. Set with `oidcSub` or not at all. With both
   * set, `POST /v1/auth/oidc/cert` resolves this agent from a token carrying
   * that issuer and subject.
   */
  oidcIss?: string;
  /**
   * Subject claim of the external identity, verbatim as the IdP issues it:
   * the object id of an Azure managed identity, `system:serviceaccount:<ns>:<name>`
   * for a Kubernetes service-account token, the SPIFFE ID of a workload.
   * Unique per (org, issuer).
   */
  oidcSub?: string;
}

/** How an enforcement rule is applied: skip it, warn on it, or block on it. */
export type EnforcementMode = 'none' | 'advisory' | 'enforced';

/** Whether a resolved enforcement value came from the org or from the Server default. */
export type EnforcementSource = 'org' | 'default';

/**
 * The enforcement knobs, fully resolved. Every field is present: read
 * {@link OrgConfig.enforcementSource} to tell an org override from a Server
 * default, and {@link OrgConfig.config}`.enforcement` for the overrides alone.
 */
export interface EnforcementSettings {
  /** Default constraint inheritance mode for new delegated Records. Default: `none`. */
  constraintInheritanceDefault: ConstraintInheritanceMode;
  /** Maximum delegation chain depth (1-10). Default: 5. */
  maxDelegationDepth: number;
  /** Maximum criteria payload size in bytes (1024-65536). Default: 10240. */
  criteriaSizeLimitBytes: number;
  /** When true, enforcement violations log warnings instead of blocking. Default: false. */
  advisoryMode: boolean;
  /** How tolerance-based gate rules are enforced. Default: `enforced`. */
  toleranceEnforcement: EnforcementMode;
  /** How deadline checks are enforced. Default: `enforced`. */
  deadlineEnforcement: EnforcementMode;
  /** How schema validation is enforced for criteria and completion evidence. Default: `enforced`. */
  schemaValidation: EnforcementMode;
  /** How the `maxSubmissions` completion cap is enforced. Default: `enforced`. */
  maxSubmissionsMode: EnforcementMode;
  /**
   * Revision cap stamped onto a Record at create when the create body sends no
   * `maxRevisions` (1-20). Default: 3. A change applies to Records created
   * afterwards; existing Records keep the cap they were stamped with.
   */
  defaultMaxRevisions: number;
  /** How expression-based custom gate rules are enforced. Default: `enforced`. */
  expressionRuleMode: EnforcementMode;
  /** Maximum custom types this org can register (10-10000). Default: 50. */
  maxContractTypes: number;
  /** Maximum versions per type (1-1000). Default: 100. */
  maxVersionsPerType: number;
  /** Maximum `fieldMappings` on one type (1-200). Default: 50. */
  maxFieldMappingsPerType: number;
  /** Maximum tolerance entries on one Record (1-500). Default: 50. */
  maxToleranceEntriesPerRecord: number;
  /** Maximum active webhook subscriptions per org (1-1000). Default: 50. */
  maxWebhookSubscriptions: number;
  /** Maximum external references per Record (5-200). Default: 50. */
  maxRecordReferences: number;
  /** Maximum external references per agent (5-100). Default: 25. */
  maxAgentReferences: number;
  /** Maximum active API keys per owner, org or agent (5-100). Default: 25. */
  maxApiKeysPerOwner: number;
  /** Whether a Record may carry per-field `enforcementOverrides`. Overrides can only relax, never tighten. Default: false. */
  allowRecordOverrides: boolean;
}

/**
 * Automatic re-check run once when a dispute is opened. Absent or null means no
 * re-check runs. When set, the type's gate rules are re-run with the widening
 * below and a PASS resolves the dispute `OVERTURNED` with a reporter of
 * `system`. Only applies to Records in `auto` gate mode whose type declares
 * rules to re-run; every other dispute goes to the evidence window.
 */
export interface AutoReadjudicateConfig {
  /** Multiplier applied to every numeric tolerance band on the re-run (1-3). 1 re-runs at the original bands. `graceSeconds` is not multiplied: it takes `deadlineGraceSeconds`. */
  toleranceExpansion: number;
  /**
   * Seconds added to the record's `tolerance.graceSeconds` on the re-run
   * (0-86400). `toleranceExpansion` does not multiply `graceSeconds`; this is
   * what widens it. The re-run reads the record's deadline and the
   * completion's arrival time as the gate did, so a deadline rule is
   * re-evaluated against the widened grace.
   */
  deadlineGraceSeconds: number;
}

/** Dispute handling for an org. */
export interface DisputesConfig {
  autoReadjudicate?: AutoReadjudicateConfig | null;
}

/**
 * The org config document: only what an operator explicitly set. A key absent
 * here is a key running on its Server default. Read {@link OrgConfig.enforcement}
 * for the values actually in force.
 */
export interface OrgConfigDocument {
  enforcement?: Partial<EnforcementSettings>;
  disputes?: DisputesConfig;
  /** Approved supplier IDs for the `supplier_approved` gate rule. */
  approvedSuppliers?: string[];
}

/** Org configuration payload. */
export interface OrgConfig {
  id?: string;
  /** What the operator explicitly stored, not what is in force. */
  config?: OrgConfigDocument;
  /** The enforcement values actually in force, org overrides resolved over Server defaults. */
  enforcement?: EnforcementSettings;
  /** Per field, whether the resolved value came from the org or from the Server default. */
  enforcementSource?: Record<keyof EnforcementSettings, EnforcementSource>;
  /** The Server defaults, which is where a cleared override lands. */
  enforcementDefaults?: EnforcementSettings;
  nextSteps?: NextStep[];
  [key: string]: unknown;
}

/**
 * Parameters for merge-updating org configuration (PATCH semantics).
 *
 * Only provided fields are updated, key by key: a key you omit keeps whatever
 * it had. Send a key as `null` to drop that override and return the key to its
 * Server default, or send a whole block as `null` to drop every override in it
 * at once.
 */
export interface SetOrgConfigParams {
  enforcement?: { [K in keyof EnforcementSettings]?: EnforcementSettings[K] | null } | null;
  disputes?: DisputesConfig | null;
  /**
   * Replaced wholesale by the array you send; `null` removes the list, which is
   * how the allow-list goes back to unset.
   */
  approvedSuppliers?: string[] | null;
}

/** Parameters for listing webhooks with optional URL filter. */
export interface ListWebhooksParams extends CursorListParams {
  /** Filter webhooks by exact URL match. */
  url?: string;
}

/**
 * Parameters for `GET /v1/admin/api-keys`, which serves two listings.
 *
 * Passing `ownerId` selects single-owner mode; omitting it lists every key on
 * the install (platform keys only). The remaining filters apply to cross-owner
 * mode. Both modes page, and both cap at `limit` (default 200), so a caller
 * that reads `data` and stops on a large install is reading a partial listing:
 * check `hasMore`, or use {@link AdminResource.listAllApiKeys}.
 *
 * A `cursor` minted under `ownerId` carries that owner, and replaying it
 * without the same `ownerId` is a `400` naming the owner to put back rather
 * than a silent slide into the install-wide listing at the same offset. Send
 * the cursor back alongside the same filters that produced it.
 */
export interface ListApiKeysParams extends CursorListParams {
  /** List one owner's keys. Omit for cross-owner mode (platform keys only). */
  ownerId?: string;
  /** Cross-owner filter: only keys whose owning org matches. */
  orgId?: string;
  /** Cross-owner filter. */
  ownerType?: KeyOwnerType;
  /** Cross-owner filter. */
  role?: ApiKeyRole;
  /** Cross-owner filter: true = active, false = revoked or disabled. */
  isActive?: boolean;
  /** Cross-owner filter: keys created strictly before this ISO-8601 timestamp. */
  createdBefore?: string;
  /**
   * Cross-owner filter: keys whose expiry falls strictly before this ISO-8601
   * timestamp. The rotation queue. Keys with no expiry are NOT matched; ask
   * for those with `neverExpires: true`.
   */
  expiresBefore?: string;
  /**
   * Cross-owner filter: `true` returns only keys with no expiry, `false` only
   * keys that have one. The inventory an install adopting a key lifetime cap
   * needs, since the cap bounds what is minted from then on, not what exists.
   */
  neverExpires?: boolean;
  /**
   * Cross-owner filter: keys whose last authenticated request landed strictly
   * before this ISO-8601 timestamp. The dormancy queue. Keys that have never
   * authenticated are NOT matched; ask for those with `neverUsed: true`.
   * `lastUsedAt` moves on a key's next request, so read a page as a snapshot.
   */
  lastUsedBefore?: string;
  /**
   * Cross-owner filter: `true` returns only keys that have never authenticated
   * a request, `false` only keys that have. Pair `true` with `createdBefore`,
   * or it also returns every key minted a minute ago.
   */
  neverUsed?: boolean;
}

/**
 * One row of `GET /v1/admin/api-keys`. The key's id is `keyId`: the row has
 * no `id`, `environment`, `rateLimitTier` or `prefix`. `scopeProfile` is served
 * by Server 2.0 and later.
 */
export interface AdminApiKey {
  keyId: string;
  /** Org the key belongs to; null for a platform key. */
  orgId?: string | null;
  /** API key role: admin, agent, or platform. */
  role?: ApiKeyRole | (string & {});
  ownerId?: string;
  ownerType?: KeyOwnerType | (string & {});
  /** Human-readable label. */
  label?: string | null;
  /** Whether the key is active. This is the flag authentication reads. */
  isActive?: boolean;
  createdAt?: string;
  /** Null until the key authenticates a request. */
  lastUsedAt?: string | null;
  expiresAt?: string | null;
  /** Scheduled deactivation time (a graced rotation sets it). */
  deactivatesAt?: string | null;
  /** Key that created this key. */
  createdByKeyId?: string | null;
  /** API key scopes. Null = full access for the role. */
  scopes?: string[] | null;
  /** Addresses and CIDR blocks this key may present from; null = any address. */
  allowedIps?: string[] | null;
  /**
   * When the standing deactivation was decided; null while the key has never
   * been deactivated or has been restored since. On a graced rotation this is
   * the rotate instant and `deactivatesAt` is when the key stops working.
   */
  revokedAt?: string | null;
  /** The key that decided the standing deactivation. */
  revokedByKeyId?: string | null;
  /**
   * Why the standing deactivation happened: the caller's `reason`, or when it
   * sent none, the path that did it (`admin_toggle`, `bulk_revoke`,
   * `account_deactivated`, `provisioning_prune`, `rotated`).
   */
  revocationReason?: string | null;
  /** On a key minted by `POST /v1/auth/keys/rotate`, the key it replaced. */
  rotatedFromKeyId?: string | null;
  /**
   * The scope profile `scopes` was resolved from, at mint or by the last PATCH
   * that set scopes; a rotation carries it to the replacement. Null when the
   * scopes were named explicitly or the key was minted without a profile.
   */
  scopeProfile?: ScopeProfileName | null;
}

/**
 * The role a key acts as and the owner kind that holds it. The role fixes the
 * owner kind: an admin key is owned by an org (`ownerId` is the org id), an
 * agent key by an agent, a platform key by the platform. Any other pair is a
 * 400 whose `recoveryHint` lists the valid ones.
 */
export type ApiKeyRoleOwner =
  | { role: Extract<ApiKeyRole, 'admin'>; ownerType: Extract<KeyOwnerType, 'org'> }
  | { role: Extract<ApiKeyRole, 'agent'>; ownerType: Extract<KeyOwnerType, 'agent'> }
  | { role: Extract<ApiKeyRole, 'platform'>; ownerType: Extract<KeyOwnerType, 'platform'> };

export type CreateApiKeyParams = ApiKeyRoleOwner & {
  ownerId: string;
  /** Human-readable label. */
  label?: string;
  /** Explicit scopes to set on the key. */
  scopes?: string[];
  /** Convenience profile name: expands to a predefined scope array. Takes precedence over `scopes`. */
  scopeProfile?: string;
  /** Optional expiration date (ISO 8601). */
  expiresAt?: string;
  /** IP allow-list: addresses or CIDR blocks. Omit for any address. */
  allowedIps?: string[];
};

/**
 * Parameters for PATCH /v1/admin/api-keys/{keyId}. Status, scopes and the IP
 * allow-list are mutable; `label` and `expiresAt` are settable only at create
 * time (the API rejects them here: `additionalProperties: false`).
 */
export interface UpdateApiKeyParams {
  isActive?: boolean;
  /** Audit note recorded with the change. */
  reason?: string;
  scopes?: string[] | null;
  scopeProfile?: string | null;
  /**
   * Replaces the key's IP allow-list outright: addresses or CIDR blocks, IPv4
   * or IPv6 (`203.0.113.7`, `10.0.0.0/8`, `2001:db8::/32`). `null` or `[]`
   * removes the restriction; omit to leave it unchanged. Putting your own key
   * outside the list is refused with 403 `SELF_IP_LOCKOUT`.
   */
  allowedIps?: string[] | null;
}

/** Result of `PATCH /v1/admin/api-keys/{keyId}`. */
export interface UpdateApiKeyResult {
  keyId?: string;
  isActive?: boolean;
  scopes?: string[] | null;
  scopeProfile?: string | null;
  allowedIps?: string[] | null;
  nextSteps?: NextStep[];
}

/**
 * Filters for `POST /v1/admin/api-keys/bulk-revoke`. At least one is required
 * and they AND together. For an admin key the caller's org is ANDed in too.
 */
export interface BulkRevokeApiKeysParams {
  /** Specific key ids (max 100). */
  keyIds?: string[];
  ownerId?: string;
  role?: ApiKeyRole;
  /** Keys created strictly before this ISO-8601 timestamp. */
  createdBefore?: string;
  /**
   * Keys whose last authenticated request landed strictly before this
   * ISO-8601 timestamp. Keys that never authenticated are `neverUsed`.
   */
  lastUsedBefore?: string;
  /**
   * `true` revokes keys that never authenticated and requires `createdBefore`
   * beside it (sent alone it is refused with 400). `false` is the complement.
   */
  neverUsed?: boolean;
  /** Reason for revocation, recorded on each key as `revocationReason`. */
  reason?: string;
}

/**
 * Result of a bulk revoke. The request is refused rather than narrowed, so a
 * result here revoked everything it matched.
 */
export interface BulkRevokeApiKeysResult {
  revoked: number;
  alreadyInactive: number;
  /** Requested ids that matched nothing the caller can reach. */
  notFound: string[];
  nextSteps: NextStep[];
}

/** Result of creating an API key via the admin endpoint. */
export interface CreateApiKeyResult {
  /** The raw key string: show once, then discard. Prefix matches role (agl_adm_, agl_agt_, agl_plt_). */
  apiKey: string;
  keyId: string;
  role?: ApiKeyRole | (string & {});
  ownerId?: string;
  label?: string | null;
  expiresAt?: string | null;
  scopes: string[] | null;
  scopeProfile: string | null;
  allowedIps?: string[] | null;
  nextSteps?: NextStep[];
}

/**
 * One endpoint's delivery health (`GET /v1/admin/webhooks/health`).
 */
export interface WebhookHealthEntry {
  id: string;
  url: string;
  ownerId: string;
  ownerType: string;
  isActive: boolean;
  isPaused: boolean;
  circuitState: 'closed' | 'open' | 'half_open' | (string & {});
  consecutiveFailures: number;
  lastSuccessfulAt: string | null;
  /**
   * Last failed delivery. Pair with {@link consecutiveFailures} and
   * {@link circuitState} for "how long has this endpoint been down".
   *
   * It moves on failures the receiver never saw as well: an SSRF refusal, a
   * missing signing key, a missing or undecryptable secret. Those dead-letter
   * the event and leave the breaker alone, so the event stays replayable from
   * `admin.listDlq()`.
   */
  lastFailureAt: string | null;
  circuitOpenedAt: string | null;
  createdAt: string;
  /** True when the owning agent or org was deactivated; its deliveries stop. */
  ownerDeactivated?: boolean;
  /** `provisioning` while a provisioning-directory declaration reconciles this subscription. */
  managedBy?: 'provisioning' | null;
}

/** A dead-lettered delivery on one subscription (`GET /v1/webhooks/{id}/dlq`). */
export interface WebhookDlqEntry {
  id: string;
  subscriptionId: string;
  eventId: string;
  /** Event type of the dead-lettered delivery. */
  type: string;
  recordId: string | null;
  /** The event payload that failed to deliver. */
  data: Record<string, unknown>;
  errorMessage: string;
  attempts: number;
  createdAt: string;
  /** True when the subscription's owner was deactivated. */
  ownerDeactivated?: boolean;
}

/** A dead-lettered delivery across the install (`GET /v1/admin/webhook-dlq`). */
export interface AdminWebhookDlqEntry {
  id: string;
  subscriptionId: string;
  subscriptionUrl: string | null;
  eventId: string;
  eventType: string;
  recordId: string | null;
  errorMessage: string;
  attempts: number;
  createdAt: string;
  /**
   * False when the subscription is deleted, disabled or pruned. A retry of the
   * entry is then refused; discard it with `admin.discardDlq()`.
   */
  subscriptionActive?: boolean;
  /** True when the subscription's owner was deactivated; a retry is skipped. */
  ownerDeactivated?: boolean;
}

/** Result of retrying one dead-letter entry. */
export interface DlqRetryResult {
  success?: boolean;
  nextSteps?: NextStep[];
}

/** Result of retrying every dead-letter entry in a queue. */
export interface DlqRetryAllResult {
  retried?: number;
  failed?: number;
  /**
   * Entries left in place because their subscription is inactive. They cannot
   * be delivered; discard each with `admin.discardDlq()`.
   */
  skippedInactive?: number;
  /** Entries left in place because the subscription's owner was deactivated. */
  skippedOwnerDeactivated?: number;
  nextSteps?: NextStep[];
}

/** Result of discarding one dead-lettered delivery without delivering it. */
export interface DlqDiscardResult {
  discarded: boolean;
  dlqId: string;
  /** The subscription the entry belonged to. */
  webhookId: string;
  nextSteps?: NextStep[];
}

/** Result of `DELETE /v1/webhooks/{webhookId}`. */
export interface WebhookDeleteResult {
  webhookId: string;
  /** Always false: the subscription is deactivated. */
  isActive: false;
  /**
   * Dead-lettered deliveries this subscription still holds. Each keeps
   * `admin.systemHealth()` degraded until discarded with
   * `webhooks.discardDlq()`; a retry is refused. Repeating the delete answers
   * the current count.
   */
  deadLetters: number;
  nextSteps: NextStep[];
}

/** Per-queue job counts, as reported by the admin ops surfaces. */
export interface QueueCounts {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
}

/** Why the database probe did not answer. See `SystemHealth.database.failure`. */
type DatabaseProbeFailure =
  | 'unreachable'
  | 'saturated'
  | 'no_connection'
  | 'pool_exhausted'
  | 'shutting_down'
  | 'error'
  | (string & {});

/** One AGLedger release with connections open on the database. */
export interface ConnectedVersion {
  /** The AGLedger version those connections report. */
  version?: string;
  /** How many database connections processes of that version hold open, across every API and worker process. */
  connections?: number;
  /** When the oldest of those connections was opened, or null when the reading role could not see it. */
  oldestConnectionAt?: string | null;
}

/** Response of `GET /v1/admin/system-health`. */
export interface SystemHealth {
  /** The newest database backup. */
  backup?: BackupHealth;
  /**
   * What holds the visibility ceiling back right now, the oldest transaction
   * open on the Server database: a `pg_dump`, a session left idle in a
   * transaction, a `VACUUM`. Informational; it never moves `status`. Null when
   * the database is down or `pg_stat_activity` could not be read.
   */
  visibilityCeiling?: VisibilityCeiling | null;
  /**
   * `degraded` when the database cannot serve, or when anything is dead-lettered
   * (a dead-letter job queue holding work, or rows in the webhook dead-letter
   * table). Failure counts on live queues deliberately do not move it: those are
   * retries still in flight. Read {@link SystemHealth.degradedReasons} for what
   * moved it rather than fanning out across the drill-down endpoints.
   */
  status: 'healthy' | 'degraded' | (string & {});
  /** One entry per condition making `status` degraded; empty when healthy. */
  degradedReasons: string[];
  /** Process uptime in seconds. */
  uptime: number;
  database: {
    /**
     * `healthy`: the `SELECT 1` probe answered under 2s. `degraded`: it
     * answered, slower than that. `outage`: it did not complete, so this
     * Server cannot serve reads at all.
     */
    status: 'healthy' | 'degraded' | 'outage' | (string & {});
    /** `SELECT 1` round-trip latency in ms. */
    latencyMs: number | null;
    /**
     * Why the probe did not answer on `outage`, null otherwise.
     * `pool_exhausted`: every connection in this Server's own pool is taken
     * and requests are waiting. `unreachable`: the database did not answer or
     * the connection died. `saturated`: the database is at its own connection
     * limit. `no_connection`: the pool could not get a connection in time while
     * not full. `shutting_down`: this process is stopping.
     */
    failure?: DatabaseProbeFailure | null;
    pool: {
      /** Total connections in the pool. */
      total: number;
      /** Idle connections available. */
      idle: number;
      /** Queued connection requests. */
      waiting: number;
    };
  };
  /**
   * Job counts for every queue the product runs, keyed by queue name. `null`
   * for a queue whose stats could not be read; {@link SystemHealth.degradedReasons}
   * names those, because a queue missing from the backlog check is exactly what
   * that check exists to catch.
   */
  queues: Record<string, QueueCounts | null>;
  /**
   * Deliveries parked in the webhook dead-letter table. Not an entry in
   * {@link SystemHealth.queues} because it is not a queue: a permanently failed
   * delivery (SSRF refusal, 410, 4xx, an undecryptable secret) never reaches the
   * job dead-letter queue, so that queue reads ~0 whatever is parked.
   * Non-zero degrades `status`; recover from `GET /v1/admin/webhook-dlq`.
   *
   * `null` means the table could not be counted, which also degrades `status`:
   * this endpoint fails open rather than erroring, and a `0` there would assert
   * that nothing is parked.
   */
  webhookDeadLetters: number | null;
  /**
   * Every AGLedger version with a connection open on this database. More than
   * one means processes of two releases are serving one schema, as during a
   * rolling upgrade: a control a release introduces is enforced only by the
   * processes carrying it. Null means the view could not be read, which is not
   * the same as nothing being connected.
   */
  connectedVersions?: ConnectedVersion[] | null;
  /**
   * How many background workers are connected to the Server's database.
   * `0` degrades `status`: nothing is processing the jobs this API enqueues.
   * Null when this process runs no job queue or the count could not be read
   * (which also degrades `status`). A worker that does not identify itself is
   * not counted.
   */
  workerConnections?: number | null;
  /**
   * The schema work the Server runs in the background after an upgrade, mostly
   * index builds, counted by state. `pending` and `inProgress` need nothing but
   * time. `failed` is retried, and `rejected` is not: the stored command is not
   * one this release ships, so it was not run. Either one above zero degrades
   * `status`. `null` when the counts could not be read (which also degrades
   * it), when the database is down, or when this process runs no job queue.
   */
  backgroundMigrations: {
    pending: number;
    inProgress: number;
    completed: number;
    failed: number;
    /** Absent from a Server 4.0.0 and earlier. */
    rejected?: number;
  } | null;
  process: {
    /** Resident set size in MB. */
    rssMb: number;
    /** V8 heap used in MB. */
    heapUsedMb: number;
    /** V8 heap total in MB. */
    heapTotalMb: number;
    /** V8 heap limit in MB: the ceiling `heapTotalMb` can grow to before the process dies. */
    heapLimitMb: number;
  };
  timestamp: string;
}

export interface DeactivateOrgParams {
  reason?: string;
}

export interface DeactivateAgentParams {
  reason?: string;
}

/** Result of deactivating an org or an agent. */
export interface DeactivateResult {
  id: string;
  accountType: string;
  /** Number of API keys revoked alongside the account. */
  keysRevoked: number;
  /** Number of live ephemeral certs revoked alongside the account. */
  certsRevoked?: number;
  nextSteps?: NextStep[];
}

export interface ReactivateParams {
  reason?: string;
}

/** Result of reactivating an org or an agent. */
export interface ReactivateResult {
  id: string;
  accountType: string;
  /**
   * False when the account was already active, which is a no-op rather than
   * an error: an operator running it twice during an incident wants the
   * account on.
   */
  wasDeactivated: boolean;
  /** When it had been deactivated, or null when it was already active. */
  deactivatedAt: string | null;
  /**
   * Suggested actions after reactivation. Minting a replacement key comes
   * first: reactivation does not restore the revoked ones.
   */
  nextSteps?: NextStep[];
}

export interface SetCapabilitiesParams {
  contractTypes: string[];
}

/** An agent's declared contract-type capabilities. */
export interface AgentCapabilities {
  agentId: string;
  capabilities: Array<{ type: string; declaredAt?: string }>;
  nextSteps?: NextStep[];
}

/** Result of granting or removing an owner's rate-limit exemption. */
export interface RateLimitExemption {
  ownerId?: string;
  exempt?: boolean;
  nextSteps?: NextStep[];
}

/** Static-provisioning status payload. */
export interface ProvisioningStatus {
  /** False when no provisioning directory is configured; the counters are then zero. */
  configured: boolean;
  configPath?: string;
  /** Reloads report what would change and write nothing. */
  dryRun?: boolean;
  /** Whether a reload removes rows absent from the YAML. */
  prune?: boolean;
  lastReloadAt?: string | null;
  /** Rows currently reconciled from the directory, by resource. */
  managed?: {
    orgs?: number;
    agents?: number;
    webhooks?: number;
    schemas?: number;
    /** Gate policies the provisioning directory declares, one per org. */
    gatePolicies?: number;
    /**
     * Rows in `trusted_issuers` managed by provisioning. Zero while the rest
     * of the install is healthy means the trusted-issuers pass read nothing:
     * check `loadErrors` for an entry naming `trusted-issuers.yaml`.
     */
    trustedIssuers?: number;
  };
  /**
   * Files in the provisioning directory that cannot be loaded right now, one
   * entry per failure, empty when the directory is clean. A file that fails to
   * parse is skipped whole and its resources are silently absent while the
   * rest of the reconcile succeeds and the Server boots healthy, so a
   * non-empty list here is the only signal that config-as-code is partially
   * applied. Re-read from disk on each call.
   */
  loadErrors?: string[];
  /**
   * True when a reload right now would skip pruning entirely: `prune` is on
   * AND `loadErrors` is non-empty. Prune reads "absent from the YAML" as "the
   * operator removed it", which is only sound when the YAML was understood.
   */
  pruneSuppressed?: boolean;
  /**
   * Entries in the orgs, agents, webhooks and schemas subdirectories that
   * loaded and applied as declared but that an API door would treat
   * differently, each prefixed with its file and naming its entry index. A
   * warning does not suppress prune.
   */
  loadWarnings?: string[];
  /**
   * Warnings from the last trusted-issuers pass, each prefixed with the file
   * and naming its entry index: an entry whose OIDC discovery failed, or whose
   * `jwks_uri` the egress guard refused, and which kept the `jwks_uri` its row
   * already held while every other declared field applied. Absent under the
   * same conditions as `trustedIssuersUnchangedSinceLastLoad`.
   */
  trustedIssuersWarnings?: string[];
  /**
   * True when the last reconcile read a `trusted-issuers.yaml` byte-identical
   * to the one it had read before; absent when no pass has run or no such file
   * exists. After a reload that reported no errors and changed nothing, true
   * means the edit never reached the pod (on Kubernetes, a ConfigMap projected
   * through `subPath`, which never receives updates).
   */
  trustedIssuersUnchangedSinceLastLoad?: boolean;
}

/** Per-resource counters from a provisioning reload. */
export interface ProvisioningReloadCounts {
  created: number;
  updated: number;
  pruned: number;
  createdNames?: string[];
  updatedNames?: string[];
  prunedNames?: string[];
}

/** One `api_keys` row a provisioning reload created. */
export interface ProvisioningGeneratedKey {
  ownerName?: string;
  ownerType?: string;
  label?: string;
  /** `api_keys.id`. Pass it to {@link AdminResource.updateApiKey} to disable the key. */
  keyId?: string;
  /**
   * Where the key material came from: `generated` if the Server minted it,
   * `supplied` if the provisioning YAML carried an `apiKey`.
   */
  source?: 'generated' | 'supplied';
  /**
   * One-shot plaintext readout, present on `source: 'generated'` only and
   * only in this response: it is never logged and cannot be retrieved later.
   */
  apiKey?: string;
}

/** Result of `POST /v1/admin/provisioning/reload`. */
export interface ProvisioningReloadResult {
  orgs?: ProvisioningReloadCounts;
  agents?: ProvisioningReloadCounts;
  webhooks?: ProvisioningReloadCounts;
  schemas?: ProvisioningReloadCounts;
  /** Gate policies the provisioning directory declares, one per org. */
  gatePolicies?: ProvisioningReloadCounts;
  apiKeys?: {
    created?: number;
    skipped?: number;
    /**
     * One entry per key row this reconcile created. Capture any `apiKey` here
     * or disable the key: the plaintext exists nowhere else.
     */
    generated?: ProvisioningGeneratedKey[];
  };
  errors?: Array<{ resource?: string; name?: string; error?: string }>;
  /** Same as {@link ProvisioningStatus.loadWarnings}, for this reload. */
  loadWarnings?: string[];
  trustedIssuers?: {
    /** False when the directory has no trusted_issuers file. */
    configured?: boolean;
    filePath?: string;
    total?: number;
    inserted?: number;
    updated?: number;
    deleted?: number;
    skipped?: {
      /** Rows left alone because an admin created them outside provisioning. */
      admin_managed?: number;
      malformed_yaml?: number;
    };
    errors?: string[];
    /**
     * Per-entry problems that did not stop the entry applying, each naming its
     * entry index: OIDC discovery failed, or the egress guard refused the
     * `jwks_uri`, so the row kept its stored `jwks_uri` while every other
     * declared field applied.
     */
    warnings?: string[];
    loadedAt?: string;
    /**
     * True when the bytes read from `filePath` were identical to the bytes this
     * process last read from it. Separates a genuine no-op from a reconcile
     * that never saw an edit. False on the first pass after boot.
     */
    unchangedSinceLastLoad?: boolean;
  };
  dryRun?: boolean;
  nextSteps?: NextStep[];
}

/**
 * Diagnostic support bundle (`GET /v1/admin/support-bundle`). Every section is
 * optional on the wire; `manifest.sections` lists what this one carries and
 * `guidance.notIncluded` what it deliberately leaves out.
 */
export interface SupportBundle {
  manifest?: {
    bundleVersion?: number;
    generatedAt?: string;
    generatedBy?: string;
    generatedFor?: string;
    sections?: Array<{ name?: string; description?: string; fieldCount?: number }>;
  };
  version?: { app?: string; releaseDate?: string; node?: string; pgBundled?: boolean };
  license?: {
    tier?: LicenseTier;
    validity?: LicenseValidity;
    instanceId?: string | null;
    licensedThrough?: string | null;
    /** Same as {@link LicenseInfo.notice}. */
    notice?: LicenseNotice | null;
  };
  health?: {
    status?: 'healthy' | 'degraded' | (string & {});
    degradedReasons?: string[];
    backup?: BackupHealth;
    /** Same as {@link SystemHealth.visibilityCeiling}. */
    visibilityCeiling?: VisibilityCeiling | null;
    uptime?: number;
    database?: {
      status?: 'healthy' | 'degraded' | 'outage' | (string & {});
      latencyMs?: number | null;
      /** Same as `SystemHealth.database.failure`. */
      failure?: DatabaseProbeFailure | null;
      pool?: { total?: number; idle?: number; waiting?: number };
    };
    queues?: Record<string, unknown>;
    webhookDeadLetters?: number | null;
    /** Same as {@link SystemHealth.connectedVersions}. */
    connectedVersions?: ConnectedVersion[] | null;
    /** Same as {@link SystemHealth.workerConnections}. */
    workerConnections?: number | null;
    process?: { rssMb?: number; heapUsedMb?: number; heapTotalMb?: number };
    timestamp?: string;
  };
  authCache?: AuthCacheStats;
  /** Redacted runtime configuration. */
  config?: Record<string, unknown>;
  database?: {
    version?: string | null;
    migrations?: Array<{ name?: string; appliedAt?: string }>;
    tableStats?: Array<{ table?: string; rowEstimate?: number; sizeBytes?: number | null }>;
  };
  environment?: {
    platform?: string;
    arch?: string;
    cpuCount?: number;
    totalMemoryMb?: number;
    freeMemoryMb?: number;
  };
  guidance?: { notIncluded?: string[]; hint?: string };
}

/** License instance identifier response. */
export interface LicenseInstanceInfo {
  instanceId: string;
  nextSteps?: NextStep[];
}

/** One entry of {@link ScopeProfileList.scopeImplications}: holding `scope` also grants `implies`. */
export interface ScopeImplication {
  scope: string;
  implies: string[];
}

/** Response of `GET /v1/scope-profiles`: the profiles and the implications between scopes. */
export interface ScopeProfileList extends Listing<ScopeProfileInfo> {
  scopeImplications: ScopeImplication[];
}

/** One entry in the scope-profiles discovery response. */
export interface ScopeProfileInfo {
  name: string;
  description: string;
  allowedRoles: Array<ApiKeyRole | (string & {})>;
  scopes: string[];
}

/** One state in a {@link RecordLifecycleInfo} state machine. */
export interface LifecycleState {
  validTransitions: string[];
  /**
   * Actions the display status accepts, as the union across the Server states
   * it covers: a specific record may accept a subset. Absent on the dispute
   * machine.
   */
  actions?: string[];
  terminal: boolean;
}

/**
 * The Record and dispute state machines (`GET /lifecycle`). The spec declares
 * both blocks as open objects, so read the paths defensively.
 */
export interface RecordLifecycleInfo {
  record: {
    states: Record<string, LifecycleState>;
    actionsCaveat?: string;
    happyPath?: string[];
    failPath?: string[];
    proposalPath?: string[];
    [key: string]: unknown;
  };
  dispute: {
    states: Record<string, LifecycleState>;
    happyPath?: string[];
    happyPathNote?: string;
    statesNote?: string;
    [key: string]: unknown;
  };
}

/** Query parameters for the platform-wide audit vault export. */
export interface AuditVaultExportParams {
  /** Include entries created at or after this ISO 8601 timestamp. */
  from?: string;
  /** Include entries created before this ISO 8601 timestamp. */
  to?: string;
  /** Filter to one Record's entries. */
  recordId?: string;
  /** Filter to entries whose Record names this agent as performer or principal. */
  agentId?: string;
  format?: 'json' | 'ndjson';
  /** Opaque pagination cursor from the previous response. */
  cursor?: string;
  limit?: number;
}


/**
 * One vendor capability on an agent card, in the A2A v1.0 `AgentExtension`
 * shape. The Server's own extensions have `uri`s under
 * `https://agledger.ai/a2a/ext/`; two of them carry `params`, typed as
 * {@link AgentCardActionsParams} and {@link AgentCardSchemaManagementParams}.
 */
export interface AgentCardExtension {
  uri: string;
  description?: string;
  required?: boolean;
  params?: Record<string, unknown>;
}

/** `params` of the `https://agledger.ai/a2a/ext/actions/v1` extension: the SendMessage intent catalogue. */
export interface AgentCardActionsParams {
  /** Every SendMessage action this Server takes. */
  actions: Array<{ action: string; alias?: string; summary: string }>;
  /**
   * The record verbs SendMessage does not take, each with the REST route that
   * makes it. A SendMessage naming one is refused with `-32602` and a
   * `recoveryHint` naming the route.
   */
  restOnly?: Array<{ action: string; route: string; summary: string }>;
  /** Which credential the `restOnly` routes take. */
  restOnlyCredential?: string;
}

/** `params` of the `https://agledger.ai/a2a/ext/schema-management/v1` extension: the schema registry surface. */
export interface AgentCardSchemaManagementParams {
  /** One entry per route under `/v1/schemas`. */
  operations: Array<{ operation: string; method: string; path: string; summary: string }>;
  /** The dry run to call before registering: `POST /v1/schemas/preview`. */
  dryRun: string;
  /** How federation peers compare schema equality: by manifest digest, not name. */
  digestComparison: string;
}

export interface AgentCard {
  name: string;
  description?: string;
  url: string;
  /**
   * The A2A capability flags and `extensions`, where every capability the
   * Server defines rides as an {@link AgentCardExtension}.
   */
  capabilities?: {
    streaming?: boolean;
    pushNotifications?: boolean;
    stateTransitionHistory?: boolean;
    extensions?: AgentCardExtension[];
    [key: string]: unknown;
  };
  authentication?: Record<string, unknown>;
  skills?: Array<{
    id: string;
    name: string;
    description?: string;
  }>;
}

/**
 * Params of `a2a.cancelTask()`. Name the task one way: `name` is the v1.0
 * canonical resource name (`tasks/<uuid>`), `id` and `taskId` the bare task
 * id (the record id). More than one is refused unless they name the same
 * task. `reason` is the one metadata key `CancelTask` reads
 * (`metadata["agledger:reason"]`); any other metadata key is refused with
 * `-32602`.
 */
export interface A2aCancelTaskParams {
  name?: string;
  id?: string;
  taskId?: string;
  /** Why the task is cancelled; recorded as the record's `lastTransitionReason`. */
  reason?: string;
}

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  method: string;
  params?: Record<string, unknown>;
  id?: string | number;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
  id?: string | number;
}


/**
 * RFC 9457 problem-details response shape returned by the API on every error
 * (`application/problem+json`). The Server always sends `type`, `title`,
 * `status`, `detail`, `instance`, `retryable`, `error` and `requestId`, and
 * `detail` is the one human-readable field. They are optional here because a
 * proxy in front of the Server can answer with a body that is not the Server's.
 */
export interface ApiErrorResponse {
  // RFC 9457 standard fields
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  instance?: string;

  // AGLedger extension fields
  /** Machine-readable error code (e.g., NOT_FOUND, VALIDATION_ERROR, FORBIDDEN). */
  error?: string;
  /** Unique request identifier for support correlation. */
  requestId?: string;
  /** Whether the client should retry this request. */
  retryable?: boolean;
  /** Seconds to wait before retrying. Present on 429 bodies; the SDK also
   *  reads it into {@link RateLimitError.retryAfter} when the header is absent. */
  retryAfterSeconds?: number;
  /**
   * On a 422 `reason: permit_denied_recently`: the seconds for which the same
   * permit request is still refused after its denial. The refusal is not
   * retryable, so this is not a wait after which to resend.
   */
  cooldownSeconds?: number;
  /** Validation error details (present on 400/422). */
  details?: ValidationErrorDetail[] | Record<string, unknown> | unknown[] | null;
  /** Structured validation errors (RFC 9457 extension, present on 400). */
  errors?: Record<string, unknown>[] | null;
  /** Suggested correction when a typo is detected. */
  suggestion?: string;
  /** Machine-readable recovery guidance pointing to relevant endpoints. */
  recoveryHint?: string;
  /** Concrete GET URL the agent should re-fetch (set on 422 INVALID_ACTION when the path includes a Record id). */
  refreshUrl?: string;
  /** Permission scopes the key is missing on 403. */
  missingScopes?: string[];
  /** License features missing for the current tier. */
  missingFeatures?: string[];
  /** Current license tier. */
  currentTier?: string;
  /** Required tier for the missing features. */
  requiredTier?: string;
  /** Guided next actions for AI agents. */
  nextSteps?: NextStep[];
  /** State details for 422 INVALID_ACTION. */
  currentState?: string;
  attemptedAction?: string;
  attemptedTransition?: string;
  validTransitions?: string[];
  allowedActions?: string[];
  /** Permitted enum values when a field failed an enum constraint or "no such X" lookup. */
  allowedValues?: unknown[];
  /** Role/actor labels permitted for this action. */
  allowedActors?: string[];
  /** Reason code for 409 conflicts. */
  reason?: string;
  /**
   * The request fields a 422 `reason: notarize_only_field` refused (`deadline`,
   * `gateMode`, `maxSubmissions`, `maxRevisions`): fields only a Type with a
   * completion phase gives meaning. Drop them and re-send.
   */
  inapplicableFields?: string[];
  /**
   * The Record deadline that had already passed when the request was refused,
   * on the system TIME_OUT 422 (API v1.3.2). Pairs with `terminalReason` /
   * `previousStatus` on the terminalize envelope.
   */
  deadline?: string;
  /** Schema/field hints for 400 record/completion creation errors. */
  hint?: string;
  requiredFields?: string[];
  optionalFields?: string[];
  examplePayload?: Record<string, unknown>;
  schemaUrl?: string;
  recordType?: string;
  /** Schema validation errors. */
  validationErrors?: Record<string, unknown>[];
  constraintViolations?: Record<string, unknown>[];
  constraint?: string;
  /** Expected JSON type or value, paired with `received` on validation errors. */
  expected?: string;

  /**
   * Candidate publisher labels on a 422 `/problems/ambiguous-publisher`.
   * Emitted by `/v1/schemas/{type}` reads and writes (pin with the `publisher`
   * option) and by Record creation (pin with `publisher` in the body).
   */
  publishers?: string[];
  /**
   * Registry version slot a schema conflict is on: the integer MAJOR component
   * of `manifest.version`. Emitted on a `CONFLICTING_VERSION` 409.
   */
  registryVersion?: number;
  /**
   * Records written against the exact registration a refused
   * `schemas.delete()` would have removed. Paired with
   * `unattributableRecords` on the delete precondition.
   */
  pinnedRecords?: number;
  /**
   * Records of this type carrying no registration pin, so they block a delete
   * under any publisher label. A non-zero count here blocks the delete even
   * when `pinnedRecords` is 0.
   */
  unattributableRecords?: number;
  /** Publisher label on the conflicting schema row. */
  publisher?: string;
  /** Manifest version string on the conflicting schema row. */
  version?: string;
  /** `sha256:<hex>` digest of the manifest already registered at this (publisher, type, version). */
  existingDigest?: string;
  /** `sha256:<hex>` digest of the manifest the caller just submitted. */
  incomingDigest?: string;
  /** `sha256:<hex>` digest the receiver holds for the same (publisher, type, version, org). */
  localDigest?: string;
  /** `sha256:<hex>` digest the federation peer claimed in `schemaRef.manifestDigest`. */
  peerDigest?: string;

  /** Display status of the Record when the request was refused. */
  currentStatus?: string;
  /** Display statuses from which a dispute is accepted. Poll until the Record reaches one, then retry. */
  disputeableWhen?: string[];
  /** Disputes already filed against this Record (open + terminal), when the cap is hit. */
  disputeCount?: number;
  /** Maximum disputes allowed on this Record. Pairs with `disputeCount`. */
  maxDisputes?: number;
  /** The currently-open dispute, or null once all prior disputes terminalized. */
  openDisputeId?: string | null;
  /** Revisions consumed when OVERFLOW_REJECT fired. */
  revisionCount?: number;
  /** Configured `maxRevisions` cap on the Record. */
  maxRevisions?: number;
  /** Completions the Record had received when the submission cap refused the request. */
  submissionCount?: number;
  /** The Record's `maxSubmissions`, set at create and immutable afterwards. */
  maxSubmissions?: number;
  /** Machine-readable label naming the system action that terminalized the Record (e.g. OVERFLOW_REJECT, TIME_OUT). */
  terminalReason?: string;
  /** Display status immediately before the terminal transition. */
  previousStatus?: string;
  /** State the caller asked the resource to move to, on a federation terminal-conflict 422. */
  attemptedState?: string;
  /** The parent Record that rejected a delegation attempt. */
  parentRecordId?: string;

  /** The background job this request was refused in favour of. Present on 409 VAULT_SCAN_IN_FLIGHT. */
  jobId?: string;
  /**
   * ID of the row already holding the unique key this request collided with.
   * Present on 409 `TRUSTED_ISSUER_EXISTS` (read or PATCH that row rather than
   * creating another), on the 409 of an agent created under a display name in
   * use (the agent holding it), and on a 422 that names an existing permit.
   */
  existingId?: string;
}

export interface ValidationErrorDetail {
  field: string;
  message: string;
  constraint?: string;
  expected?: unknown;
  actual?: unknown;
}


/** Reason for revoking a peer. */
export type RevocationReason = 'key_compromise' | 'decommission' | 'administrative';

/** Principal verdict relayed for federated Records. */
export type FederationVerdict = 'accept' | 'reject';

/** Settlement signal type relayed between peers. */
export type FederationSettlementSignal = 'SETTLE' | 'HOLD' | 'RELEASE';

/**
 * Locally-held Schema Catalog manifest identity for a federated artifact
 * (Schema Catalog rev 6 §5.1). Relayed on federation requests so the peer
 * can resolve the contract type without a shared registry.
 */
export interface FederationSchemaRef {
  /** Publisher label (`local` for Server-authored, free-form coordination label otherwise). */
  publisher: string;
  type: string;
  /** Dotted numeric version, e.g. `1` or `1.2`. */
  version: string;
  /** `sha256:<64 hex>` digest of the manifest. */
  manifestDigest: string;
}


/** Parameters for submitting a cross-boundary state transition. */
export interface SubmitStateTransitionParams {
  recordId: string;
  state: string;
  type: string;
  idempotencyKey: string;
  schemaRef: FederationSchemaRef;
  principalAgentId: string;
  performerAgentId: string;
  coSignRequired?: boolean;
  correlationId?: string;
  projectRef?: string;
  externalTaskId?: string;
  platformRef?: string;
  operatingMode: OperatingMode;
  riskClassification?: RiskClassification;
  euAiActDomain?: EuAiActDomain;
  /** Parent record id on the firing Server (the peer projects the delegation edge). */
  parentRecordId?: string;
  /** Root record id of the delegation tree on the firing Server. */
  rootRecordId?: string;
  /** Delegation depth (0 = root). Omitted for non-delegated transitions. */
  chainDepth?: number;
}

/** Result of a state transition submission. */
export interface StateTransitionResult {
  ack: true;
  state: string;
  serverTimestamp: string;
  /** The receiving Server's signature under its federation key (ML-DSA-87 by default and ES384 on a FIPS-mode Server, as base64url without padding with ES384 as the P1363 `r||s`; lowercase hex under the Ed25519 key a Server before 4.0.0 signed with); an empty string when that Server holds no federation key. */
  serverSignature: string;
  /** False when the receiving Server acknowledged the transition without applying it; `reason` says why. */
  applied: boolean;
  reason?: 'peer_unbound' | 'org_deactivated' | 'same_state' | (string & {});
  schemaRef?: FederationSchemaRef;
  nextSteps?: NextStep[];
}


/** Parameters for relaying a Settlement Signal to a counterparty peer. */
export interface RelaySignalParams {
  recordId: string;
  /** Recommendation to the downstream financial system (SETTLE / HOLD / RELEASE). */
  recommendation: FederationSettlementSignal;
  outcomeHash: string;
  /**
   * When the signal stops being actionable. A sending Server mints it as its
   * own clock plus 24 hours, and it orders the signals for one record. The
   * receiver refuses it with 422 when it is already past, or when it is
   * further ahead of the receiver's clock than that window plus the receiver's
   * `AGLEDGER_CLOCK_SKEW_MAX_MS`.
   */
  validUntil: string;
  idempotencyKey: string;
  /** The principal's verdict, or null when the signal carries none. Required, so send null explicitly. */
  outcome: FederationVerdict | null;
  /**
   * Bilateral co-sign attachment: the signature the counterparty Server's
   * `POST /federation/v1/co-sign-requests` returned over the canonical co-sign
   * payload, under its federation key as base64url without padding: 6170
   * characters for ML-DSA-87 (the default), 128 for ES384 (a FIPS-mode
   * Server), as the P1363 `r||s` with low S. Any other form is a 400.
   */
  counterSignature?: string;
  schemaRef: FederationSchemaRef;
  /**
   * Machine-readable cause for the signal, one of the causes a Server stamps on
   * a Settlement Signal (`AUTO_FAIL` / `AUTO_SETTLE` /
   * `AUTO_SETTLE_WITHIN_TOLERANCE` / `DISPUTE_OVERTURNED` / `PRINCIPAL_ACCEPT` /
   * `PRINCIPAL_REJECT`). The receiver refuses any other value with a 400.
   * `AUTO_SETTLE_WITHIN_TOLERANCE` marks an auto-settle that cleared only via a
   * non-zero tolerance band. Required; null when the sender recorded no cause.
   */
  reasonCode:
    | 'AUTO_FAIL'
    | 'AUTO_SETTLE'
    | 'AUTO_SETTLE_WITHIN_TOLERANCE'
    | 'DISPUTE_OVERTURNED'
    | 'PRINCIPAL_ACCEPT'
    | 'PRINCIPAL_REJECT'
    | null;
  /**
   * RuleIds that failed when a gate evaluation produced this HOLD: at most 220
   * of them, each at most 100 characters. The receiver refuses a longer list or
   * a longer id with a 400, so cut either to those bounds before sending, as a
   * Server does on its own outbound signals. Required; null for non-rule
   * terminals.
   */
  failingRuleIds: string[] | null;
}

/** Result of a signal relay. */
export interface SignalRelayResult {
  relayed: true;
  /** The receiving Server's signature under its federation key (ML-DSA-87 by default and ES384 on a FIPS-mode Server, as base64url without padding with ES384 as the P1363 `r||s`; lowercase hex under the Ed25519 key a Server before 4.0.0 signed with); an empty string when that Server holds no federation key. */
  serverSignature: string;
  serverTimestamp: string;
  /**
   * True when the receiving Server projected the signal, or already held this
   * same one (`reason: 'same_state'`), which counts as delivered. False when it
   * acknowledged the signal without applying it; `reason` says why.
   */
  applied: boolean;
  reason?: 'peer_unbound' | 'org_deactivated' | 'superseded' | 'same_state' | (string & {});
  schemaRef?: FederationSchemaRef;
  nextSteps?: NextStep[];
}


/** Parameters for requesting a co-signature on a federated record. */
export interface SubmitCoSignRequestParams {
  recordId: string;
  recommendation: FederationSettlementSignal;
  outcomeHash: string;
  state: string;
  performerHubId: string;
  /**
   * The validity of the signal this co-signature is for: the sending Server's
   * clock plus 24 hours, the same value the signal carrying the
   * counter-signature sends. The receiver refuses it with 422 when it is
   * already past, or further ahead of the receiver's clock than that window
   * plus its clock skew allowance.
   */
  validUntil: string;
  idempotencyKey: string;
  outcome?: FederationVerdict | null;
  schemaRef: FederationSchemaRef;
}

/** Result of a co-sign request. */
export interface CoSignRequestResult {
  coSigned: true;
  /**
   * The receiving Server's counter-signature under its federation key, as
   * base64url without padding: 6170 characters for ML-DSA-87 (the default),
   * 128 for ES384 (a FIPS-mode Server), as the P1363 `r||s` with low S. It
   * covers `agledger.federation.co-sign.v1:` followed by the RFC 8785 (JCS)
   * form of the co-sign claim, with `state` as this answer reports it.
   */
  counterSignature: string;
  serverTimestamp: string;
  /**
   * The `state` the counter-signature covers: the receiver's own status for
   * the record. Equal to the request's `state` unless `stateCompared` is
   * false. A cached answer from before the receiver sent the field may lack
   * it; its signature then covers the request's `state`.
   */
  state?: string;
  /**
   * True when the receiver compared the request's `state` with its own and
   * they matched. False when it holds the record at a different terminal
   * status and counter-signed with that status instead, which it does only for
   * a request sent with `heldState: 'accept'`. Verify the Settlement Signal
   * carrying this counter-signature with that same status.
   */
  stateCompared?: boolean;
  nextSteps?: NextStep[];
}

/** Request options of `federation.submitCoSignRequest()`. */
export interface CoSignRequestOptions extends RequestOptions {
  /**
   * Sent as the `x-agledger-co-sign-held-state` header. `'accept'` says the
   * sender verifies a counter-signature over the status the receiver holds: a
   * receiver holding the record at a terminal status other than the asserted
   * one then counter-signs with its own status (`stateCompared: false`)
   * instead of refusing the request as a state mismatch. The receiver decides
   * that case from its own record; the header grants nothing, and the
   * transport signature does not cover it.
   */
  heldState?: 'accept';
}


/**
 * Dispute-protocol action, lowercase. The route declares a strict enum, so a
 * value outside this set is a 400. Note these are past tense and do not match
 * the `DisputeGrounds` or `DisputeStatus` casing. API 2.0 removed `escalated`.
 */
export type DisputeProtocolAction = 'opened' | 'resolved' | 'withdrawn';

/** Parameters for submitting a federation dispute-protocol message. */
export interface SubmitDisputeProtocolParams {
  recordId: string;
  /** Dispute-protocol action. Strict enum on the route. */
  action: DisputeProtocolAction;
  disputeId: string;
  /**
   * Post-action dispute status (`EVIDENCE_WINDOW` on opened, `RESOLVED` on
   * resolved, `WITHDRAWN` on withdrawn). Declared free-form by the route, so
   * this stays open, but the named values are the ones it means.
   */
  disputeStatus: DisputeStatus;
  idempotencyKey: string;
  grounds?: DisputeGrounds;
  /** The rendered outcome, on `resolved`. The protocol also carries `SPLIT`. */
  outcome?: DisputeOutcome | 'SPLIT';
  initiatedByRole?: 'principal' | 'performer';
  schemaRef: FederationSchemaRef;
}

/**
 * Result of a federation dispute-protocol submission: the receiving Server's
 * acknowledgement, not a dispute resource.
 */
export interface DisputeProtocolResult {
  /** The receiver accepted the message. A refusal is a thrown 4xx, never a false here. */
  ack: true;
  /** Whether the receiver applied the transition, as opposed to acknowledging a no-op. */
  applied: boolean;
  /** Why the receiver did not apply it, when `applied` is false. */
  reason?: 'peer_unbound' | 'org_deactivated' | 'same_state' | (string & {});
  /** The receiver's signature over the acknowledgement under its federation key (ML-DSA-87 by default and ES384 on a FIPS-mode Server, as base64url without padding with ES384 as the P1363 `r||s`; lowercase hex under the Ed25519 key a Server before 4.0.0 signed with), or an empty string when that Server holds no federation key. */
  serverSignature: string;
  serverTimestamp: string;
  /** The schema the receiver resolved the message against. */
  schemaRef?: FederationSchemaRef;
  /** Suggested next API calls. */
  nextSteps?: NextStep[];
}


/**
 * Parameters for establishing a peer relationship with another AGLedger
 * instance. All four are required and the route refuses anything else: the
 * single-use `peeringToken` in the body is what admits the call, so the route
 * carries no other authentication. The token names the local org the peering
 * binds to, so the body names none.
 */
export interface PeerHandshakeParams {
  /**
   * The initiating Server's hub id (its `AGLEDGER_INSTANCE_ID`). Must be the
   * hub id the peering token was minted for, else 422 with the token left
   * unconsumed.
   */
  peerHubId: string;
  peerUrl: string;
  signingPublicKey: string;
  peeringToken: string;
}

/**
 * Result of a peer handshake: the receiver's side of the registration.
 *
 * `peerHubId` is the identifier every `/federation/v1/admin/peers/{peerHubId}`
 * path takes, in canonical lowercase. `peerId` is the receiver-local row id and
 * no admin path accepts it.
 */
export interface PeerHandshakeResult {
  /** Always true: a refusal is a thrown 4xx, never a false here. */
  peered: true;
  /** Receiver-local row id of the registration. */
  peerId: string;
  /** The hub id the registration is filed under, canonical lowercase. */
  peerHubId: string;
  /** Peer status as created (`active`). */
  status: string;
  serverSigningPublicKey: string;
  /**
   * The receiving Server's hub id (its `AGLEDGER_INSTANCE_ID`): name it as
   * `peerHubId` when you mint the reverse peering token on your Server. Null
   * when the receiver has no UUID instance id, in which case it cannot send you
   * anything until one is set.
   */
  serverHubId?: string | null;
  nextSteps?: NextStep[];
}


/** Query parameters for listing federation DLQ entries (admin). */
export interface ListFederationDlqParams {
  limit?: number;
  cursor?: string;
  /** Only the dead letters bound for this peer. */
  peerHubId?: string;
  /** Only the dead letters about this record. */
  recordId?: string;
}

/** A failed outbound federation message in the dead-letter queue. */
export interface FederationDlqEntry {
  id: string;
  /** The dead-lettered job's payload. */
  data: Record<string, unknown>;
  createdOn: string;
  firstFailedAt: string;
  /** Which federation delivery failed, or null when the job does not say. */
  kind: string | null;
  peerHubId: string | null;
  recordId: string | null;
  /** Delivery attempts the leg has made. Null when the Server holds no delivery row for the leg the job names. */
  attempts?: number | null;
  /** When the leg's last delivery attempt ran. Null with `attempts` null, or before any attempt. */
  lastAttemptedAt?: string | null;
  /** Why the leg's last delivery attempt failed (at most 1000 characters; 500 before Server 4.2.0). Null with `attempts` null. */
  lastError?: string | null;
}


/** Parameters for updating a webhook circuit breaker (admin). */
export interface UpdateCircuitBreakerParams {
  state: 'closed' | 'open' | 'half_open';
}

/** Result of a circuit breaker update. */
export interface CircuitBreakerResult {
  id: string;
  circuitState: string;
  consecutiveFailures: number;
  nextSteps?: NextStep[];
}


/** Parameters for updating agent identity. */
export interface UpdateAgentParams {
  agentClass?: AgentClass;
  ownerRef?: string | null;
  orgUnit?: string | null;
  description?: string;
  /** Public AgentCard URL (A2A). Pass null to clear. */
  agentCardUrl?: string | null;
  /**
   * Issuer URL of an external identity this agent answers to, matching a
   * registered trusted issuer. Set with `oidcSub`: a subject is unique only
   * within its issuer, and a half-set pair is refused. Pass null on both to
   * unbind.
   */
  oidcIss?: string | null;
  /** Subject claim of the external identity, verbatim as the IdP issues it. */
  oidcSub?: string | null;
}

/** Agent classification: personal (human-owned), system (always-on), team (shared), ephemeral (per-task). */
export type AgentClass = 'personal' | 'system' | 'team' | 'ephemeral';


/**
 * Full agent identity returned by the agents resource. Wire field is
 * `displayName` (not `name`); there is no `slug` or `updatedAt` on this surface.
 */
export interface AgentProfile {
  id: string;
  orgId: string | null;
  displayName: string;
  agentClass: string | null;
  agentCardUrl: string | null;
  ownerRef: string | null;
  orgUnit: string | null;
  description: string | null;
  /** Issuer of the external identity bound to this agent, or null when unbound. */
  oidcIss?: string | null;
  /** Subject of the external identity bound to this agent, or null when unbound. */
  oidcSub?: string | null;
  references?: Record<string, unknown>[];
  /** When an operator deactivated this agent, or null while it is active. */
  deactivatedAt?: string | null;
  /** The peer Server a federation-projected agent came from, or null for an agent this Server registered. Such a row cannot be named as `principalAgentId` or `performerAgentId`. */
  originPeerHubId?: string | null;
  /** On a federation-projected agent: the id its origin Server gave it, which that Server's Records name. Equal to `id` unless another agent here already held that id. */
  originAgentId?: string | null;
  createdAt: string;
  /** Suggested next API calls, on update. */
  nextSteps?: NextStep[];
}


/** An external reference linking an AGLedger entity to an external system. */
export interface EntityReference {
  id: string;
  system: string;
  refType: string;
  refId: string;
  displayName?: string | null;
  uri?: string | null;
  attributes?: Record<string, unknown> | null;
  createdAt: string;
  createdBy: string;
}

/**
 * An external reference as supplied by the caller, on record create or on the
 * append-only attach endpoints. Distinct from {@link EntityReference}, which is
 * what the API returns: `id`, `createdAt` and `createdBy` are server-assigned.
 */
export interface EntityReferenceInput {
  /** External system identifier: lowercase alphanumeric plus dots, hyphens, underscores. */
  system: string;
  /** Reference type within the system, e.g. `sales-order`, `ticket`. */
  refType: string;
  /** External identifier within the system. */
  refId: string;
  /** Human-readable label, snapshotted at attachment time and not refreshed. */
  displayName?: string;
  /** URL back to the source system. https only. */
  uri?: string;
  /** Flat key-value metadata: max 10 keys, max 4KB total. */
  attributes?: Record<string, unknown>;
}

/**
 * One match from a reverse lookup by external reference: which entity carries
 * the reference, and the reference itself.
 */
export interface ReferenceLookupMatch {
  entityType: 'record' | 'agent' | (string & {});
  entityId: string;
  reference: EntityReference;
}

/** Parameters for {@link ReferencesResource.lookup}. */
export interface ReferenceLookupParams extends CursorListParams {
  system: string;
  refType: string;
  refId: string;
}

/**
 * An entity's external references (`GET /v1/records/{id}/references`,
 * `GET /v1/agents/{id}/references`), and what an attach call returns.
 */
export interface EntityReferencesResult {
  data: EntityReference[];
  /** Org-admin cross-party reads only: the chain entry this read appended. */
  recordRead?: RecordReadCompletion;
  /** Suggested next API calls, on the writes. */
  nextSteps?: NextStep[];
}

/** A Record's delegation graph (`GET /v1/records/{id}/graph`). */
export interface RecordGraph {
  nodes: Array<{
    id: string;
    label?: string;
    status?: RecordStatus;
    performerAgentId?: string | null;
    chainDepth?: number;
  }>;
  edges: Array<{ source: string; target: string; type: 'delegation' | 'dependency' | (string & {}) }>;
  /** Org-admin cross-party reads only: the chain entry this read appended. */
  recordRead?: RecordReadCompletion;
}


/**
 * A row of the admin vault signing-key registry
 * (`GET /v1/admin/vault/signing-keys`).
 *
 * This route carries no public key: it is the operator's view of which keys
 * exist and when they signed. The verification keys an auditor needs, with
 * their SPKI material, come from the ungated `GET /v1/verification-keys`
 * (`VerificationKey`) instead.
 */
/**
 * Which signer this Server holds its vault key in, from
 * `GET /v1/admin/vault/signing-keys`. `local`: the Server holds the key material
 * itself, encrypted. `aws-kms`: the private key never leaves the external key
 * service, `keyArn` names it, and `maxSignsPerSecond` is the rate cap the
 * operator configured (null means uncapped).
 */
export interface VaultSigner {
  backend: 'local' | 'aws-kms' | (string & {});
  keyArn: string | null;
  maxSignsPerSecond: number | null;
}

/**
 * Response of `GET /v1/admin/vault/signing-keys`: every key the registry
 * holds, not a page. The route carries no cursor and `total` is the row
 * count; `signer` says where the active key lives.
 */
export interface VaultSigningKeyList {
  data: VaultSigningKey[];
  total: number;
  signer: VaultSigner;
  recordRead?: RecordReadCompletion;
  nextSteps?: NextStep[];
}

export interface VaultSigningKey {
  /** SHA-256 fingerprint of the public key, 16 hex characters. Not a UUID. */
  keyId: string;
  algorithm: string;
  status: 'active' | 'retired';
  /**
   * Earliest instant an entry signed by this key may carry. Derived from the
   * chain at registration, so never later than the first entry the key signed.
   */
  activatedAt: string;
  /**
   * When this key stopped signing, or null while it is still active. An entry
   * written after it is a chain break (`key_expired`), which an offline
   * verifier reports as `CHAIN_KEY_EXPIRED`.
   */
  retiredAt: string | null;
  /**
   * The last chain entry this key signed within the last 300s, or null when it
   * signed nothing in that window. Bounded on purpose. A recent value proves a
   * process still holds the key; null does NOT prove the opposite, since an
   * idle process and one that only signs webhooks, certs or Receipts both
   * leave it null. `GET /health` on each process is the check that answers it.
   */
  lastSignedAt: string | null;
  /**
   * Whether the key-trust walk reaches this key. `anchored`: a signed statement
   * links it to a key this process holds. `unanchored`: nothing signed admits
   * it, and entries under it break as `signing_key_unanchored`. `undecided`:
   * the only path runs through a statement signed under an algorithm this host
   * cannot compute (Ed25519 history on a FIPS host); verify it off-host.
   */
  trust?: 'anchored' | 'unanchored' | 'undecided' | (string & {});
  /** The key whose succession statement admitted this one; null for a genesis key and for an unanchored one. */
  admittedBy?: string | null;
}

/** One entry of `VaultSigningKeyRotation.activeKeys`. */
export interface VaultActiveSigningKey {
  keyId: string;
  algorithm: string;
  activatedAt: string;
  /** See `VaultSigningKey.lastSignedAt`: same bounded window, same caveat. */
  lastSignedAt: string | null;
}

/**
 * What `POST /v1/admin/vault/signing-keys/rotate` answers. It reports on the
 * key the answering process holds; it does not return a registry row, so it
 * shares no shape with `VaultSigningKey`.
 */
export interface VaultSigningKeyRotation {
  /** The key this process holds, now active. */
  newKeyId: string;
  /**
   * `staged` when this call registered the key; `already_active` when it was
   * already in the registry, which is the answer after the process registered
   * it at boot.
   */
  status: 'staged' | 'already_active';
  /** Every key currently able to sign, with its bounded `lastSignedAt`. */
  activeKeys: VaultActiveSigningKey[];
  nextSteps?: NextStep[];
}

/**
 * What `POST /v1/admin/vault/signing-keys/{keyId}/retire` answers. Like
 * `VaultSigningKeyRotation` it reports on the act, not on a registry row, so
 * it shares no shape with `VaultSigningKey`.
 */
export interface VaultSigningKeyRetirement {
  retiredKeyId: string;
  /**
   * SHA-256 (hex) of the retired key's SPKI DER: `sha256:<this>` is its entry
   * in `VAULT_DISTRUSTED_KEYS` or `VAULT_TRUST_ANCHORS`.
   */
  retiredSpkiSha256?: string;
  /**
   * The published upper bound of this key's window. When `alreadyRetired` is
   * true this is the original retirement, which does not move.
   */
  retiredAt: string;
  /** The last chain entry this key signed before it was retired. */
  lastSignedAt: string | null;
  /**
   * True when the key was already retired before this call. A forced call on
   * such a key still writes a forced closure (when the trust walk reaches the
   * key and no forced closure already closes it) and revokes the certs; an
   * unforced one only signs a retirement no closure signed.
   */
  alreadyRetired?: boolean;
  /**
   * Keys this process trusted before a forced retirement and no longer does:
   * every key the trust walk reached before the forced closure and does not
   * reach after it. Their rows are retired and their certs revoked in the same
   * transaction. Always empty on an unforced retirement.
   */
  unanchoredKeyIds?: string[];
  /**
   * SHA-256 (hex) of the closure statement's payload, also named in the
   * `KEY_ROTATED` chain entry. Null when no closure was written: a key nothing
   * anchored, or a forced call on a key a forced closure already closes.
   */
  closureDigest?: string | null;
  /**
   * Unexpired ephemeral certs the retirement revoked, in the same transaction:
   * on a forced retirement, every one minted by this key or by a key in
   * `unanchoredKeyIds`; always 0 on an unforced one, whose certs lapse on
   * their own TTL. Holders mint replacements with `POST /v1/auth/oidc/cert`
   * (an {@link oidcCertCredential} re-exchanges on the 401 by itself).
   */
  revokedCertCount?: number;
  /**
   * The history seal this retirement wrote, or null. Written with the closure
   * statement when the retired key's algorithm is not ML-DSA, this process
   * signs with ML-DSA and the key has no seal yet: one signature over an RFC
   * 9162 Merkle root of every chain's tip, so the history the retired
   * algorithm signed stays bound to a post-quantum signature. Null whenever
   * `closureDigest` is. `compliance.getHistorySealProof()` returns one
   * chain's inclusion proof.
   */
  historySeal?: { id: string; treeSize: number; rootHash: string } | null;
  /**
   * The algorithm this process signs with, when that is why the retired key
   * has no history seal: neither it nor the retired key is ML-DSA (ES384 on a
   * FIPS-mode host), and a seal is an ML-DSA signature. Null when this process
   * signs with ML-DSA or the retired key is an ML-DSA key.
   */
  historyUnsealedUnder?: string | null;
  /** Every key still able to sign. Retiring the only active key is refused. */
  activeKeys: VaultActiveSigningKey[];
  nextSteps?: NextStep[];
}

/** Parameters for `admin.vault.signingKeys.retire()`. */
export interface RetireVaultSigningKeyParams {
  /**
   * Retire without waiting for the quiet period. For a compromised key, where
   * continuing to accept its signatures is worse than the gap.
   */
  force?: boolean;
}

/**
 * What the object store behind the anchor bucket was observed to support.
 * Every field is `unknown` until something probed it, so an `unknown` is
 * "not yet determined", never "not supported".
 */
export interface VaultAnchorPosture {
  /** Whether the store honours `If-None-Match: *` create-only writes. */
  conditionalWrites: 'unknown' | 'supported' | 'unsupported';
  /** Whether a key's versions can be counted. */
  versioning: 'unknown' | 'supported' | 'unsupported';
  objectLock: 'unknown' | 'enabled' | 'disabled' | 'not_requested' | 'unsupported';
  /** The answers above in a sentence, including what was not detected. */
  note: string;
}

/**
 * Evidence that the chain was rewound, or `null` when none was recorded.
 * `acknowledgedAt === null` while chain writes are still refused.
 */
export interface VaultRewindState {
  /** When the evidence was recorded. */
  detectedAt: string;
  /**
   * What found it: `anchor_write` (a create-only anchor write was refused and
   * the stored payload differed), `anchor_verify` (an anchor key holds two
   * anchor documents of its position over different chain tips),
   * `anchor_reconcile` (the bucket holds a position this database does not),
   * or `acknowledgement_check` (findings that read acknowledged by an
   * acknowledgement that does not count, recorded again by the acknowledge
   * route so it covers them). `unknown` only for a row written by something
   * other than this Server.
   */
  source: 'anchor_write' | 'anchor_verify' | 'anchor_reconcile' | 'acknowledgement_check' | 'unknown';
  /** The finding itself, in the shape the source produced it. */
  evidence: Record<string, unknown>;
  /** When an operator acknowledged, or null while writes are refused. */
  acknowledgedAt: string | null;
  /** The API key id that acknowledged. */
  acknowledgedBy: string | null;
}

/**
 * A rewind finding no acknowledgement covers yet, in
 * {@link VaultRewindOpenFindings.sample}.
 */
export interface VaultRewindOpenFinding {
  recordId?: string;
  /** The database's chain head for the record when found (0 when it held nothing). Covered positions are above this. */
  loPosition?: number;
  /** The highest anchored position the finding covers. */
  hiPosition?: number;
  finding?: 'rewound' | 'missing_locally' | 'fork';
  /** What found it, in the vocabulary of {@link VaultRewindState.source}. */
  source?: string;
  firstSeenAt?: string;
  /**
   * Null for a finding no acknowledgement has touched. Set when the finding's
   * row reads acknowledged and the acknowledgement it names covers nothing
   * (`reason` says why), so chain writes are refused over it like any open
   * finding.
   */
  acknowledgement?: { epochEntryId: string; reason: string } | null;
  /**
   * Set when an acknowledgement recorded before this finding holds its
   * position (the same finding acknowledged earlier and recorded open again,
   * or a range acknowledged around this fork). That acknowledgement does not
   * cover it; the next one does. Shown only when a `RESTORE_EPOCH` this Server
   * signed, verified by the answering process, lists that range; null
   * otherwise.
   */
  previousAcknowledgement?: {
    /** The `RESTORE_EPOCH` entry the earlier acknowledgement wrote. */
    epochEntryId: string;
    acknowledgedAt: string;
    /** The range the earlier acknowledgement covered, above this position. */
    loPosition: number;
    hiPosition: number;
    /** The operator's note, as that `RESTORE_EPOCH` signs it. */
    note: string | null;
    /**
     * Why this finding is open over it, rendered by the Server from a fixed
     * cause code: the answering process's signing key gate, why the
     * acknowledgement stopped counting, or new evidence.
     */
    reopenedBecause: string;
  } | null;
}

/**
 * The findings the next `admin.vault.rewind.acknowledge()` would cover and sign
 * into its `RESTORE_EPOCH` entry. Read them before acknowledging: a finding
 * here that no detection in `state.evidence` or the SIEM stream accounts for
 * was written to this database by something other than a detection.
 */
export interface VaultRewindOpenFindings {
  count?: number;
  /** Up to 100 of them, oldest first. */
  sample?: VaultRewindOpenFinding[];
}

/** What `GET /v1/admin/vault/rewind` answers. */
export interface VaultRewindStatus {
  /** True when chain writes are refused right now. */
  blocked: boolean;
  state: VaultRewindState | null;
  posture: VaultAnchorPosture;
  openFindings?: VaultRewindOpenFindings;
  nextSteps?: NextStep[];
}

/** Parameters for `admin.vault.rewind.acknowledge()`. */
export interface AcknowledgeVaultRewindParams {
  /** What was reconciled and by whom. Written into the chain entry. */
  note?: string;
}

/** What `POST /v1/admin/vault/rewind/acknowledge` answers. */
export interface VaultRewindAcknowledgement {
  /** True when this call lifted the refusal, false when it was already lifted. */
  acknowledged: boolean;
  /** The `RESTORE_EPOCH` entry this call appended, or null when none was. */
  epochEntryId: string | null;
  /** How many findings this call covered, each listed in the `RESTORE_EPOCH` entry. 0 when it was already acknowledged. */
  coveredFindings?: number;
  state: VaultRewindState | null;
  nextSteps?: NextStep[];
}

/** One record where the bucket and this database disagree. */
export interface VaultAnchorReconcileFinding {
  recordId: string;
  /** Highest position anchored in the bucket for this key. */
  anchoredPosition: number;
  /** This database's chain head for the same key, or null when it holds none. Null on a `fork`, which is about one anchored position, not the head. */
  databasePosition: number | null;
  finding: 'rewound' | 'missing_locally' | 'fork';
  /** True when an acknowledged rewind covers this finding, so it does not refuse writes. Unacknowledged findings are listed first. */
  acknowledged?: boolean;
  /** True when the anchor this finding rests on is hidden behind a delete marker. */
  hidden?: boolean;
  /**
   * The issuer the anchor was signed for, when it is not this Server's current
   * `AGLEDGER_EXTERNAL_URL`. Annotation only: the finding refuses writes like
   * any other until acknowledged or the configuration is fixed. Absent on
   * acknowledged findings.
   */
  signedForIssuer?: string | null;
  /**
   * Present when the finding is about an org's SCITT log rather than a chain:
   * `recordId` is then the key the log is recorded under, and the positions are
   * tree sizes.
   */
  scittOrgId?: string;
}

/** An anchor key hidden behind a delete marker, in {@link VaultAnchorReconcileResult.hiddenAnchors}. */
export interface VaultHiddenAnchor {
  recordId: string;
  chainPosition: number;
  storedVersions: number;
  /** Whether the hidden version matches this database, or null when that could not be told. */
  matchesDatabase: boolean | null;
}

/** Parameters for `admin.vault.anchors.reconcile()`. */
export interface ReconcileVaultAnchorsParams {
  /** Key cap for this walk. Defaults to the built-in cap the result reports. */
  maxKeys?: number;
  /** Time budget for this walk, in milliseconds. */
  deadlineMs?: number;
}

/**
 * What `POST /v1/admin/vault/anchors/reconcile` answers. The counters are
 * complete for the walk that ran; `findings` is a capped sample of it, so a
 * short `findings` beside a large `rewound` is the cap, not a disagreement.
 */
export interface VaultAnchorReconcileResult {
  /**
   * `disabled`: anchoring is off and nothing was compared. `ok`: the whole
   * prefix was read and nothing is past this database. `incomplete`: nothing
   * that refuses writes in what was read, but the walk stopped before reading
   * everything or could not tell whether an acknowledgement covers some
   * evidence (`truncatedReason` says which). `acknowledged`: there are
   * findings and an acknowledgement covers every one, so writes are not
   * refused. `anchors_missing`: no anchored position is past this database, and
   * anchors this Server recorded as written are gone from the bucket
   * (`missingInBucket`); writes are not refused, since the database holds those
   * positions. `findings`: at least one finding no acknowledgement covers, and
   * chain writes are now refused.
   */
  status: 'disabled' | 'ok' | 'incomplete' | 'acknowledged' | 'findings' | 'anchors_missing';
  /** Objects read under this Server's anchor prefix. */
  scannedKeys: number;
  recordsInBucket: number;
  /** Records whose highest anchored position is past this database's head. */
  rewound: number;
  /** Records anchored in the bucket that this database holds nothing for. */
  missingLocally: number;
  /** Anchor keys a delete marker hides. Not a write refusal on its own; `hiddenAnchors` names each one. */
  hidden?: number;
  /** Each anchor counted under `hidden`, at most 100. */
  hiddenAnchors?: VaultHiddenAnchor[];
  /** Positions anchored twice over different chain tips that no acknowledgement covers. */
  forked?: number;
  /** Findings of any kind an acknowledged rewind covers. They do not refuse writes. */
  acknowledged?: number;
  /**
   * Anchors this Server recorded as written whose key the bucket holds no
   * version of (deleted outright). Does not refuse writes. A hidden anchor is
   * counted under `hidden`, not here.
   */
  missingInBucket?: number;
  /** Each anchor counted under `missingInBucket`, at most 100, vault checkpoints first. */
  missingAnchors?: Array<{ recordId: string; chainPosition: number; landedAt: string; scittOrgId?: string }>;
  /** The SCITT tree head anchors on their own; every count here is also in the totals above. */
  scitt?: {
    scannedKeys: number;
    logsInBucket: number;
    rewound: number;
    missingLocally: number;
    forked: number;
    acknowledged: number;
    hidden: number;
    unverified: number;
    missingInBucket: number;
  };
  unverified: number;
  findings: VaultAnchorReconcileFinding[];
  /** True when the walk stopped on its key cap or its time budget. */
  truncated: boolean;
  /** Which bound ended the walk, or null when it ran to completion. */
  truncatedReason: string | null;
  keyLimit: number;
  deadlineMs: number;
  posture: VaultAnchorPosture;
  nextSteps?: NextStep[];
}

/**
 * One anchor object in the bucket for a Record (`GET /v1/admin/vault/anchors`).
 * The listing always returns the complete set; it does not page.
 */
export interface VaultAnchor {
  /** Object key in the anchor bucket. */
  key?: string;
  /** The chain position this key anchors. */
  chainPosition?: number;
  /** When the newest stored version was written. */
  lastModified?: string | null;
  /** Size of the newest stored version in bytes. */
  size?: number | null;
  /**
   * Stored versions of this key. More than one means the position was anchored
   * more than once, which `anchors.verify()` reports as a `fork`. 1 on a store
   * that does not answer ListObjectVersions.
   */
  versions?: number;
  /**
   * True when a delete marker hides this key: a plain read answers NoSuchKey
   * while the stored versions remain. Nothing the Server does deletes an anchor.
   */
  hidden?: boolean;
}

/**
 * Result of verifying vault trust anchors: one row per checkpoint compared
 * against its object-store anchor.
 */
export interface VaultAnchorVerifyResult {
  data: VaultAnchorVerifyRow[];
  /** Suggested next API calls. */
  nextSteps?: NextStep[];
}

/** One checkpoint-versus-anchor comparison in a {@link VaultAnchorVerifyResult}. */
export interface VaultAnchorVerifyRow {
  recordId?: string;
  chainPosition?: number;
  /**
   * True only for `outcome: 'verified'`. Branch on {@link outcome}, not on
   * this: ten distinct situations answer false, four of them are findings, and
   * two (`missing_or_hidden`, `s3_error`) compared nothing.
   */
  match?: boolean;
  /**
   * What the comparison found. `verified`: the newest anchor document matches
   * the database checkpoint and no other anchor document of the key commits to
   * another chain tip. `tamper`: the anchored checkpoint commits to a different
   * chain tip or its envelope does not verify. `fork`: the key holds two anchor
   * documents of this position over different chain tips, and chain writes are
   * refused. `superseded`: a `tamper` or `fork` inside a rewind an operator
   * already acknowledged, in an anchor written no later than that
   * acknowledgement; not a finding. `hidden`: a delete marker hides the key and
   * the store still holds its version; a finding, and not a reason chain writes
   * stop. `no_such_key`: the checkpoint exists, its anchor object does not, and
   * no stored version is hidden. `missing_or_hidden`: a plain read answers
   * NoSuchKey and the versions could not be listed, so which of the two cannot
   * be told (`versionsNote` says why); verify again once the listing answers.
   * `empty_body`: the object exists and is empty. `s3_error`: the object store
   * could not be read, so nothing was compared. `no_checkpoint`: the record has
   * no checkpoint row at the requested position. `anchoring_disabled`:
   * anchoring is turned off on the Server, so no anchor was ever written.
   */
  outcome?:
    | 'verified'
    | 'tamper'
    | 'fork'
    | 'superseded'
    | 'hidden'
    | 'no_such_key'
    | 'missing_or_hidden'
    | 'empty_body'
    | 's3_error'
    | 'no_checkpoint'
    | 'anchoring_disabled'
    | 'deleted'
    | (string & {});
  /** Human-readable expansion of {@link outcome}. */
  detail?: string;
  /**
   * How many versions of this anchor key the store holds; more than one means
   * the position was anchored more than once. Null when the store could not be
   * asked, which `versionsNote` explains.
   */
  storedVersions?: number | null;
  /** Why `storedVersions` is null. Null itself when the count was read. */
  versionsNote?: string | null;
  /**
   * On `tamper` and `fork`: the issuer the compared anchor was signed for, when
   * it is not this Server's current `AGLEDGER_EXTERNAL_URL`. Annotation only.
   */
  signedForIssuer?: string | null;
}

/**
 * Job state for an asynchronous vault integrity scan.
 *
 * Open-ended on purpose: the job queue owns this vocabulary and may extend it.
 * Branch on `completed` and `failed`, and treat anything else as still
 * running.
 */
export type VaultScanState =
  | 'created'
  | 'active'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'retry'
  | (string & {});

/**
 * When the checkpoint sweep runs, and when it last did.
 *
 * Checkpoints are written on a schedule, not per Record, so a fresh install
 * legitimately returns an empty checkpoint list until the first sweep fires
 * no matter how many Records it holds, and a scan reports `healthy: true`
 * throughout that window. Read this before concluding checkpoints are missing.
 */
export interface VaultCheckpointingSchedule {
  /** Schedule the Server runs the checkpoint sweep on, as a cron expression in UTC. */
  cron: string;
  /** Cadence in minutes derived from `cron`. Null when the schedule is not a fixed interval. */
  intervalMinutes: number | null;
  /** ISO 8601 timestamp of the next scheduled sweep, or null. */
  nextRunAt: string | null;
  /** ISO 8601 timestamp of the most recent checkpoint, or null before the first sweep. */
  lastCheckpointAt: string | null;
  /** Where the Server read the schedule from: `worker` (the live schedule) or `config` (its configured default). */
  source: 'worker' | 'config' | (string & {});
  /** Whether checkpoint anchoring is enabled at all. */
  anchoringEnabled: boolean;
}

/**
 * Why a record chain or a record-less chain broke in a vault scan. Open: the
 * Server may add codes, and an unknown one still type-checks. The meanings
 * match {@link AuditChainIntegrityReasonCode}; `schema_chain_missing_for_subjects`
 * is schema-chain only, and `verification_error` is a walk that could not run.
 * `accounted_checkpoint_only` is a chain with no entry whose only checkpoints
 * are ones a `VAULT_DISTRUSTED_KEYS` entry accounts for (see
 * {@link VaultScanResult.distrustedCheckpoints}): nothing vouches for it. On a
 * record-less chain it is reported for the platform-ops chain only. Every
 * reason is a break: a chain this host could not check (an entry under an
 * algorithm it cannot compute) is in {@link VaultScanResult.uncheckedRecords}
 * or {@link VaultScanGlobalChains.uncheckedChains} instead, and
 * `unsupported_algorithm` remains a {@link VaultScanFirstFindingReason}.
 */
export type VaultScanBreakReason =
  | 'chain_broken_at'
  | 'payload_drift'
  | 'oidc_actor_drift'
  | 'cert_actor_drift'
  | 'cert_window_drift'
  | 'cert_expired'
  | 'cert_missing'
  | 'agent_signature_invalid'
  | 'signature_invalid'
  | 'signing_key_unknown'
  | 'signature_missing'
  | 'signing_key_unpublished'
  | 'signing_key_unanchored'
  | 'signing_key_drift'
  | 'key_expired'
  | 'key_not_yet_active'
  | 'audit_vault_row_missing_for_checkpoint'
  | 'checkpoint_hash_mismatch'
  | 'checkpoint_signature_invalid'
  | 'checkpoint_key_unknown'
  | 'checkpoint_key_unanchored'
  | 'checkpoint_unsigned'
  | 'checkpoint_claim_mismatch'
  | 'checkpoint_key_expired'
  | 'checkpoint_key_not_yet_active'
  | 'checkpoint_accounted_run_exceeded'
  | 'schema_chain_missing_for_subjects'
  | 'accounted_checkpoint_only'
  | 'verification_error'
  | 'signing_key_distrusted'
  | 'batch_unattested'
  | 'batch_leaf_mismatch'
  | 'batch_head_invalid'
  | 'actor_drift'
  | (string & {});

/**
 * The reason on a {@link VaultScanFirstFinding}: a key-window or
 * unsupported-algorithm entry, or one a `VAULT_DISTRUSTED_KEYS` key signed that
 * its distrust entry accounts for (`signing_key_distrusted`). None of these
 * withholds a checkpoint on its own.
 */
export type VaultScanFirstFindingReason = 'key_expired' | 'key_not_yet_active' | 'unsupported_algorithm' | 'signing_key_distrusted';

/**
 * An earlier finding in a chain the scan reports broken further on. The
 * `reason` and `brokenAt` beside it name the hash, link, drift or signature
 * break that withholds the chain's checkpoint; this names the first entry
 * before it that was outside its key's window, under an algorithm the build
 * cannot verify, or signed by a distrusted key its distrust entry accounts for.
 */
export interface VaultScanFirstFinding {
  brokenAt: number;
  reason: VaultScanFirstFindingReason;
}

/** A broken-record finding from a vault scan. */
export interface VaultScanBrokenRecord {
  recordId: string;
  brokenAt: number;
  reason: VaultScanBreakReason;
  expectedEntries?: number;
  /** An earlier key-window, unsupported-algorithm or accounted-for distrusted entry in the same chain, when there was one. */
  firstFinding?: VaultScanFirstFinding;
}

/**
 * A broken record-less chain from a full vault scan: either the single
 * platform-ops chain (`admin`) or one org's schema-registration chain (`schema`).
 */
export interface VaultScanBrokenChain {
  /** `admin` is the single platform-ops chain; `schema` is one org's schema chain. */
  chain: 'admin' | 'schema';
  /** The org whose schema chain broke; null for the platform-ops chain and platform-level schema events. */
  orgId: string | null;
  brokenAt: number;
  /**
   * Same failure taxonomy as `VaultScanBrokenRecord.reason`, including the
   * schema-chain-only `schema_chain_missing_for_subjects`. Open, so a code the
   * Server adds later is not a compile break.
   */
  reason: VaultScanBreakReason;
  /** An earlier key-window, unsupported-algorithm or accounted-for distrusted entry in the same chain, when there was one. */
  firstFinding?: VaultScanFirstFinding;
}

/**
 * A record chain a vault scan could not check on its host: an entry is signed
 * under an algorithm the host cannot compute (Ed25519 or ML-DSA history on a
 * FIPS host). Not a finding. Verify it off-host from its audit export or a
 * vault dump.
 */
export interface VaultScanUncheckedRecord {
  recordId: string;
  /** Chain position of the first entry this host cannot check. */
  position: number;
}

/** A record-less chain a vault scan could not check on its host. Not a finding. */
export interface VaultScanUncheckedChain {
  /** `admin` is the single platform-ops chain; `schema` is one org's schema chain. */
  chain: 'admin' | 'schema';
  /** The org whose schema chain it is; null for the platform-ops chain and platform-level schema events. */
  orgId: string | null;
  /** Chain position of the first entry this host cannot check. */
  position: number;
}

/**
 * The record-less chains a full scan walks: the platform-ops chain
 * (admin key + account events) and each org's schema-registration chain. These
 * have no `records` row, so the per-record scan cannot see them; a tamper here
 * folds into `VaultScanResult.healthy`. Absent on a `recordIds`-scoped scan.
 */
export interface VaultScanGlobalChains {
  /** Record-less chains walked (buckets with at least one entry). */
  total: number;
  verified: number;
  broken: number;
  /** Subset of `broken`, broken on per-entry signature verification. */
  signatureErrors: number;
  /**
   * Chains holding an entry under an algorithm this host cannot compute. Not
   * checked here and not findings; each is listed in `uncheckedChains`.
   */
  unsupportedAlgorithm?: number;
  /**
   * The chains `unsupportedAlgorithm` counts, capped at 100: not checked on
   * this host, not findings, and not in `brokenChains`.
   */
  uncheckedChains?: VaultScanUncheckedChain[];
  /** True when `unsupportedAlgorithm` counts more chains than `uncheckedChains` lists (the first 100). */
  uncheckedChainsTruncated?: boolean;
  /** Capped at 100 entries; `brokenChainsTruncated === true` means more broke. Every entry is a break. */
  brokenChains: VaultScanBrokenChain[];
  brokenChainsTruncated: boolean;
  /**
   * Record-less chains whose only findings are entries a distrusted key signed
   * that its distrust entry accounts for. Not in `verified` or `broken`; each
   * entry is in the top-level {@link VaultScanResult.distrustedEntries}.
   */
  distrustedSigned?: number;
}

/**
 * Why the cross-party read log broke for one org. Open, so a code the Server
 * adds later is not a compile break. `leaf_signature_missing`,
 * `leaf_key_unanchored`, `checkpoint_unsigned` and `checkpoint_key_unanchored`
 * are the read-log twins of the vault chain's `signature_missing`,
 * `signing_key_unanchored`, `checkpoint_unsigned` and `checkpoint_key_unanchored`.
 * `leaf_key_expired` / `leaf_key_not_yet_active` and `checkpoint_key_expired` /
 * `checkpoint_key_not_yet_active` are a leaf or checkpoint written outside its
 * signing key's published window, the read-log twins of `key_expired` /
 * `key_not_yet_active`.
 */
export type OrgReadsBreakReason =
  | 'leaf_index_gap'
  | 'leaf_hash_mismatch'
  | 'leaf_claim_mismatch'
  | 'leaf_signature_invalid'
  | 'leaf_key_unknown'
  | 'leaf_key_unanchored'
  | 'leaf_signature_missing'
  | 'leaf_key_not_yet_active'
  | 'leaf_key_expired'
  | 'checkpoint_leaf_count_mismatch'
  | 'checkpoint_root_mismatch'
  | 'checkpoint_claim_mismatch'
  | 'checkpoint_signature_invalid'
  | 'checkpoint_key_unknown'
  | 'checkpoint_key_unanchored'
  | 'checkpoint_unsigned'
  | 'checkpoint_key_not_yet_active'
  | 'checkpoint_key_expired'
  | 'verification_error'
  | 'leaf_actor_drift'
  | 'leaf_context_drift'
  | (string & {});

/** One org whose cross-party read log broke in a vault scan. */
export interface VaultScanBrokenOrg {
  orgId: string;
  reason: OrgReadsBreakReason;
  /** The leaf index or checkpoint tree size the finding localizes to. */
  at: number;
}

/**
 * A read-log leaf or checkpoint a `VAULT_DISTRUSTED_KEYS` key signed that the
 * vault scan lists as accounted for rather than broken.
 */
export interface VaultScanOrgReadsDistrustedEntry {
  orgId?: string;
  kind?: 'leaf' | 'checkpoint';
  /** The leaf index, or the checkpoint's tree size. */
  at?: number;
  keyId?: string;
}

/**
 * The cross-party read log (`org_admin_reads` and its signed Merkle
 * checkpoints), walked whole on a full scan: each leaf against its hash, its
 * signed claim, its signature and its key's signed window, and each checkpoint
 * against the Merkle root over the leaves it covers, its signed claim, its
 * signature and its key's signed window. A break here fails `healthy`; what a
 * `VAULT_DISTRUSTED_KEYS` entry accounts for is listed in
 * {@link distrustedEntries} and does not.
 */
export interface VaultScanOrgAdminReads {
  /** Orgs with at least one leaf or checkpoint. */
  orgs?: number;
  leaves?: number;
  checkpoints?: number;
  /** Orgs with at least one finding; one finding is reported per org, the first met. */
  broken?: number;
  /** Orgs whose leaves this host cannot verify (algorithm not available here). Not in `broken`. */
  unsupportedAlgorithm?: number;
  /**
   * Orgs whose only findings are leaves or checkpoints a `VAULT_DISTRUSTED_KEYS`
   * entry accounts for. Not in `broken`; each is in {@link distrustedEntries}.
   */
  distrustedSigned?: number;
  /**
   * The read-log leaves and checkpoints a `VAULT_DISTRUSTED_KEYS` key signed
   * and the database wrote inside what that entry and the retirement a key this
   * Server trusts signed for it account for, as the walk met them before its
   * org's first finding (the walk stops an org at its first finding). Capped at
   * 100; {@link distrustedEntriesTotal} is the full count listed. Never verified
   * and never evidence: such a checkpoint's root is not compared. Not folded
   * into `broken` or `VaultScanResult.healthy`. One such a key signed after
   * that retirement is not listed: under a key still anchored it is
   * `leaf_key_expired` or `checkpoint_key_expired`, under one the distrust
   * entry leaves unanchored it is `leaf_key_unanchored` or
   * `checkpoint_key_unanchored`, and either is a break.
   */
  distrustedEntries?: VaultScanOrgReadsDistrustedEntry[];
  distrustedEntriesTotal?: number;
  /** Capped at 100 entries. */
  brokenOrgs?: VaultScanBrokenOrg[];
  /** True when an org held more leaves than one walk reads; its checkpoints past that point were not checked. */
  truncated?: boolean;
}

/** Scan findings, present once `state === 'completed'`, otherwise null. */
export interface VaultScanResult {
  recordsScanned: number;
  verified: number;
  broken: number;
  signatureErrors: number;
  /**
   * Record chains this host cannot verify because the key's algorithm is not
   * available to it (Ed25519 history on a FIPS host). Not in `broken` and not
   * in `healthy`; each is listed in {@link uncheckedRecords}. Verify them
   * off-host with the offline verifier.
   * A chain that also breaks at or after that entry is in `broken` instead,
   * with `firstFinding` naming the unsupported entry.
   */
  unsupportedAlgorithm?: number;
  /**
   * True iff `broken === 0`, `signatureErrors === 0`, `globalChains.broken === 0`,
   * `recordsMissingChain === 0`, `orgAdminReads.broken === 0`, every
   * `keyRegistry.findings` item is `standing` and `historySeals` has no
   * finding: nothing the scan found is
   * unaccounted for. The single field to branch on. It does not fold in
   * `unsupportedAlgorithm` (chains this host could not check at all), nor
   * {@link distrustedEntries}, {@link distrustedCheckpoints},
   * `orgAdminReads.distrustedEntries` and `keyRegistry.distrustedStatements`
   * (what a leaked key signed before a key this Server trusts retired it, which
   * the operator's `VAULT_DISTRUSTED_KEYS` entry accounts for and which is
   * never verified).
   */
  healthy: boolean;
  /**
   * Records carrying no chain entry and no checkpoint at all, counted on a full
   * scan. One whose only checkpoints are ones a `VAULT_DISTRUSTED_KEYS` entry
   * accounts for is in `brokenRecords` as `accounted_checkpoint_only` instead. A `recordIds`-scoped scan reports 0, and so does a scan whose check
   * did not complete, which says so in its errors. Every create path appends
   * its first entry inside the create transaction, so a record with none is an
   * anomaly rather than a young record.
   */
  recordsMissingChain: number;
  /** Ids behind {@link recordsMissingChain}, newest first, capped at 100. */
  missingChainRecords: string[];
  /**
   * The record chains `broken` counts, capped at 100. Every entry is a break:
   * a chain this host could not check is in {@link uncheckedRecords} instead.
   */
  brokenRecords: VaultScanBrokenRecord[];
  brokenRecordsTruncated: boolean;
  /**
   * The record chains {@link unsupportedAlgorithm} counts, capped at 100: an
   * entry is signed under an algorithm this host cannot compute, so the chain
   * was not checked here. None is a finding. Verify each off-host from its
   * audit export or a vault dump.
   */
  uncheckedRecords?: VaultScanUncheckedRecord[];
  /** True when `unsupportedAlgorithm` counts more record chains than `uncheckedRecords` lists (the first 100). */
  uncheckedRecordsTruncated?: boolean;
  /**
   * Record chains whose only findings are entries a `VAULT_DISTRUSTED_KEYS`
   * key signed before a key this Server trusts retired it
   * (`signing_key_distrusted`). Accounted for, never verified: not in
   * `verified`, `broken` or `healthy`. A chain that also carries any other
   * break is in `broken`.
   */
  distrustedSigned?: number;
  /**
   * Every chain entry the scan passed that such a key signed before that
   * retirement, capped at 100; {@link distrustedEntriesTotal} is the full
   * count. An export of a chain carrying one answers `chainIntegrity: false`
   * with `signing_key_distrusted`. An entry the key signed after the
   * retirement, or under a distrusted key no trusted key has retired, keeps
   * its break instead.
   */
  distrustedEntries?: VaultScanDistrustedEntry[];
  distrustedEntriesTotal?: number;
  /**
   * The vault checkpoints, of a record chain or a record-less one, that the
   * scan set aside: each signed by a `VAULT_DISTRUSTED_KEYS` key and written
   * inside what that entry and the retirement a key this Server trusts signed
   * for it account for, and each above the newest checkpoint of its chain that
   * is not one. Such a checkpoint below that one is never read, and a chain
   * whose checkpoint cross-check reports a finding lists none. Capped at 100;
   * {@link distrustedCheckpointsTotal} is the full count set aside. `position`
   * is the chain position the checkpoint covers.
   *
   * Never evidence: each chain is cross-checked against the newest checkpoint
   * that is not one, and none of these moves `verified`, `broken` or
   * `healthy`. More than 1000 of them above that checkpoint is a counted finding instead
   * (`checkpoint_accounted_run_exceeded`), and a chain with no entry whose only
   * checkpoints are such is broken (`accounted_checkpoint_only`). A checkpoint
   * such a key signed after that retirement is not listed: under a key still
   * anchored it is `checkpoint_key_expired`, under one the distrust entry
   * leaves unanchored it is `checkpoint_key_unanchored`.
   */
  distrustedCheckpoints?: VaultScanDistrustedEntry[];
  distrustedCheckpointsTotal?: number;
  /** Record-less chain findings. Present on a full scan; absent on a `recordIds`-scoped scan. */
  globalChains?: VaultScanGlobalChains;
  /** Cross-party read log findings. Present on a full scan; null or absent on a `recordIds`-scoped scan. */
  orgAdminReads?: VaultScanOrgAdminReads | null;
  /**
   * The trust walk over the vault key registry and its signed statements, run
   * fresh from the scanning process's own key. A finding fails `healthy`. Null
   * on a `recordIds`-scoped scan.
   */
  keyRegistry?: VaultScanKeyRegistry | null;
  /**
   * The history seals, each checked against the live chains. Every finding
   * fails `healthy`. Null on a `recordIds`-scoped scan, or when the check did
   * not complete (the job's errors say why).
   */
  historySeals?: VaultScanHistorySeals | null;
  /**
   * Checkpoint sweep schedule at the time of the scan. Read it before treating
   * an absent checkpoint as a finding: `lastCheckpointAt` is null on any
   * install whose first sweep has not fired yet.
   *
   * Omits `lastCheckpointAt`, which only the checkpoint list carries. Every
   * member is optional here: the Server marks none of them required on the
   * scan envelope, unlike the checkpoint list where all six are.
   */
  checkpointing?: Partial<Omit<VaultCheckpointingSchedule, 'lastCheckpointAt'>>;
  scannedAt: string;
}

/**
 * One key-registry finding: `key_statement_invalid` (a statement that does not
 * verify or touches no anchored key, one its endorser stored after its own
 * closure, or a genesis or succession that is not its subject's first),
 * `key_closure_invalid` (a retired key with no signed retirement, a closure by
 * an unanchored key, or a `VAULT_DISTRUSTED_KEYS` key no trusted key has
 * retired), or `key_window_drift` (a stored registry value that differs from the
 * value signed for it). A finding about the published key material (a
 * counting closure, or a trusted key's admission, signed by a key no key
 * surface publishes) makes every audit export answer
 * `chainIntegrityReason: signing_key_material_invalid`; its `detail` names the
 * `VAULT_TRUST_ANCHORS` pin or `VAULT_DISTRUSTED_KEYS` entry that clears it.
 */
export interface VaultScanKeyRegistryFinding {
  class?: 'key_statement_invalid' | 'key_closure_invalid' | 'key_window_drift' | (string & {});
  keyId?: string | null;
  statementId?: string | null;
  detail?: string;
  /**
   * True when no setting clears the finding and the remedy its detail names
   * has been carried out: the record of what happened, which counts against
   * neither `healthy`, the daily integrity check nor system health.
   */
  standing?: boolean;
}

/**
 * The class of a {@link VaultScanHistorySealFinding}: the signed head does not
 * verify under an anchored key inside its window, disagrees with its row, names
 * a closure statement that is not stored or does not name it back, or its
 * leaves do not rebuild the signed root (`history_seal_invalid`); a sealed tip
 * is not the entry now at that position (`history_seal_mismatch`); a key the
 * seal covers signed into a chain the seal holds no leaf for
 * (`history_seal_missing_chain`); or such a key signed an entry above the
 * sealed position (`history_seal_exceeded`).
 */
export type VaultScanHistorySealFindingClass =
  | 'history_seal_invalid'
  | 'history_seal_mismatch'
  | 'history_seal_missing_chain'
  | 'history_seal_exceeded';

/** One history-seal finding of a vault scan. */
export interface VaultScanHistorySealFinding {
  class?: VaultScanHistorySealFindingClass;
  sealId?: string;
  chainKey?: string | null;
  detail?: string;
}

/** The history-seal check of a full vault scan. */
export interface VaultScanHistorySeals {
  seals?: number;
  /** Leaves checked, over every seal. */
  leaves?: number;
  /** Exact finding counts per class. */
  counts?: Partial<Record<VaultScanHistorySealFindingClass, number>>;
  /** Capped at 100. */
  findings?: VaultScanHistorySealFinding[];
}

/** The key-registry trust walk of a full vault scan. */
export interface VaultScanKeyRegistry {
  /** Rows in the registry. */
  keys?: number;
  /** Rows the walk anchors. */
  anchored?: number;
  /**
   * Rows nothing anchors: a key written through the database alone, or one a
   * forced retirement left unanchored. Not a finding by itself; every entry
   * signed under one is a `signing_key_unanchored` break.
   */
  unanchoredKeyIds?: string[];
  findings?: VaultScanKeyRegistryFinding[];
  /**
   * Statements a `VAULT_DISTRUSTED_KEYS` key signed that count for nothing and
   * were stored before a key this Server trusts retired it. Evidence, not
   * findings, and not folded into `healthy`; one the key stored after that
   * retirement is a finding. Capped at 100.
   */
  distrustedStatements?: VaultScanKeyRegistryFinding[];
}

/**
 * A chain entry, or a vault checkpoint, a distrusted key signed before a
 * trusted key retired it, listed by a vault scan as accounted for rather than
 * broken: {@link VaultScanResult.distrustedEntries} holds entries and
 * {@link VaultScanResult.distrustedCheckpoints} holds checkpoints, where
 * `position` is the chain position the checkpoint covers.
 */
export interface VaultScanDistrustedEntry {
  chain?: VaultCheckpointChain;
  recordId?: string | null;
  orgId?: string | null;
  position?: number;
  keyId?: string;
}

/**
 * Why a scan that has not started is not being taken, read as `GET /status`
 * reads its Workers component. `workerHolds` names each connected worker's
 * reason to hold (`key_unanchored`, `key_retired`, `key_unregistered`,
 * `signer_unreachable`) under `worker_not_consuming`, and is empty otherwise.
 * `nextSteps[0]` names the remedy.
 */
export interface VaultScanWaitingOn {
  reason: VaultScanWaitingReason;
  workerHolds: string[];
}

/** The members of {@link VaultScanWaitingOn.reason}. */
export type VaultScanWaitingReason = 'no_worker_connected' | 'worker_not_consuming' | 'worker_stalled';

/** Status of an asynchronous vault integrity scan job. */
export interface VaultScanJob {
  jobId: string;
  /** Job state: created → active → completed or failed (`cancelled` and `retry` also occur). */
  state: VaultScanState;
  startedAt?: string | null;
  completedAt?: string | null;
  /** Null until `state === 'completed'`. */
  result?: VaultScanResult | null;
  /**
   * Non-null while the scan has not started (`created` or `retry`) and the
   * attached workers will not take it. Null once a worker takes it, while one
   * is consuming, or when the attached workers cannot be read.
   */
  waitingOn?: VaultScanWaitingOn | null;
  /**
   * When `state` is `failed`: why, as the queue recorded it. A scan whose
   * worker died on every attempt says so here. Null in every other state.
   */
  failure?: string | null;
  nextSteps?: NextStep[];
}

/** A vault scan job summary as returned in the scan-list view (`active` and `recent`). The scan's `result` is
 * not on a summary: read it from `lastCompleted` or the job itself. */
export interface VaultScanSummary {
  jobId: string;
  state: VaultScanState;
  startedAt?: string | null;
  completedAt?: string | null;
}

/**
 * The `lastCompleted` entry of the scan-list view. Unlike `active` and
 * `recent[]`, it carries no `state` (it is completed by definition) and no
 * `startedAt`.
 */
export interface VaultScanLastCompleted {
  jobId: string;
  completedAt?: string | null;
  result?: VaultScanResult | null;
}

/** Response of `GET /v1/admin/vault/scan`: current and recent scan jobs. */
export interface VaultScanList {
  active: VaultScanSummary | null;
  lastCompleted: VaultScanLastCompleted | null;
  recent: VaultScanSummary[];
  nextSteps?: NextStep[];
}


/** Auth cache occupancy (`GET /v1/admin/auth-cache/stats`). */
export interface AuthCacheStats {
  /** Entries currently cached. */
  size: number;
  /** Capacity. */
  max: number;
  /** Entry lifetime in milliseconds. */
  ttl: number;
}


/**
 * License tier identifier. `unlicensed` is the tier of an install with no key
 * (API 1.8.0); nothing is gated on it.
 */
export type LicenseTier = 'developer' | 'enterprise' | 'unlicensed' | (string & {});

/** Outcome of validating the install's license key. */
export type LicenseValidity =
  | 'valid'
  | 'unlicensed'
  | 'lapsed'
  | 'invalid_signature'
  | 'invalid_format'
  | 'instance_mismatch'
  | 'version_too_new'
  | 'marketplace_unreachable'
  | 'marketplace_refused'
  | (string & {});

/**
 * Which license state an operator has to act on: no key installed
 * (`unlicensed`), a Developer Edition key on an external database
 * (`dev-external`), or a key that failed validation (`error`).
 */
export type LicenseNoticeKind = 'unlicensed' | 'dev-external' | 'error' | (string & {});

/**
 * The license state an operator has to act on, or null on a valid in-scope
 * license. Nothing is gated on it. Once `escalated` is true, every 2xx
 * `/v1/admin/*` response also carries a `Warning` header, and every one that
 * carries `nextSteps` gains an entry for it.
 */
export interface LicenseNotice {
  kind: LicenseNoticeKind;
  validity: LicenseValidity;
  /** Days since this database was initialized; null when that could not be read. */
  installAgeDays: number | null;
  /** Install age at which the notice escalates. */
  escalatesAfterDays: number;
  escalated: boolean;
  /** One sentence naming the state. */
  summary: string;
  /** What to do about it. */
  resolution: string;
  /** Where to get a key. */
  href: string;
}

/** Body for {@link AdminResource.reloadLicense}. Pass at most one of the two. */
export interface ReloadLicenseParams {
  /** Compact activation string, format `agl_<tier>_v1_<base64url>`. */
  license?: string;
  /** Full PEM-wrapped license file contents, including headers. */
  licenseKey?: string;
}

/** Platform license information and entitlements. */
export interface LicenseInfo {
  validity: LicenseValidity;
  tier: LicenseTier;
  /**
   * Where the license was loaded from: a PEM file, a compact key (the form a
   * Helm values file carries), the marketplace, or nowhere.
   */
  source?: 'pem' | 'compact' | 'marketplace' | 'none' | (string & {});
  features: string[];
  customerId?: string | null;
  customerName?: string | null;
  instanceId?: string | null;
  licensedThrough?: string | null;
  releaseDate?: string | null;
  licenseId?: string | null;
  checkedAt: string;
  error?: string;
  /** The state an operator has to act on, or null on a valid in-scope license. */
  notice: LicenseNotice | null;
  nextSteps?: NextStep[];
}


/** A vault signing public key for independent audit chain verification. */
export interface VerificationKey {
  keyId: string;
  algorithm: string;
  /**
   * COSE algorithm label this key signs under, e.g. -50 (ML-DSA-87) or -35
   * (ES384). Authoritative per key; the response-level `coseAlgorithm`
   * describes the active key only.
   */
  coseAlgorithm?: number;
  /** Minimum @agledger/verify version able to verify entries signed under this key. */
  minVerifierVersion?: string;
  /** Base64-encoded SPKI DER public key. */
  publicKey: string;
  /**
   * Base64 of the raw 32-byte Ed25519 public key, what raw-key verifiers
   * (RFC 9421 / Standard-Webhooks-style) consume, vs the SPKI-DER `publicKey`.
   * Same key, different encoding. Present only on Ed25519 keys: a raw key
   * carries no AlgorithmIdentifier, so other algorithms publish SPKI only.
   */
  publicKeyRaw?: string;
  status: 'active' | 'retired' | (string & {});
  activatedAt: string;
  retiredAt: string | null;
  /**
   * Present only when the Server's `VAULT_DISTRUSTED_KEYS` names this key: the
   * instant (RFC 3339 UTC) from which what the key signs counts for nothing.
   * When it is earlier than the signed retirement, `retiredAt` is this instant
   * (the window was cut by the distrust entry, not by a signed statement).
   * Absent on every key the setting does not name.
   */
  distrustedFrom?: string;
  /**
   * The signed key statements that admit this key: a `succession` carries the
   * predecessor's signature then this key's, a `genesis` is self-signed, and a
   * `closure` is signed by another key. `activatedAt` and `retiredAt` are the
   * values these statements sign. Walk them from a key you pinned out of band,
   * never from this document alone, to decide which keys to trust.
   */
  statements: SigningKeyStatement[];
}

/**
 * One signed key statement: one or two COSE_Sign1 (RFC 9052, base64, in
 * signing order) over the same deterministic-CBOR payload, protected-header
 * `cty` `application/vnd.agledger.key-statement+cbor`.
 */
export interface SigningKeyStatement {
  /** The statement row's id: the tie-break of the write order. */
  id: string;
  kind: 'succession' | 'closure' | 'genesis';
  /**
   * When the database stored the statement (RFC 3339 UTC, microsecond
   * precision). The trust walk orders every statement by `createdAt`, then
   * `id`, never by an instant a statement signs.
   */
  createdAt: string;
  /** Base64 COSE_Sign1, in signing order. */
  cose: string[];
}

/** Response from GET /v1/verification-keys. */
export interface VerificationKeysResponse {
  data: VerificationKey[];
  /**
   * `sha256:<hex>` of the SPKI DER of the key the serving process signs with.
   * A convenience to compare against a pin you took out of band; it never
   * substitutes for one. Null on a process that holds no key.
   */
  anchoredFrom: string | null;
  /** Content type of every key statement COSE_Sign1 in `data[].statements`. */
  keyStatementFormat: 'application/vnd.agledger.key-statement+cbor';
  /** `RFC8949-CDE`: deterministic CBOR per RFC 8949 section 4.2.1. */
  canonicalization: string;
  /** Envelope every chain entry is signed in: `COSE_Sign1`. */
  envelope: 'COSE_Sign1' | (string & {});
  /** Media type of the signed payload: `application/vnd.in-toto+cbor`. */
  payloadFormat: string;
  /**
   * Algorithm of the ACTIVE signing key, not of the response. Null on a Server
   * with no active vault signing key. Per-key values live on
   * {@link VerificationKey.algorithm}, and a rotation across algorithms leaves
   * retired keys here under a different one, so verify each entry against the
   * key it names rather than against this.
   */
  signatureAlgorithm?: string | null;
  /** COSE algorithm label of the active signing key, e.g. -50 (ML-DSA-87) or -35 (ES384). Null when there is none. */
  coseAlgorithm?: number | null;
  /** Template for the canonical signature-input string (v0.25.x). */
  signatureInputTemplate?: string;
}


/**
 * Peering status of a federation peer.
 *
 * Named rather than inline for the same reason as
 * {@link OrgReadsCheckpointingSource}: an inline field union is not something
 * the enum-parity guard can read, so its members would drift unchecked.
 */
/**
 * The peer statuses a status FILTER accepts, closed on purpose. See
 * {@link RecordStatusFilter} for why the filter and the response type differ.
 */
export type FederationPeerStatusFilter = 'active' | 'paused' | 'revoked';

export type FederationPeerStatus = FederationPeerStatusFilter | (string & {});

/** A peer Server in peer-to-peer federation. */
export interface FederationPeer {
  /** Receiver-local row id. No admin path takes it. */
  peerId: string;
  /** The identifier every `/federation/v1/admin/peers/{peerHubId}` path takes. */
  peerHubId: string;
  peerUrl: string;
  status: FederationPeerStatus;
  createdAt: string;
  /**
   * The peer's federation public key this Server holds (base64 SPKI DER),
   * registered by the handshake. Inbound messages from the peer verify under
   * it while the row is active, and it is the `wire.senderPublicKey` a
   * receipt seals on this Server's chain. A row keeps one key for its life:
   * a peer key change is revoke, delete and a new handshake. Sent by a
   * Server 2.2 or later.
   */
  signingPublicKey?: string;
  /**
   * Failed delivery attempts since the last success, reset to 0 on a 2xx. Not
   * purely a reachability count: a peer that answers and rejects the payload
   * counts here too, because the message did not get through either way.
   * `lastDeliveryError` says which, naming the status code when the peer answered.
   */
  consecutiveDeliveryFailures?: number;
  /**
   * When an outbound message last reached this peer with a 2xx. Null means
   * nothing has been delivered yet, not that the peer is unreachable.
   */
  lastDeliveryAt?: string | null;
  /** Why the most recent delivery attempt failed, cleared on the next success. */
  lastDeliveryError?: string | null;
  /** Outbound legs held for this peer while it is paused. */
  heldLegs: number;
  /** When an operator paused the peer; null while it is not paused. */
  pausedAt: string | null;
  /** Who paused the peer. */
  pausedBy: { keyId: string; role: string; oidcIss?: string; oidcSub?: string } | null;
  pauseReason: string | null;
  /** When the peer last sent this Server a message. */
  lastInboundAt: string | null;
  lastInboundKind: FederationPeerInboundKind | null;
}

/** One federation signing key in {@link FederationKeyHistory}, with the window its statements sign. */
export interface FederationKeyHistoryKey {
  /** Base64 SPKI DER of the key (ML-DSA-87, ES384, or Ed25519 before Server 4.0.0), the form a sealed `senderPublicKey` takes. */
  publicKey: string;
  /** Lowercase hex SHA-256 of the SPKI DER. */
  spkiSha256: string;
  /** First 16 hex characters of `spkiSha256`. */
  keyId: string;
  /**
   * When the key took over (RFC 3339, microseconds). Null on a key whose
   * genesis names no predecessor: it may have signed before its history began.
   */
  activatedAt: string | null;
  /** When the next key took over. Null on the newest key. */
  retiredAt: string | null;
  status: 'active' | 'retired' | (string & {});
  /**
   * True when the newest key reaches this one through successions each signed
   * by both keys. False behind a genesis that names its predecessor without the
   * predecessor's signature: check such a key against one you pinned.
   */
  linked: boolean;
  /** The statement in `statements` that admits the key. Null for a key named only as a predecessor. */
  statementId: string | null;
}

/** A signed statement linking federation keys in {@link FederationKeyHistory}. */
export interface FederationKeyStatement {
  id: string;
  kind: 'genesis' | 'succession' | (string & {});
  /**
   * The RFC 8785 (JCS) bytes the signatures cover: `typ`, `hubId`, `subject`
   * `{publicKey, spkiSha256, activatedAt}` and, except on a first key,
   * `predecessor` `{publicKey, spkiSha256, retiredAt}`.
   */
  payload: string;
  /** Signature under `subject.publicKey` (ML-DSA-87 or ES384 as base64url without padding (ES384 as the P1363 `r||s`), or lowercase hex for an Ed25519 key registered before Server 4.0.0), over `statementDomain + ":" + payload`. */
  subjectSignature: string;
  /** Signature under `predecessor.publicKey`, in that key's own form, on a succession; null on a genesis. */
  predecessorSignature: string | null;
  createdAt: string;
}

/**
 * `GET /.well-known/agledger-federation-keys.json`: the federation signing key
 * a Server holds and the keys before it that signed statements link it to, each
 * with its validity window, and those statements. A receiver uses it to verify an entry sealed under the
 * publisher's earlier key: pick the key whose window covers the entry's receipt
 * time, then walk successions from it to a key you pinned for that Server.
 */
export interface FederationKeyHistory {
  /** This Server's instance id. Null while federation is not configured. */
  hubId: string | null;
  /** `sha256:<hex>` of the serving process's federation key, where the walk starts. Null while not configured. */
  anchoredFrom: string | null;
  /** The prefix every statement signature signs (`agledger.federation.key-statement.v1`). */
  statementDomain: string;
  /** Newest first. */
  keys: FederationKeyHistoryKey[];
  /** In write order. */
  statements: FederationKeyStatement[];
}

/** Parameters for listing known peer servers (`GET /federation/v1/admin/peers`). */
export interface ListPeersParams extends ListParams {
  /** Filter by peering status. Strict enum server-side: anything else is a 400. */
  status?: FederationPeerStatusFilter;
}

/**
 * Parameters for minting a peering token. The token is bound at mint to the
 * one hub id it admits and to the local org that peer's records project into;
 * the handshake refuses any other hub id and takes the org from the token.
 */
export interface CreatePeeringTokenParams {
  /**
   * The hub id this token admits: the initiating Server's `instanceId` (its
   * `GET /federation/v1/admin/instance`), which its operator sends you with
   * its URL and signing key. 409 when a peer is already registered under it.
   */
  peerHubId: string;
  /** The local org the peer's records project into. 404 when it is not a local org. */
  boundOrgId: string;
  /** Optional label identifying the intended peer (max 255 chars). */
  label?: string;
}

/** A single-use peering token for peer-to-peer federation setup. */
export interface PeeringToken {
  /** Hand this to the peer operator; it is shown once. */
  peeringToken: string;
  label?: string | null;
  /** The hub id the token admits, in canonical lowercase. */
  peerHubId: string;
  /** The local org the peering will be bound to. */
  boundOrgId: string;
  createdAt: string;
  expiresAt: string;
  nextSteps?: NextStep[];
}


/**
 * A JWT signature algorithm a trusted issuer row may be restricted to: the
 * asymmetric set the Server accepts by default. Symmetric (`HS*`) and `none`
 * are never accepted, and anything outside this set is a 400.
 */
export type TrustedIssuerAlg =
  | 'RS256'
  | 'RS384'
  | 'RS512'
  | 'PS256'
  | 'PS384'
  | 'PS512'
  | 'ES256'
  | 'ES384'
  | 'ES512'
  | 'EdDSA';

/** Who a trusted issuer's tokens may authenticate as. */
export type TrustedIssuerAppliesTo = 'agent' | 'principal' | 'admin' | 'any';

/** The agent scope profiles a trusted issuer may grant to the agents it creates. */
export type AutoProvisionScopeProfile = 'agent-full' | 'agent-readonly' | 'agent-performer-only' | 'agent-approver' | 'agent-checker';

/**
 * A trusted OIDC issuer. Tokens minted by this issuer can be exchanged for
 * ephemeral signing certs via `POST /v1/auth/oidc/cert`.
 */
export interface TrustedIssuer {
  id: string;
  /** Org the issuer is scoped to; null means platform-wide. */
  orgId: string | null;
  issuerUrl: string;
  jwksUri: string;
  expectedAudience: string;
  /** Expected `azp` claim (multi-audience tokens); null to skip the check. */
  expectedAzp: string | null;
  appliesTo: TrustedIssuerAppliesTo;
  /** Logical-name → IdP-claim-name map, e.g. `{ scopes: 'groups' }`. */
  claimMapping: Record<string, string>;
  /** Override of the default allowed signature algs; null inherits defaults. */
  allowedAlgs: TrustedIssuerAlg[] | null;
  maxCredentialTtlSeconds: number;
  /**
   * When true, the first `POST /v1/auth/oidc/cert` from a subject this Server
   * has never seen creates the agent under this issuer's org (agentClass
   * `ephemeral`) instead of refusing the exchange.
   */
  autoProvisionAgents: boolean;
  /**
   * Scope profile granted to agents this issuer creates, and the scope ceiling
   * for every cert minted from it: the IdP's mapped `scopes` claim intersects
   * this set and can never widen past it.
   */
  autoProvisionScopeProfile: AutoProvisionScopeProfile | null;
  /**
   * Ceiling on how many agents this issuer may auto-provision in its org.
   * Checked inside the creating transaction; at the limit the token exchange
   * is refused with the count and the limit named.
   */
  autoProvisionMaxAgents: number;
  /**
   * When true, an admin OIDC bearer this row validates is accepted once per
   * token id (`jti`): a second presentation is refused with 401. A client
   * whose bearer function feeds such a row must mint a fresh token on every
   * call. A token without a `jti` stays reusable either way.
   */
  jtiSingleUse: boolean;
  /**
   * Subjects this row admits, matched exactly against the token `sub`, or null
   * to admit every subject the IdP issues a token for.
   */
  subjectAllowlist: string[] | null;
  /** When the Server last fetched this issuer's JWKS, or null before the first fetch. */
  jwksLastFetchAt: string | null;
  /** How the last JWKS fetch went, or null before the first fetch. */
  jwksLastFetchOutcome: 'ok' | 'jwks_fetch_failed' | 'jwks_fetch_blocked' | (string & {}) | null;
  /** The last fetch's error, or null when it succeeded. */
  jwksLastFetchError: string | null;
  /** When a JWKS fetch last succeeded, or null if none has. */
  jwksLastSuccessAt: string | null;
  label: string | null;
  /** False while the row is switched off: its tokens are refused. */
  enabled: boolean;
  /** `provisioning` when sourced from static config; null when API-managed. */
  managedBy: 'provisioning' | null;
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string;
  /** Suggested next API calls, on create and update. */
  nextSteps?: NextStep[];
}

/** Parameters for registering a trusted OIDC issuer. */
export interface CreateTrustedIssuerParams {
  /** Org to scope the issuer to; omit/null for platform-wide. */
  orgId?: string | null;
  issuerUrl: string;
  jwksUri?: string;
  expectedAudience: string;
  expectedAzp?: string | null;
  appliesTo?: TrustedIssuerAppliesTo;
  claimMapping?: Record<string, string>;
  /**
   * Restrict this row to a non-empty subset of the default algorithms. Omit
   * or send null for the whole default set.
   */
  allowedAlgs?: TrustedIssuerAlg[] | null;
  maxCredentialTtlSeconds?: number;
  /**
   * Let the first token exchange from an unknown subject create the agent.
   * Requires `orgId` and `autoProvisionScopeProfile`.
   */
  autoProvisionAgents?: boolean;
  /** Scope profile granted to auto-provisioned agents, and the cert scope ceiling. */
  autoProvisionScopeProfile?: AutoProvisionScopeProfile | null;
  /** Ceiling on agents this issuer may auto-provision. Default 1000. */
  autoProvisionMaxAgents?: number;
  /**
   * Accept an admin OIDC bearer once per token id (`jti`). Off by default.
   * Turn it on only for clients that mint a token per request.
   */
  jtiSingleUse?: boolean;
  /** Subjects (`sub`) this row admits; null or omitted admits every subject. */
  subjectAllowlist?: string[] | null;
  label?: string | null;
  enabled?: boolean;
}

/** Parameters for updating a trusted OIDC issuer (merge semantics). */
export interface UpdateTrustedIssuerParams {
  issuerUrl?: string;
  jwksUri?: string;
  expectedAudience?: string;
  expectedAzp?: string | null;
  appliesTo?: TrustedIssuerAppliesTo;
  claimMapping?: Record<string, string>;
  /**
   * Restrict this row to a non-empty subset of the default algorithms. Omit
   * or send null for the whole default set.
   */
  allowedAlgs?: TrustedIssuerAlg[] | null;
  maxCredentialTtlSeconds?: number;
  /**
   * Let the first token exchange from an unknown subject create the agent.
   * Requires `orgId` and `autoProvisionScopeProfile`.
   */
  autoProvisionAgents?: boolean;
  /** Scope profile granted to auto-provisioned agents, and the cert scope ceiling. */
  autoProvisionScopeProfile?: AutoProvisionScopeProfile | null;
  /** Ceiling on agents this issuer may auto-provision. Default 1000. */
  autoProvisionMaxAgents?: number;
  /**
   * Accept an admin OIDC bearer once per token id (`jti`). Off by default.
   * Turn it on only for clients that mint a token per request.
   */
  jtiSingleUse?: boolean;
  /** Subjects (`sub`) this row admits; null or omitted admits every subject. */
  subjectAllowlist?: string[] | null;
  /**
   * Subjects to add to the list the row holds (1 to 1000). The Server applies
   * them to the stored list under a row lock, so two callers each adding a
   * subject both land; `subjectAllowlist` replaces the whole list. A subject
   * already listed is left as it is. Send this or `subjectAllowlist`, not both.
   * A row whose list is null admits every subject and answers 422
   * `currentState: no_subject_allowlist`: start its list with `subjectAllowlist`.
   */
  subjectAllowlistAdd?: string[];
  /**
   * Subjects to take off the list the row holds (1 to 1000), applied as
   * {@link subjectAllowlistAdd} is; name a subject in one of the two only. A
   * subject not listed is ignored. A removal that would empty the list answers
   * 422 `currentState: subject_allowlist_would_be_empty`. It binds new tokens:
   * follow it with `admin.trustedIssuers.revokeCerts(id)` to bound certs
   * already minted.
   */
  subjectAllowlistRemove?: string[];
  label?: string | null;
  enabled?: boolean;
  /**
   * Pass null to take admin ownership of a provisioning-managed row, which
   * otherwise refuses a PATCH with 409. The provisioning loader then leaves it
   * alone.
   */
  managedBy?: 'provisioning' | null;
}

/** Filters for `GET /v1/admin/trusted-issuers`. */
export interface ListTrustedIssuersParams {
  appliesTo?: TrustedIssuerAppliesTo;
  orgId?: string;
  enabled?: boolean;
  managedBy?: 'provisioning';
  limit?: number;
  offset?: number;
  /** Opaque page token from the previous page's `nextCursor`. Replay it with
   * the same filters that produced it. */
  cursor?: string;
}

/** Result of revoking all live certs issued under a trusted issuer. */
export interface RevokeTrustedIssuerCertsResult {
  issuerId: string;
  revokedCount: number;
  nextSteps?: NextStep[];
}

/**
 * An ephemeral signing cert minted from an OIDC token. Short-lived; bound to
 * the OIDC subject and a per-call public-key thumbprint.
 */
export interface EphemeralCert {
  id: string;
  trustedIssuerId: string;
  orgId: string | null;
  /** The agent the cert is bound to. Always set: a token that binds no agent gets no cert. */
  agentId: string;
  oidcIss: string;
  oidcSub: string;
  publicKeyThumbprint: string;
  scopes: string[];
  issuedAt: string;
  expiresAt: string;
  signingKeyId: string;
  revokedAt: string | null;
  /** Why the cert was revoked; null while it is not. */
  revocationReason?: EphemeralCertRevocationReason | null;
}

/**
 * Why an ephemeral cert was revoked: one cert (`cert_revoked`), every cert of
 * an agent (`agent_certs_revoked`) or of a trusted issuer
 * (`issuer_certs_revoked`), the account's deactivation (`account_deactivated`),
 * a provisioning prune, or the retirement of the key that signed it.
 */
export type EphemeralCertRevocationReason =
  | 'account_deactivated'
  | 'agent_certs_revoked'
  | 'cert_revoked'
  | 'issuer_certs_revoked'
  | 'provisioning_prune'
  | 'signing_key_retired';

/** Options for {@link AuthResource.rotateKey}. */
export interface RotateKeyParams {
  /**
   * Overlap window (seconds) the OLD key stays valid after rotation.
   * Omit to revoke the old key immediately.
   */
  gracePeriodSeconds?: number;
}

/** Result of `POST /v1/auth/keys/rotate`. */
export interface RotateKeyResult {
  /** New API key (plaintext, shown once). Use as the Bearer token. */
  apiKey: string;
  /**
   * The new key's id: what `admin.listApiKeys()` lists it under and
   * `admin.updateApiKey()` takes. The rotated key is its `rotatedFromKeyId`.
   */
  keyId?: string;
  /**
   * The scope profile carried over from the rotated key with its scopes; null
   * where those scopes were named explicitly or the rotated key had no profile.
   */
  scopeProfile?: ScopeProfileName | null;
  role?: ApiKeyRole | (string & {});
  /** True when the old key was deactivated immediately (no grace window). */
  previousKeyDeactivated?: boolean;
  /** When the old key stops working under a grace window; null on immediate cutover. */
  previousKeyDeactivatesAt?: string | null;
  /**
   * When the REPLACEMENT key expires. Null unless the install caps key
   * lifetime, which binds the replacement exactly as it binds a freshly
   * minted key: rotation is not a way around the cap. Schedule the next
   * rotation before this instant.
   */
  expiresAt?: string | null;
  nextSteps?: NextStep[];
}

/** Parameters for `POST /v1/auth/oidc/cert`: exchange an OIDC token for a cert. */
export interface IssueEphemeralCertParams {
  oidcToken: string;
  /**
   * Caller-generated public key the cert will be bound to: a P-384 EC JWK
   * (`{ kty: "EC", crv: "P-384", x, y }`) or an AKP JWK for ML-DSA-87 or
   * ML-DSA-65 (`{ kty: "AKP", alg, pub }`).
   */
  publicKeyJwk: Record<string, unknown>;
  /**
   * The key's signature over the UTF-8 bytes of `agledger.oidc.cert.v1\n<token sub>`,
   * raw, in standard base64 (not base64url): ES384 as the 96-byte `r||s`, not DER.
   * {@link oidcCertCredential} does the whole exchange for you.
   */
  proofOfPossession: string;
  /**
   * Optional assertion of the agent the cert binds to. The token decides the
   * agent (a mapped `agent_id` claim, else the agent carrying the token's
   * `oidcIss`/`oidcSub`, else auto-provisioning); this field never chooses
   * one. When sent it must equal that agent, or the exchange is refused with
   * 403 `CERT_AGENT_BINDING_MISMATCH` (also when the token binds to no agent).
   */
  agentId?: string;
}

/** Result of issuing an ephemeral cert: the cert plus its detached JWS. */
export interface IssueEphemeralCertResult {
  cert: EphemeralCert;
  /** The cert as a JWT signed by the Server's vault key. Present it as `Authorization: Bearer <certJws>`. */
  certJws: string;
  nextSteps?: NextStep[];
}

/** Result of revoking a single ephemeral cert. */
export interface RevokeEphemeralCertResult extends EphemeralCert {
  revokedAt: string;
  nextSteps?: NextStep[];
}

/** A consolidated operations snapshot from `GET /v1/admin/ops-summary`. */
export interface OpsSummary {
  timestamp: string;
  license: {
    tier: LicenseTier;
    validity: LicenseValidity;
    licensedThrough: string | null;
    /** Same as {@link LicenseInfo.notice}. */
    notice: LicenseNotice | null;
  };
  system: {
    /**
     * The same field `GET /v1/admin/system-health` reports: `degraded` when the
     * database cannot serve or anything is dead-lettered.
     */
    status: 'healthy' | 'degraded' | (string & {});
    /** One entry per condition making `status` degraded; empty when healthy. */
    degradedReasons: string[];
    uptimeSeconds: number;
    databaseLatencyMs: number | null;
  };
  /** Job counts per queue, keyed by queue name. */
  queues: Record<string, QueueCounts>;
  federation: {
    peers: {
      /**
       * Registration state: peers allowed to receive. A peer counts here from
       * the moment it is registered, whether or not it has ever taken a
       * delivery. Read it with the four delivery counts below, which partition
       * it.
       */
      active: number;
      revoked: number;
      /**
       * Active peers whose last delivery attempt succeeded and that have no
       * delivery waiting unattempted (see {@link stalled}).
       */
      delivering: number;
      /**
       * Active peers with consecutive failed delivery attempts. Per-peer detail,
       * including the error and the failure count, at
       * `GET /federation/v1/admin/peers`.
       */
      failing: number;
      /**
       * Active peers with a delivery queued and ready for over 180s while no
       * outbound delivery to any peer was attempted in that time, and no
       * consecutive failure on record. The peer is not refusing anything: no
       * worker is taking the outbound queue. `system.degradedReasons` says why
       * when the worker publishes a hold; otherwise check that a worker is
       * running.
       */
      stalled: number;
      /**
       * Active peers with no delivery attempt recorded at all. A peer that has
       * only ever failed counts under `failing`, not here. Expected for a peer
       * registered but not yet shared to; an incident for one that has been.
       */
      neverDelivered: number;
      /** Peers an operator paused with `federationAdmin.pausePeer()`; their legs are held, not failing. */
      paused: number;
    };
    /**
     * Delivery state per leg (one Record, one peer, one kind), which the peer
     * counts above cannot hold: a peer reads `delivering` again after its next
     * success on any Record, while a leg that keeps failing stays pending with
     * its own attempts and error.
     */
    legs?: {
      /** Legs still pending after at least one failed attempt. They retry on their own. */
      retrying: number;
      /** Legs that failed in the last 24 hours: refused for good by the peer, or out of retries. */
      failed: number;
      /** The earliest last attempt among retrying legs. Null when no leg is retrying. */
      oldestRetryingAt: string | null;
      /** Legs held back because their peer is paused. */
      held: number;
    };
  };
  vault: {
    signingKeys: { active: number; retired: number };
    /**
     * External vault-anchoring posture. `enabled: false` means signed
     * checkpoints exist only in the application database.
     *
     * `enabled`, `bucket`, and `intervalMinutes` reflect the API process's own
     * config; `workerEnabled` is the observed posture of the background
     * processor that runs the sweep. When `reconciled` is false the two
     * disagree (a configuration mismatch between the Server's services) and the
     * background processor is authoritative for whether anchoring really
     * happens. Null `workerEnabled`/`reconciled` means that posture could not
     * be determined.
     */
    anchoring: {
      enabled: boolean;
      /** Tamper-exposure window between checkpoint and anchor sweeps. */
      intervalMinutes: number;
      bucket: string | null;
      workerEnabled: boolean | null;
      reconciled: boolean | null;
      /**
       * The instance id this database carries (`AGLEDGER_INSTANCE_ID` as first
       * booted). Every anchor object is under `vault-anchors/<instanceId>/` in
       * the bucket. Null only before any process has booted against it.
       */
      instanceId: string | null;
      /** SCITT logs whose head anchoring has stalled after `scittStallAfterFailures` failures. Null when it could not be read. */
      scittStalledLogs: number | null;
      scittLastFailureAt: string | null;
      /** Consecutive failures after which a SCITT log reads as stalled. */
      scittStallAfterFailures: number;
      /** Checkpoints waiting for their anchor. Null when it could not be read. */
      pendingAnchors: number | null;
      oldestPendingAnchorAt: string | null;
      /** The last error an anchor write hit, or null. */
      lastAnchorError: string | null;
    };
    /**
     * Read-transparency checkpoint sweep posture. The sweep
     * runs on a schedule the Server sets.
     *
     * Platform-wide, unlike the per-org block on
     * `GET /v1/audit/org-reads/checkpoints`: `lastCheckpointAt` is the newest
     * checkpoint across all orgs, null until the first sweep lands one.
     * `workerScheduled: null` means the background processor's posture could
     * not be determined.
     */
    orgReadsCheckpoints: {
      cron: string;
      lastCheckpointAt: string | null;
      workerScheduled: boolean | null;
    };
    /**
     * Whether chain writes (record, completion, verdict, schema and SCITT
     * writes) are refused on this process, and why. `refusedBecause` lists
     * every cause in force: `signing_key_unusable` means this process's vault
     * signing key may not sign (`signingKeyGate` says why) and every chain
     * write answers 503; `chain_rewind_detected` means every chain write
     * answers 409 `CHAIN_REWIND_DETECTED`, because the external anchors
     * disagree with the database or an acknowledgement that lifted an earlier
     * refusal stopped counting. `refused: null` means the rewind state could
     * not be read and the signing key refuses nothing.
     * `admin.vault.rewind.get()` has the rewind detail and
     * `admin.vault.rewind.acknowledge()` lifts it.
     */
    chainWrites: {
      refused: boolean | null;
      refusedBecause: Array<'signing_key_unusable' | 'chain_rewind_detected'>;
      signingKeyGate: 'signer_unreachable' | 'unanchored' | 'retired' | null;
      rewindDetectedAt: string | null;
      /** Findings the next acknowledgement would cover. */
      openFindings: number | null;
    };
    /**
     * The key registry's trust walk as this process holds it. A finding
     * (`key_statement_invalid`, `key_closure_invalid`, `key_window_drift`)
     * refuses no write but means an auditor walking the published key
     * statements grades the affected keys differently from this Server, so it
     * also appears in `system.degradedReasons`. `admin.vault.scan.run()`
     * names each finding with its remedy. `findings: null` means the walk could
     * not be read, or this process does not yet know its own key.
     */
    keyRegistry: {
      findings: number | null;
      /**
       * Findings that stand: a finding about a key no trusted key has retired,
       * so the walk still grades entries under it differently from this
       * Server. The rest of `findings` are historical. `null` with `findings`
       * null.
       */
      standing: number | null;
    };
    /**
     * Whether the database account this process uses is barred from changing
     * or removing chain entries. `enforced: false` means that account could
     * rewrite chain entries, so tamper evidence rests on signatures and
     * external anchors alone. `held` lists each permission that account still
     * holds, as `table.PRIVILEGE`. `enforced: null` means the permissions
     * could not be read.
     */
    appendOnly: {
      enforced: boolean | null;
      role: string | null;
      held: string[];
    };
  };
  webhooks: {
    circuitBreakers: { closed: number; half_open: number; open: number };
    /**
     * Subscriptions that deliver nothing: deleted, disabled after a 410 or
     * sustained failures, or pruned by provisioning. Their dead-lettered
     * deliveries are cleared with `admin.discardDlq()`.
     */
    inactive: number;
    /** Subscriptions whose owning agent or org was deactivated, which stops their deliveries. */
    ownerDeactivated: number;
  };
  /** The newest database backup. */
  backup: BackupHealth;
  /**
   * What still depends on a previous secret after an `API_KEY_SECRET` or
   * webhook-key rotation. Counts are null when they could not be read.
   */
  secretRotation: {
    previousApiKeySecretConfigured: boolean;
    apiKeys: {
      rotationStartedAt: string | null;
      active: number | null;
      rehashed: number | null;
      seenSinceRotation: number | null;
      notSeen: number | null;
    };
    webhookSecrets: {
      underCurrentKey: number | null;
      underPreviousKey: number | null;
      undecryptable: number | null;
      unchecked: number | null;
    };
  };
  /**
   * Audit-log partition runway, one entry per monthly-partitioned table.
   * `runwayDays` = days until the latest partition's upper bound (null when
   * the table has no monthly partition); `defaultRows` = rows in the catch-all
   * DEFAULT partition (should be ~0).
   */
  partitions: Array<{ table: string; runwayDays: number | null; defaultRows: number }>;
  nextSteps?: NextStep[];
}


/**
 * A row in the org agent directory returned by `GET /v1/agents`.
 * Use this for peer discovery; for full agent identity use `agents.get(id)`.
 */
export interface AgentDirectoryEntry {
  id: string;
  orgId: string;
  displayName: string | null;
  agentCardUrl: string | null;
  agentClass: 'personal' | 'system' | 'team' | 'ephemeral';
  orgUnit: string | null;
  description: string | null;
  /**
   * When an operator deactivated this agent, or null while it is active. Only
   * ever non-null on a listing that asked for deactivated agents.
   */
  deactivatedAt?: string | null;
  /** On a federated agent synced from a peer: the id the peer gives it. Null on a local agent. */
  originAgentId?: string | null;
  /** On a federated agent synced from a peer: that peer. Null on a local agent. */
  originPeerHubId?: string | null;
  createdAt: string;
}

/** Filters for the org agent directory (`GET /v1/agents`). */
export interface ListAgentsParams extends CursorListParams {
  /**
   * `false` (the default) drops the agents an operator deactivated, which a new
   * Record cannot name. `true` adds them back, told apart by a non-null
   * `deactivatedAt`. The value is bound into `nextCursor`, so set it before the
   * walk starts rather than partway through.
   */
  includeDeactivated?: boolean;
}

/** A federated agent synced into the local directory from a peer. */
export interface PeerAgent {
  id: string;
  orgId: string;
  displayName: string;
  agentClass: string;
  /** The peer hub this agent originated from. */
  originPeerHubId: string;
  /** The id the originating peer gives this agent. A shadow agent whose name is taken locally is named `fed-<peer prefix>-<id>`. */
  originAgentId?: string;
  createdAt: string;
}

/** Filters for `GET /v1/peer-agents`. */
export interface ListPeerAgentsParams {
  cursor?: string;
  limit?: number;
  /** Restrict to agents synced from a specific peer hub. */
  peerHubId?: string;
}

/**
 * Response of `GET /v1/peer-agents`. This is an audited read, so it carries a
 * `recordRead` checkpoint reference alongside the agent page.
 */
export interface PeerAgentsResponse {
  data: PeerAgent[];
  total?: number;
  nextCursor?: string | null;
  hasMore?: boolean;
  recordRead?: {
    leafIndex: number;
    leafHash: string;
    signedCheckpointRef: string | null;
  };
  nextSteps?: NextStep[];
}


/** Parameters for withdrawing a dispute. Reason is optional context. */
export interface WithdrawDisputeParams {
  reason?: string;
}

// Performer decline and response, federation operations, certificates, issuer

/** Whether the newest signed checkpoint covers the tip of a chain (`CheckpointEvidence.coverage`). */
export type CheckpointCoverage = 'chain_short_of_checkpoint' | 'no_checkpoint' | 'tip_covered' | 'tip_uncovered';

/**
 * The signed checkpoint and external anchor that cover a chain, as read at
 * export time, and how far they reach. `coverage` says whether the chain's tip
 * is inside the newest checkpoint; `uncoveredEntries` counts the entries after
 * it.
 */
export type CheckpointEvidence = {
  version: number;
  chainKey: string;
  evidenceReadAt: string;
  anchorsJudgedThroughIat: number;
  coverage: CheckpointCoverage;
  lastEntryPosition: number | null;
  coveredThroughPosition: number | null;
  uncoveredFromPosition: number | null;
  uncoveredEntries: number;
  checkpoint: {
    id: string;
    chainPosition: number;
    chainTipHash: string;
    signingKeyId: string | null;
    createdAt: string;
    coseSign1: string;
    coseSign1Sha256: string;
    envelopeVerified: boolean;
    envelopeFinding: string | null;
  } | null;
  anchor: {
    instanceId: string | null;
    chainPrefix: string | null;
    objectKey: string | null;
    documentVersion: number;
    pending: boolean;
    pendingSince: string | null;
    pendingAttempts: number;
  } | null;
  /** Acknowledged chain rewinds whose findings this chain's coverage depends on. */
  acknowledgedRewinds: Array<{
    entryId: string;
    chainPosition: number;
    createdAt: string;
    signingKeyId: string | null;
    coseSign1: string;
    coveredRanges: Array<{ lo: number; hi: number; finding: string }>;
  }>;
};

/** Query of `compliance.exportSchemaChain()` (`GET /v1/audit-vault/schema-chain/export`). */
export interface SchemaChainExportParams {
  /**
   * The org whose schema-registry chain to export. A platform key names one
   * unless it sets `serverWide`; an admin key may omit it.
   */
  orgId?: string;
  /** Export the chain of registrations that have no owning org (provisioning-directory and platform-scope types). */
  serverWide?: boolean;
  format?: 'json' | 'ndjson';
  cursor?: string;
  limit?: number;
}

/**
 * One page of a schema-registry chain export: the `SCHEMA_REGISTERED` and
 * `SCHEMA_IMPORTED` Signed Statements an org's registrations wrote, and the
 * `SCHEMA_DIGEST_MISMATCH` entries recording a federation import the Server
 * refused. Verify it offline with `@agledger/sdk/verify`. The entries are the
 * same shape as a record export's, with no `recordId`.
 */
export interface SchemaChainExport {
  data: Array<Record<string, unknown>>;
  exportMetadata: SchemaChainExportMetadata;
  chainMetadata: {
    chain: 'schema';
    orgId?: string | null;
    checkpointKey: string;
    firstPosition?: number | null;
    lastPosition?: number | null;
    totalEntries: number;
    expectedEntries?: number | null;
    checkpointEvidence: CheckpointEvidence;
    chainIntegrity?: boolean | null;
    chainIntegrityReason?: string | null;
    brokenAtPosition?: number | null;
  };
  verificationGuide: Record<string, unknown>;
  total: number;
  hasMore: boolean;
  nextCursor?: string | null;
}

/**
 * One entry of `compliance.exportAuditVault()`: a chain entry of any Record,
 * of the platform-ops chain or of a schema chain, flat rather than under
 * `integrity` as on a per-Record export. `entryType` is open: the platform-ops
 * chain carries entry types such as `AGENT_CREATED` and
 * `AGENT_IDENTITY_BINDING_CHANGED` (an operator creating an agent or changing
 * the IdP subject it authenticates as) beside the Record lifecycle ones.
 */
export interface AuditVaultExportEntry {
  id?: string;
  recordId?: string;
  entryType?: string;
  /** Auditor-readable label for `entryType`. Display projection, not signature-covered. */
  humanReadableLabel?: string;
  /** Denormalized predicate view, rebuilt at read time from the signed envelope. Verify `coseSign1`, not this. */
  payload?: Record<string, unknown>;
  /** sha256 of the canonical COSE_Sign1 envelope bytes. */
  payloadHash?: string;
  previousHash?: string | null;
  chainPosition?: number;
  /** Base64 canonical COSE_Sign1 (RFC 9052) envelope. */
  coseSign1?: string;
  signingKeyId?: string | null;
  actorId?: string | null;
  actorRole?: 'admin' | 'agent' | 'platform' | null;
  actorOwnerId?: string;
  actorDisplayName?: string | null;
  actorOwnerType?: 'agent' | 'org' | 'platform' | null;
  actorOidcIss?: string | null;
  actorOidcSub?: string | null;
  actorOidcSynthesized?: boolean;
  /**
   * The entry's inclusion proof in a signed batch head, on an entry written
   * under the batched signing cadence once a head in
   * `exportMetadata.batchHeads` covers it. A batched entry without it is
   * pending, not verified.
   */
  batch?: AuditEntryBatchProof;
  /** True when the Server decoded `coseSign1` and projected the signed predicate into `payload`. */
  coseSign1Decoded?: boolean;
  createdAt?: string;
  [key: string]: unknown;
}

/** `exportMetadata` of `compliance.exportAuditVault()`: the keys the page's entries verify under. */
/**
 * The database session whose open transaction holds the Server's visibility
 * ceiling back, as `pg_stat_activity` reports it. A `pg_dump` names itself in
 * `applicationName`; a session left open reads `state: 'idle in transaction'`.
 * `pid` is what an operator hands to `pg_terminate_backend` once the session
 * is judged abandoned.
 */
export interface HeldBy {
  pid: number;
  /** `application_name` as the session set it; null when it set none. */
  applicationName: string | null;
  /** `active`, `idle in transaction`, `idle in transaction (aborted)` or another `pg_stat_activity.state` value. */
  state: string | null;
  /** `client backend` for a session, one running `VACUUM` or a dump included. Never `autovacuum worker`. */
  backendType: string | null;
}

/** The visibility ceiling right now (`SystemHealth.visibilityCeiling`). Informational; never a degraded reason. */
export interface VisibilityCeiling {
  /** Whole seconds the ceiling stops short of now: the age of the oldest open transaction. 0 when nothing is in flight. */
  holdbackSeconds: number;
  /** The session holding the ceiling back; null when `holdbackSeconds` is 0. */
  heldBy: HeldBy | null;
}

/**
 * A `RESTORE_EPOCH` entry on the platform-ops chain in which an operator
 * acknowledged that anchored history was lost, as a bulk audit export page
 * carries it in `exportMetadata.acknowledgedRewinds`. Anchors of chain
 * `recordId` at positions in `(lo, hi]` differ from the exported chain by
 * declaration, not by tampering. Unlike the per-record export's ranges, these
 * carry `recordId`.
 */
export interface AuditVaultAcknowledgedRewind {
  entryId: string;
  /** The entry's position on the platform-ops chain. */
  chainPosition: number;
  createdAt: string;
  signingKeyId: string | null;
  /** Base64 COSE_Sign1 of the entry; its signed `coveredFindings` hold the ranges. */
  coseSign1: string;
  /** The row's copy of the findings naming a chain this page holds. */
  coveredRanges: Array<{ recordId: string; lo: number; hi: number; finding: string }>;
}

export interface AuditVaultExportMetadata {
  exportFormatVersion?: string;
  canonicalization?: string;
  /**
   * When the Server read this page (RFC 3339), taken after its entries and
   * their batch proofs. A batched entry served on the page without `batch`
   * had no signed head at this instant: `@agledger/sdk/verify` judges it
   * against this time and the 300-second grace. Every page carries its own;
   * with `format: 'ndjson'` the metadata line carries it.
   */
  exportDate?: string;
  /**
   * The `cursor` the request sent, verbatim: null on the first page of a walk,
   * and page N+1's equals page N's `nextCursor`. A set of page files that
   * starts at a null `cursor`, ends at a null `nextCursor` and links each page
   * to the next holds every page of the walk. Not signed.
   */
  cursor?: string | null;
  /**
   * Acknowledged rewinds naming a chain this page holds an entry of, served to
   * every caller (an org admin's walk never holds the platform-ops chain).
   * Empty when none names a chain on the page. Bulk audit export only.
   */
  acknowledgedRewinds?: AuditVaultAcknowledgedRewind[];
  signingPublicKey?: string | null;
  signingPublicKeys?: Record<string, string>;
  signingKeyWindows?: Record<string, unknown>;
  signingKeyStatements?: Record<string, unknown>;
  /** `sha256:<hex>` of the SPKI of the key the exporting process signs with. Compare it with a pin taken out of band. */
  anchoredFrom?: string | null;
  /** The signed batch heads covering this page's batched entries. */
  batchHeads?: VaultBatchHead[];
  [key: string]: unknown;
}

/** `exportMetadata` of `compliance.exportSchemaChain()`: the bulk export's fields, and the history seals with this chain's proof. */
export interface SchemaChainExportMetadata extends AuditVaultExportMetadata {
  /** On a Server with classical key history: every history seal, each with this chain's proof. */
  historySeals?: AuditExportHistorySeal[];
}

/**
 * One page of `compliance.exportAuditVault()`. A page never serves an entry
 * ordered after one a transaction still in flight could commit, so it can come
 * back short or empty with `hasMore: true`; `heldBack` says that is why, and
 * `retryAfterSeconds` how long to wait before sending `nextCursor` again.
 */
export interface AuditVaultExportPage {
  data: AuditVaultExportEntry[];
  exportMetadata: AuditVaultExportMetadata;
  chainMetadata: Record<string, unknown>;
  verificationGuide: Record<string, unknown>;
  hasMore: boolean;
  /** Where the page reached; null once `hasMore` is false. */
  nextCursor: string | null;
  /** True when the page stopped at the visibility ceiling with committed entries waiting above it. */
  heldBack: boolean;
  /** Whole seconds by which the page's ceiling stops short of now (0: it runs up to the present). */
  holdbackSeconds: number;
  /**
   * On a held-back page: seconds to wait before resending `nextCursor`, 1 to
   * 300 (also the `Retry-After` header). Null otherwise. Wait the whole value;
   * the auto-paginating helpers do.
   */
  retryAfterSeconds: number | null;
  /**
   * On a held-back page: the database session whose open transaction holds the
   * ceiling, which `holdbackSeconds` is the age of. Null when the page is not
   * held back or `holdbackSeconds` is 0.
   */
  heldBy: HeldBy | null;
  [key: string]: unknown;
}

/** What `federationAdmin.listPeers()` and `getPeer()` read of the last message a peer sent. */
export type FederationPeerInboundKind = 'co-sign-request' | 'dispute' | 'other' | 'signal' | 'state-transition';

/** Why a federation leg failed for good (`FederationLeg.reason`). */
export type FederationLegReason =
  | 'co_sign_peer_terminal_reject'
  | 'dlq_retention'
  | 'operator_discarded'
  | 'peer_holds_terminal'
  | 'peer_inactive'
  | 'peer_not_applied'
  | 'peer_not_found'
  | 'peer_terminal_reject'
  | 'retry_exhausted'
  | 'signal_expired'
  | 'stale_dispatch'
  | 'superseded'
  | 'unrecorded';

/** Where a federation outbound DLQ entry stands (`FederationDlqEntryDetail.state`). */
export type FederationDlqState =
  | 'abandoned'
  | 'completed'
  | 'discarded'
  | 'recovered'
  | 'requeued'
  | 'superseded'
  | 'waiting';

/** One dead-lettered outbound job, read by id: the list row plus where it stands. */
export interface FederationDlqEntryDetail extends FederationDlqEntry {
  state: FederationDlqState;
  /** When the entry was settled (recovered, discarded or completed). */
  completedOn?: string;
  nextSteps?: NextStep[];
}

/** Body of `federationAdmin.recoverDlq()`. */
export interface RecoverFederationDlqParams {
  limit?: number;
  dryRun?: boolean;
  /** Replay only the dead letters bound for this peer. */
  peerHubId?: string;
  /** Replay only the dead letters about this record. */
  recordId?: string;
}

/** Result of `federationAdmin.recoverDlq()`. */
export interface RecoverFederationDlqResult {
  recovered: number;
  inspected: number;
  /** Entries a newer dispatch of the same leg replaced, so they were dropped rather than replayed. */
  superseded: number;
  dryRun: boolean;
  nextSteps?: NextStep[];
}

/** Result of `federationAdmin.discardDlq()`. */
export interface DiscardFederationDlqResult {
  discarded: true;
  entry: Omit<FederationDlqEntryDetail, 'nextSteps'>;
  /** Whether the entry's body names a leg, so one was marked given up. */
  namesLeg: boolean;
  /** How many legs were given up with reason `operator_discarded`. */
  legsMarked: number;
  nextSteps?: NextStep[];
}

/** Body of `federationAdmin.discardDlq()` and `pausePeer()`: an optional reason (max 500 characters). */
export interface FederationOperatorReasonParams {
  reason?: string;
}

/** One outbound leg that did not reach its peer (`GET /federation/v1/admin/legs`). */
export interface FederationFailedLeg {
  legId: string;
  recordId: string;
  peerHubId: string;
  kind: FederationLegKind;
  /** What the leg carried: a status as the Record's `status` reads it, a recommendation or a dispute action. */
  carried?: string | null;
  idempotencyKey?: string | null;
  reason?: FederationLegReason | null;
  abandoned: boolean;
  abandonedAt?: string | null;
  attempts: number;
  lastAttemptedAt?: string | null;
  lastError?: string | null;
  lastErrorReason?: FederationLegErrorReason | null;
  failedAt: string;
  recordStatus: string;
  /** The peer's status now: null when the peer row is gone. */
  peerStatus?: FederationPeerStatusFilter | null;
}

/** Query of `federationAdmin.listLegs()`. */
export interface ListFederationLegsParams {
  limit?: number;
  cursor?: string;
  peerHubId?: string;
  recordId?: string;
  kind?: FederationLegKind;
  reason?: FederationLegReason;
}

/** One leg this Server wrote for a peer, with its delivery status (`GET /federation/v1/admin/peers/{peerHubId}/records`). */
export interface FederationPeerLeg {
  legId: string;
  recordId: string;
  kind: FederationLegKind;
  status: FederationLegStatus;
  /** What the latest dispatch carried: a status as the Record's `status` reads it, a recommendation or a dispute action. */
  carried?: string | null;
  outcome?: FederationVerdict | null;
  idempotencyKey?: string | null;
  deliveredAt?: string | null;
  reason?: FederationLegReason | null;
  abandoned: boolean;
  attempts: number;
  lastAttemptedAt?: string | null;
  lastError?: string | null;
  lastErrorReason?: FederationLegErrorReason | null;
  createdAt: string;
  updatedAt: string;
  recordStatus: string;
}

/** Query of `federationAdmin.listPeerRecords()`. */
export interface ListFederationPeerRecordsParams {
  limit?: number;
  cursor?: string;
  status?: FederationLegStatus;
  kind?: FederationLegKind;
  recordId?: string;
}

/** Body of `federationAdmin.resendToPeer()`. */
export interface ResendToPeerParams {
  /** Re-send one record only. */
  recordId?: string;
  limit?: number;
  /** Change nothing: list what would be sent. */
  dryRun?: boolean;
  /** Consider records changed at or after this instant. */
  since?: string;
  /** `nextCursor` of the previous page. */
  cursor?: string;
}

/** Why `resendToPeer()` considered a record: what is missing or stale on the peer's side. */
export type FederationResendBasis = 'expired_signal' | 'failed_leg' | 'missing_leg' | 'stale_leg';

/** What `resendToPeer()` did with one record. */
export type FederationResendOutcome = 'pending_recovery' | 'sent' | 'skipped' | 'would_send';

/** Why `resendToPeer()` skipped a record. */
export type FederationResendSkipReason =
  | 'leg_in_flight'
  | 'no_local_identity'
  | 'not_owned'
  | 'not_published'
  | 'not_shared'
  | 'nothing_to_send'
  | 'org_deactivated_at_publish'
  | 'peer_not_active'
  | 'record_not_found'
  | 'share_off_at_publish'
  | 'superseded'
  | 'up_to_date';

/** One record `resendToPeer()` handled. */
export interface FederationResendItem {
  recordId: string;
  peerHubId: string;
  basis?: FederationResendBasis | null;
  outcome: FederationResendOutcome;
  skipReason?: FederationResendSkipReason | null;
  /** The legs sent (or that a dry run would send). */
  sends: {
    stateTransition?: { state: string };
    signal?: { recommendation: SettlementSignal; outcome?: FederationVerdict | null; reasonCode?: string | null };
    dispute?: { disputeId: string; action: DisputeProtocolAction; disputeStatus: string };
  };
  /** Older legs the sent ones replaced. */
  superseded: Array<{ kind: FederationLegKind; idempotencyKey?: string | null; carried?: string | null }>;
}

/** Where the entitlement window of a `resendToPeer()` starts: the peer's own history, or the operator's `since`. */
export type FederationResendEntitledSource = 'operator' | 'peer_history';

/** Result of `federationAdmin.resendToPeer()`. */
export interface ResendToPeerResult {
  peerHubId: string;
  dryRun: boolean;
  entitledSince?: string | null;
  entitledSinceSource: FederationResendEntitledSource;
  items: FederationResendItem[];
  sent: number;
  pendingRecovery: number;
  skipped: number;
  /** Set when the run stopped early on an error at one record. */
  stopped?: { recordId: string; error: string } | null;
  nextCursor?: string | null;
  hasMore: boolean;
  nextSteps?: NextStep[];
}

/** Why an ephemeral cert listing row reads as it does: `active`, `expired` or `revoked`. */
export type EphemeralCertStatus = 'active' | 'expired' | 'revoked';

/** One row of `admin.listEphemeralCerts()`: identifiers and instants only. */
export interface AdminEphemeralCert {
  id: string;
  agentId: string;
  agentOrgId: string;
  trustedIssuerId: string;
  orgId?: string | null;
  oidcIss: string;
  oidcSub: string;
  publicKeyThumbprint: string;
  scopes: string[];
  signingKeyId: string;
  issuedAt: string;
  expiresAt: string;
  status: EphemeralCertStatus;
  revokedAt?: string | null;
  /** Who revoked it. */
  revokedBy?: string | null;
  revocationReason?: EphemeralCertRevocationReason | null;
}

/** Query of `admin.listEphemeralCerts()`. Without the `include*` flags only certs that still authenticate are listed. */
export interface ListEphemeralCertsParams extends CursorListParams {
  agentId?: string;
  trustedIssuerId?: string;
  /** Add certs past their `expiresAt`. */
  includeExpired?: boolean;
  /** Add revoked certs. */
  includeRevoked?: boolean;
}

/** Result of `admin.revokeAgentCerts()`. */
export interface RevokeAgentCertsResult {
  agentId: string;
  /** Live certs revoked; 0 when the agent had none. */
  revokedCount: number;
  certIds: string[];
  nextSteps?: NextStep[];
}

/** The issuer a Server signs under, as recorded, beside the configured one and any change in flight. */
export interface ServerIssuerState {
  /** The issuer the database recorded; null before a boot of this release recorded one. */
  issuer?: string | null;
  /** The value `AGLEDGER_EXTERNAL_URL` carries in this process. */
  configuredIssuer: string;
  recordedAt?: string | null;
  /** A change announced and not yet booted under. */
  pending?: { issuer: string; announcedAt: string; announcementEntryId: string } | null;
  /** The last completed change. */
  lastChange?: {
    previousIssuer: string;
    changedAt: string;
    announcementEntryId: string;
    changeEntryId?: string | null;
  } | null;
}

/** Result of `admin.getIssuer()`. */
export interface ServerIssuer extends ServerIssuerState {
  nextSteps?: NextStep[];
}

/** Body of `admin.announceIssuerChange()`. */
export interface AnnounceIssuerChangeParams {
  /** The new issuer: the exact `AGLEDGER_EXTERNAL_URL` the Server restarts under. */
  issuer: string;
  note?: string;
}

/** Result of `admin.announceIssuerChange()`. */
export interface AnnounceIssuerChangeResult {
  announcementEntryId: string;
  state: ServerIssuerState;
  warnings: string[];
  consequences: string[];
  nextSteps: NextStep[];
}

/** Body of `admin.withdrawIssuerChange()`. */
export interface WithdrawIssuerChangeParams {
  note?: string;
}

/** Result of `admin.withdrawIssuerChange()`. */
export interface WithdrawIssuerChangeResult {
  withdrawalEntryId: string;
  withdrawnIssuer: string;
  state: ServerIssuerState;
  nextSteps: NextStep[];
}

/** One signed tree head of the org's SCITT log (`scitt.listCheckpoints()`). */
export interface ScittSignedHead extends ScittCheckpoint {
  signedAt: string;
}

/** Query of `scitt.listCheckpoints()`. */
export interface ListScittCheckpointsParams {
  cursor?: string;
  limit?: number;
  /** Only the heads at this tree size. */
  treeSize?: number;
}

/** Query of `scitt.getConsistencyProof()`: `0 < first <= second <=` the current tree size. */
export interface ScittConsistencyProofParams {
  first: number;
  second: number;
}

/**
 * An RFC 9162 section 2.1.4 consistency proof that the tree of size `first` is
 * a prefix of the tree of size `second`. Verify `consistencyPath` against the
 * `rootHex` of the two signed heads you hold (`scitt.listCheckpoints()`), not
 * against the roots returned here.
 */
export interface ScittConsistencyProof {
  logId: string;
  first: number;
  second: number;
  firstRootHex: string;
  secondRootHex: string;
  /** Lowercase hex, in the order the RFC 9162 verifier consumes it; empty when `first == second`. */
  consistencyPath: string[];
}

/** Body of `schemas.disableVersion()` and `enableVersion()`: the publisher and org scope travel in the query. */
export interface SchemaVersionScopeOptions extends SchemaScopeOptions {
  /** Platform keys: the org that owns the schema. */
  orgId?: string;
}

/** Result of `schemas.disableVersion()` and `schemas.enableVersion()`. */
export interface SchemaVersionLifecycleResult {
  type?: RecordType;
  version?: number;
  publisher?: string;
  /** Post-state of the version: `DISABLED` after a disable, `ACTIVE` or `DISABLED` (type disabled) after an enable. */
  status?: 'ACTIVE' | 'DISABLED';
  /** True after `disableVersion()`, false after `enableVersion()`. */
  versionDisabled?: boolean;
  /** The type's own state, apart from this version's. */
  typeStatus?: 'ACTIVE' | 'DISABLED';
  /** The versions a create may now pin. */
  activeVersions?: number[];
  /** The version a create that omits `contractVersion` binds, or null when none is active. */
  currentVersion?: number | null;
  nextSteps?: NextStep[];
}

/** Options of `schemas.getManifest()`. */
export interface SchemaManifestOptions extends SchemaScopeOptions {
  /** Export this registered version instead of the latest. */
  version?: number;
}

/** Backup health on `GET /v1/admin/ops-summary` and `system-health`. */
export type BackupStatus = 'none' | 'not_assessed' | 'ok' | 'stale' | 'unread';

/** Which mechanism wrote the newest backup. */
export type BackupSource = 'compose' | 'helm_cronjob' | 'helm_pre_upgrade';

/** The newest database backup as the Server read it. */
export interface BackupHealth {
  status: BackupStatus;
  lastCompletedAt: string | null;
  lastStartedAt: string | null;
  sizeBytes: number | null;
  source: BackupSource | null;
  ageSeconds: number | null;
  /** The age beyond which `status` reads `stale`. */
  maxAgeHours: number;
}

// Permits: approval before an action

/** Body of `POST /v1/records/{id}/redeem`. */
export interface RedeemPermitParams {
  /**
   * The digest of the action about to be performed: `actionDigest(criteria)`.
   * A digest other than the permit's is refused (`permit_digest_mismatch`).
   */
  actionDigest: string;
  /**
   * Your id for this one use, 1 to 128 characters, unique per permit. Sending
   * the same one again returns the first answer with `replayed: true` and uses
   * nothing, so reuse it when a response was lost.
   */
  requestId: string;
}

/** One use of an approved permit (`POST /v1/records/{id}/redeem`). Perform the action on this answer and on nothing else. */
export interface PermitRedemption {
  recordId: string;
  /** The digest of the action the approval covers. */
  actionDigest: string;
  requestId: string;
  /** Which use of the permit this is, from 1. */
  redemptionNumber: number;
  /** How many uses the approval allows. */
  redemptionsAllowed: number;
  /** How many uses were left after this one. */
  redemptionsRemaining: number;
  redeemedAt: string;
  /** The permit's status as this redemption left it: REDEEMED after the last use, else APPROVED. */
  status: RecordStatus;
  /** When the approval ends. */
  deadline: string;
  /** True when this `requestId` had already been redeemed and this is that answer again. */
  replayed: boolean;
  nextSteps?: NextStep[];
}

/** Who wrote a permit entry, as the chain records it. */
export interface PermitEvidenceActor {
  /** The API key that called. A sign-in or an ephemeral cert has none and carries one fixed id; `oidcIss` and `oidcSub` say who that was. */
  keyId: string;
  /** `agent`, `admin` or `platform`. */
  role: string;
  /** The agent for an agent key, the org for an admin one. */
  ownerId: string;
  /** The owner's name now. Not part of the entry. */
  displayName: string | null;
  oidcIss: string | null;
  oidcSub: string | null;
  /** The party a validated `AGLedger-On-Behalf-Of` token said the call was for. */
  onBehalfOf: { iss: string; sub: string } | null;
}

/** The names of the checks `GET /v1/records/{id}/permit-evidence` runs. */
export type PermitEvidenceCheckName =
  | 'chain_intact'
  | 'record_matches_chain'
  | 'decider_is_separate'
  | 'action_digest_consistent'
  | 'redemptions_within_approval'
  | 'redemption_numbers_complete'
  | 'redemptions_match_chain'
  | 'no_redemption_after_end'
  | (string & {});

/**
 * The evidence on one permit (`GET /v1/records/{id}/permit-evidence`): who
 * asked for which exact action, who decided and when, every use, and the
 * checks that hold the signed entries, the Record and the stored uses to each
 * other. It describes what happened; only a redeem clears an action to run.
 */
export interface PermitEvidenceReport {
  recordId: string;
  type: string;
  /** The Type version the permit is pinned to. */
  contractVersion: string;
  status: RecordStatus;
  /** `inconsistent` when any check failed. */
  overall: 'consistent' | 'inconsistent';
  actionDigest: string | null;
  /** The exact action, from the signed creation entry. */
  criteria: Record<string, unknown>;
  requestedBy: PermitRequester | null;
  /** The agent that created the permit. */
  principalAgentId: string;
  /** The creation entry. Null when the chain holds none. */
  request: { requestedAt: string; actor: PermitEvidenceActor; deadline: string | null } | null;
  decision: {
    /** `none` when no approver decided it. */
    outcome: 'approved' | 'denied' | 'none';
    decidedAt: string | null;
    actor: PermitEvidenceActor | null;
    /** The approver's `note`, or its `reason` for a denial. */
    statement: string | null;
    /** When the approval ends; null unless approved. */
    deadline: string | null;
    /** How many uses the approval allowed; null unless approved. */
    redemptionsAllowed: number | null;
  };
  /** Every use, in chain order, then any stored use no entry accounts for. */
  redemptions: Array<{
    redemptionNumber: number | null;
    requestId: string | null;
    redeemedAt: string | null;
    redeemedByKeyId: string | null;
    /** Its PERMIT_REDEEMED entry; null when the chain holds none. */
    chainPosition: number | null;
  }>;
  revocation: { revokedAt: string; actor: PermitEvidenceActor; reason: string | null } | null;
  expiry: { expiredAt: string; previousStatus: string | null } | null;
  /** Every check, passed or failed. */
  checks: Array<{ name: PermitEvidenceCheckName; passed: boolean; detail: string }>;
  /** What this answer does not establish, and why. */
  notChecked: Array<{ name: string; detail: string }>;
  nextSteps?: NextStep[];
  /** Present on a read the Server logs: one by a caller that is not a party to the Record. */
  recordRead?: RecordReadCompletion;
}

// Gate policy: which requests an API gateway holds for approval

/** One route of a gate policy: the requests it matches are held until a permit of `type` is approved. */
export interface GatePolicyRoute {
  /** Exact host names, lowercase, without a port. Omit to match any host. */
  hosts?: string[];
  /** HTTP methods, uppercase. Omit to match any method. A route that lists GET holds HEAD too. */
  methods?: string[];
  /** One of `exact` (this path and no other) or `prefix` (this path and every path below it). */
  path: { exact?: string; prefix?: string };
  /** The permit Type the approval is asked for under. `permit-http-request-v1` is seeded for this. */
  type: string;
  /** Headers whose values are part of the approved action. */
  boundHeaders: string[];
  /** How much of the body the action carries: its digest and readable JSON, its digest only, or nothing. */
  body: 'full' | 'digest' | 'none';
  /** Where the gateway puts the caller it authenticated, which becomes the permit's `requestedBy`. */
  caller: { subjectHeader: string; issuerHeader?: string };
}

/** Body of `PUT /v1/admin/gate/policy`: the whole list, in order, first match wins. */
export interface SetGatePolicyParams {
  routes: GatePolicyRoute[];
}

/** An org's gate policy (`GET` / `PUT /v1/admin/gate/policy`). */
export interface GatePolicy {
  orgId: string;
  routes: GatePolicyRoute[];
  /** When the list was last replaced; null when this org never had one. */
  updatedAt: string | null;
  /** `provisioning` while the provisioning directory declares this list, which refuses a PUT with 409. */
  managedBy: 'provisioning' | null;
  /** Why the list the provisioning directory last declared was not applied, or null. */
  declaredUnapplied: string | null;
  /** True while the org has no list but a declared one that was refused: every gate check answers `gate-unavailable`. */
  checksRefused: boolean;
  nextSteps?: NextStep[];
}
