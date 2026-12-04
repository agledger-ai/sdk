# Walks of the bulk and schema-chain exports, from Server 4.0.0

Unmodified pages a Server 4.0.0 install served under an ML-DSA-87 vault key on
the batched signing cadence, each walk saved from its first page to the one
whose `nextCursor` is null, one page per file. Copied from
`@agledger/verify-core`'s `src/__tests__/fixtures/live-4.0.0/`.

- `bulk-json`: `GET /v1/audit-vault/export`, eight JSON pages, 69 entries;
- `schema-json`: `GET /v1/audit-vault/schema-chain/export`, three pages, 8 entries;
- `checkpoints.json`: that install's `GET /v1/audit-vault/checkpoints`, one page of
  10 signed checkpoints, 9 of them at the last position of a chain the bulk walk holds;
- `verification-keys.json`: that install's `GET /v1/verification-keys`. The pin
  is the SHA-256 of its first key's SPKI DER.

These pages were served before the Server stated a page's read time, so they
carry no `exportMetadata.exportDate`. They exercise the path for pages that
state none: dated by the `exportDate` option or, on the schema chain, by
`checkpointEvidence.evidenceReadAt`. The conformance corpus's `bulk` and
`schema-chain` walks (`testdata/conformance/`) carry it.

Tests edit copies, never these files.
