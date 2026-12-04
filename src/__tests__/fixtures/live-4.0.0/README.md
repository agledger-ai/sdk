# Walks of the bulk and schema-chain exports, from Server 4.0.0

Unmodified pages a Server 4.0.0 install served under an ML-DSA-87 vault key on
the batched signing cadence, each walk saved from its first page to the one
whose `nextCursor` is null, one page per file. Copied from
`@agledger/verify-core`'s `src/__tests__/fixtures/live-4.0.0/`.

- `bulk-json`: `GET /v1/audit-vault/export`, eight JSON pages, 69 entries;
- `schema-json`: `GET /v1/audit-vault/schema-chain/export`, three pages, 8 entries;
- `verification-keys.json`: that install's `GET /v1/verification-keys`. The pin
  is the SHA-256 of its first key's SPKI DER.

Tests edit copies, never these files.
