import { path } from '../path.js';
import type { HttpClient } from '../http.js';
import type {
  RecordType,
  SchemaListItem,
  TypeSchema,
  SchemaValidationResult,
  Page,
  RequestOptions,
  MetaSchema,
  SchemaTemplate,
  SchemaPreviewInput,
  SchemaPreviewResult,
  SchemaDiffResult,
  SchemaManifest,
  SchemaImportParams,
  RegisterSchemaParams,
  SchemaVersionDetail,
  UpdateSchemaVersionParams,
  SchemaManifestExport,
  SchemaScopeOptions,
  SchemaDeleteResult,
  SchemaRulesResult,
  SchemaLifecycleResult,
  ListSchemasParams,
  SchemaManifestOptions,
  SchemaVersionScopeOptions,
  SchemaVersionLifecycleResult,
} from '../types.js';

/**
 * Split the publisher scope out of the options bag. It travels as a query
 * param on every `/v1/schemas/{type}` call; everything else is request-level.
 */
function scope(options?: SchemaScopeOptions): {
  request: RequestOptions | undefined;
  params: Record<string, unknown> | undefined;
} {
  if (!options) return { request: undefined, params: undefined };
  const { publisher, ...request } = options;
  return { request, params: publisher === undefined ? undefined : { publisher } };
}

/** Like {@link scope}, with the `orgId` a platform key names. */
function versionScope(options?: SchemaVersionScopeOptions): {
  request: RequestOptions | undefined;
  params: Record<string, unknown> | undefined;
} {
  if (!options) return { request: undefined, params: undefined };
  const { publisher, orgId, ...request } = options;
  const params: Record<string, unknown> = {};
  if (publisher !== undefined) params.publisher = publisher;
  if (orgId !== undefined) params.orgId = orgId;
  return { request, params: Object.keys(params).length ? params : undefined };
}

export class SchemasResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * List available Type schemas, one catalog row per (publisher, type).
   *
   * Two rows sharing a `type` under different `publisher` labels is the state
   * that makes every other call on this resource ambiguous. Read `publisher`
   * off the row you want and pass it back as the `publisher` option.
   */
  list(params?: ListSchemasParams, options?: RequestOptions): Promise<Page<SchemaListItem>> {
    return this.http.getPage<SchemaListItem>('/v1/schemas', params as Record<string, unknown>, options);
  }

  /**
   * Delete a custom Type schema, scoped to the publisher the call resolves to.
   *
   * Read `publisher` off the result rather than inferring from the type's
   * absence: rows under any other publisher of the same type are untouched and
   * still in the catalog, so the type surviving a delete is expected.
   */
  delete(type: RecordType, options?: SchemaScopeOptions): Promise<SchemaDeleteResult> {
    const { request, params } = scope(options);
    return this.http.delete<SchemaDeleteResult>(path`/v1/schemas/${type}`, undefined, request, params);
  }

  /** Get the full JSON Schema for a Type. */
  get(type: RecordType, options?: SchemaScopeOptions): Promise<TypeSchema> {
    const { request, params } = scope(options);
    return this.http.get<TypeSchema>(path`/v1/schemas/${type}`, params, request);
  }

  /** Get the verification rules for a Type. */
  getRules(type: RecordType, options?: SchemaScopeOptions): Promise<SchemaRulesResult> {
    const { request, params } = scope(options);
    return this.http.get<SchemaRulesResult>(path`/v1/schemas/${type}/rules`, params, request);
  }

  /**
   * Dry-run completion validation against a Type's schema. Unlike the schema
   * reads this is not public: the key needs `schemas:read`, which every scope
   * profile except `agent-readonly` carries.
   */
  validateCompletion(type: RecordType, evidence: Record<string, unknown>, options?: SchemaScopeOptions): Promise<SchemaValidationResult> {
    const { request, params } = scope(options);
    return this.http.post<SchemaValidationResult>(path`/v1/schemas/${type}/validate`, { evidence }, request, params);
  }

  /**
   * Get the publisher's signed manifest for a Type: the exact bytes a peer
   * imports, with the `manifestDigest` federation compares schemas by. Pass
   * `version` to export that registered version rather than the latest.
   */
  getManifest(type: RecordType, options?: SchemaManifestOptions): Promise<SchemaManifestExport> {
    const { version, ...rest } = options ?? {};
    const { request, params } = scope(rest);
    return this.http.get<SchemaManifestExport>(
      path`/v1/schemas/${type}/manifest`,
      version === undefined ? params : { ...params, version },
      request,
    );
  }

  /** Get the meta-schema describing constraints and limits for custom schema authoring. */
  metaSchema(options?: RequestOptions): Promise<MetaSchema> {
    return this.http.get<MetaSchema>('/v1/schemas/meta-schema', undefined, options);
  }

  /** Get a template for creating a new schema based on an existing Type. */
  getTemplate(type: RecordType, options?: SchemaScopeOptions): Promise<SchemaTemplate> {
    const { request, params } = scope(options);
    return this.http.get<SchemaTemplate>(path`/v1/schemas/${type}/template`, params, request);
  }

  /** Get a blank template for creating a custom Type from scratch. */
  blank(options?: RequestOptions): Promise<SchemaTemplate> {
    return this.http.get<SchemaTemplate>('/v1/schemas/_blank', undefined, options);
  }

  /** List all versions of a Type schema. */
  getVersions(type: RecordType, options?: SchemaScopeOptions): Promise<Page<SchemaVersionDetail>> {
    const { request, params } = scope(options);
    return this.http.getPage<SchemaVersionDetail>(path`/v1/schemas/${type}/versions`, params, request);
  }

  /**
   * Get a specific version of a Type schema.
   *
   * The version counter is per (publisher, type) and shared across publishers,
   * so a second publisher's v2 reflects registration order rather than a newer
   * schema. Pin `publisher` before comparing versions across the two.
   */
  getVersion(type: RecordType, version: number, options?: SchemaScopeOptions): Promise<SchemaVersionDetail> {
    const { request, params } = scope(options);
    return this.http.get<SchemaVersionDetail>(path`/v1/schemas/${type}/versions/${version}`, params, request);
  }

  /**
   * Diff two versions of a Type schema.
   *
   * Pin `publisher` on a type two publishers offer. Unscoped, the call answers
   * 422 rather than resolving each side independently, which could otherwise
   * compare two unrelated publishers' schemas and report the difference as a
   * breaking change.
   */
  diff(type: RecordType, from: number, to: number, options?: SchemaScopeOptions): Promise<SchemaDiffResult> {
    const { request, params } = scope(options);
    return this.http.get<SchemaDiffResult>(path`/v1/schemas/${type}/diff`, { from, to, ...params }, request);
  }

  /** Preview a schema before registration. Returns validation results and compiled output. */
  preview(input: SchemaPreviewInput, options?: RequestOptions): Promise<SchemaPreviewResult> {
    return this.http.post<SchemaPreviewResult>('/v1/schemas/preview', input, options);
  }

  /** Register a new custom Type schema. */
  register(input: RegisterSchemaParams, options?: RequestOptions): Promise<SchemaVersionDetail> {
    return this.http.post<SchemaVersionDetail>('/v1/schemas', input, options);
  }

  /** Change a schema version's compatibility mode, which is all this route updates. */
  updateVersion(type: RecordType, version: number, body: UpdateSchemaVersionParams, options?: SchemaScopeOptions): Promise<SchemaVersionDetail> {
    const { request, params } = scope(options);
    return this.http.patch<SchemaVersionDetail>(path`/v1/schemas/${type}/versions/${version}`, body, request, params);
  }

  /** Disable a Type. Records of this Type can no longer be created; existing Records are unaffected. */
  disable(type: RecordType, options?: SchemaScopeOptions): Promise<SchemaLifecycleResult> {
    const { request, params } = scope(options);
    return this.http.patch<SchemaLifecycleResult>(path`/v1/schemas/${type}/disable`, {}, request, params);
  }

  /** Re-enable a previously disabled Type. */
  enable(type: RecordType, options?: SchemaScopeOptions): Promise<SchemaLifecycleResult> {
    const { request, params } = scope(options);
    return this.http.patch<SchemaLifecycleResult>(path`/v1/schemas/${type}/enable`, {}, request, params);
  }

  /**
   * Retire one version of a Type, leaving its other versions as they are. A
   * create that pins the version (`contractVersion`) is refused; one that
   * omits it binds the highest ACTIVE version. Records already created under
   * it are unaffected. The retirement outlasts a type-level `disable()` and
   * `enable()`: only {@link enableVersion} ends it. Pin `publisher` on a type
   * two publishers offer; platform keys name the owning org with `orgId`.
   */
  disableVersion(type: RecordType, version: number, options?: SchemaVersionScopeOptions): Promise<SchemaVersionLifecycleResult> {
    const { request, params } = versionScope(options);
    return this.http.patch<SchemaVersionLifecycleResult>(path`/v1/schemas/${type}/versions/${version}/disable`, {}, request, params);
  }

  /** End the retirement {@link disableVersion} made, so creates may pin the version again. */
  enableVersion(type: RecordType, version: number, options?: SchemaVersionScopeOptions): Promise<SchemaVersionLifecycleResult> {
    const { request, params } = versionScope(options);
    return this.http.patch<SchemaVersionLifecycleResult>(path`/v1/schemas/${type}/versions/${version}/enable`, {}, request, params);
  }

  /**
   * Import a third-party schema manifest. Pass the bare manifest, or a peer's
   * whole `schemas.getManifest()` response: its `manifestDigest` is sent with
   * it, and the Server refuses the import with 400 before writing anything when
   * the manifest does not hash to that digest (`params.manifestDigest` wins
   * when both are given).
   *
   * Idempotent on full-tuple match (publisher, type, version, org, digest):
   * re-posting the same manifest returns the existing row (HTTP 200 instead
   * of 201). Posting the same publisher/type/version with different bytes is
   * a 409. Requires the `schemas:admin` scope.
   */
  import_(
    source: SchemaManifest | SchemaManifestExport,
    params?: SchemaImportParams,
    options?: RequestOptions,
  ): Promise<SchemaVersionDetail> {
    const body: Record<string, unknown> =
      'manifest' in source
        ? { manifest: source.manifest, manifestDigest: source.manifestDigest }
        : { manifest: source };
    return this.http.post<SchemaVersionDetail>('/v1/schemas/import', { ...body, ...params }, options);
  }
}
