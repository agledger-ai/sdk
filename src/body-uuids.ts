/**
 * The request-body fields that name a row by UUID, per route. The Server
 * folds a UUID in a path, a query or a header to lowercase and refuses one in
 * a JSON body that is not lowercase (400, with the lowercase id in its
 * `recoveryHint`), so the SDK sends these fields in the spelling the API
 * returns. Only identifier fields are listed: `criteria`, `metadata` and every
 * other caller-owned value go out exactly as given. A test holds this table to
 * the body fields the spec types as a UUID.
 */
export const UUID_BODY_FIELDS: ReadonlyArray<readonly [method: string, route: RegExp, fields: readonly string[]]> = [
  ['POST', /\/v1\/records$/, ['dependsOn[]', 'orgId', 'parentRecordId', 'performerAgentId', 'principalAgentId', 'requestedBy.agentId', 'supersedesRecordId']],
  ['POST', /\/v1\/records\/bulk$/, ['records[].dependsOn[]', 'records[].orgId', 'records[].parentRecordId', 'records[].performerAgentId', 'records[].principalAgentId', 'records[].supersedesRecordId']],
  ['POST', /\/v1\/records\/batch$/, ['ids[]']],
  ['POST', /\/v1\/records\/[^/]+\/verdict$/, ['completionId']],
  ['POST', /\/v1\/records\/[^/]+\/evaluate$/, ['completionIds[]']],
  ['POST', /\/v1\/compliance\/export$/, ['filters.orgId', 'filters.recordIds[]', 'filters.rootRecordId']],
  ['POST', /\/v1\/schemas\/import$/, ['orgId']],
  ['POST', /\/v1\/auth\/oidc\/cert$/, ['agentId']],
  ['POST', /\/v1\/admin\/agents$/, ['orgId']],
  ['POST', /\/v1\/admin\/api-keys$/, ['ownerId']],
  ['POST', /\/v1\/admin\/api-keys\/bulk-revoke$/, ['keyIds[]', 'ownerId']],
  ['POST', /\/v1\/admin\/vault\/anchors\/verify$/, ['recordId']],
  ['POST', /\/v1\/admin\/vault\/scan$/, ['recordId', 'recordIds[]']],
  ['POST', /\/v1\/admin\/records\/import$/, ['orgId', 'records[].performerAgentId', 'records[].principalAgentId']],
  ['POST', /\/v1\/admin\/trusted-issuers$/, ['orgId']],
  ['POST', /\/federation\/v1\/admin\/peering-tokens$/, ['boundOrgId', 'peerHubId']],
  ['POST', /\/federation\/v1\/admin\/peers\/[^/]+\/resend$/, ['recordId']],
  ['POST', /\/federation\/v1\/admin\/dlq\/recover$/, ['peerHubId', 'recordId']],
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `value` with the field at `segments` lowercased where it is a UUID, copying only what changes. */
function fold(value: unknown, segments: readonly string[]): unknown {
  const [head, ...rest] = segments;
  if (head === undefined) return typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : value;
  const each = head.endsWith('[]');
  const key = each ? head.slice(0, -2) : head;
  if (!isObject(value) || !(key in value)) return value;
  const child = value[key];
  const next = each
    ? Array.isArray(child) ? child.map((item) => fold(item, rest)) : child
    : fold(child, rest);
  const same = Array.isArray(next) && Array.isArray(child) ? next.every((item, i) => item === child[i]) : next === child;
  return same ? value : { ...value, [key]: next };
}

/**
 * The body to send for `method` on `pathname`: `body` itself, or a copy with
 * its identifier fields in lowercase when one was not. The caller's object is
 * never changed.
 */
export function withLowercaseIds(method: string, pathname: string, body: unknown): unknown {
  const route = UUID_BODY_FIELDS.find(([m, re]) => m === method && re.test(pathname));
  if (route === undefined) return body;
  return route[2].reduce((current, field) => fold(current, field.split('.')), body);
}
