import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * A host whose OpenSSL FIPS provider is active: getFips() reports 1 and an
 * EdDSA verify() throws, everything else is real. verifyExport passes the
 * core's `unverifiable` verdict through.
 */
vi.mock('node:crypto', async () => {
  const actual = await vi.importActual<typeof import('node:crypto')>('node:crypto');
  const isEd25519 = (key: unknown): boolean => {
    const candidate = key !== null && typeof key === 'object' && 'key' in key ? (key as { key: unknown }).key : key;
    return candidate !== null && typeof candidate === 'object'
      && (candidate as { asymmetricKeyType?: string }).asymmetricKeyType === 'ed25519';
  };
  return {
    ...actual,
    default: actual,
    getFips: () => 1,
    verify: (algorithm: unknown, data: unknown, key: unknown, signature: unknown) => {
      if (isEd25519(key)) {
        const err: Error & { code?: string } = new Error('error:03000096:digital envelope routines::operation not supported for this keytype');
        err.code = 'ERR_OSSL_EVP_OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE';
        throw err;
      }
      return (actual.verify as (...a: unknown[]) => boolean)(algorithm, data, key, signature);
    },
  };
});

const { generateKeyPairSync } = await import('node:crypto');
const { unverifiableDetail, verifyExport } = await import('../verify/verify-export.js');
type RecordAuditExport = import('../types.js').RecordAuditExport;

// An Ed25519 history handed over to ES256 and ML-DSA keys.
const load = (): RecordAuditExport =>
  JSON.parse(readFileSync(new URL('../../testdata/conformance/export/history-sealed-valid.json', import.meta.url), 'utf8')) as RecordAuditExport;

describe('verifyExport on a host that refuses Ed25519', () => {
  it('passes the unverifiable verdict through, with uncomputable and the sentence for it', () => {
    const result = verifyExport(load());
    expect(result.valid).toBe(false);
    expect(result.verdict).toBe('unverifiable');
    expect(result.uncomputable.algorithms).toEqual([{ algorithm: 'Ed25519', cause: 'host' }]);
    expect(unverifiableDetail(result.uncomputable)).toMatch(/signature checks? under Ed25519 could not be computed on this host\. /);
  });

  it('with a key of a type this build cannot compute among its keys, is failed', () => {
    const exp = load();
    const meta = exp.exportMetadata as unknown as { signingPublicKeys: Record<string, string> };
    meta.signingPublicKeys['ab'.repeat(8)] = generateKeyPairSync('x25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    const result = verifyExport(exp);
    expect(result.entries.filter((e) => !e.valid).every((e) => e.code === 'CHAIN_UNSUPPORTED_ALGORITHM')).toBe(true);
    expect(result.keyTrust.findings).toEqual([]);
    expect(result.uncomputable.algorithms).toEqual(expect.arrayContaining([{ algorithm: 'Ed25519', cause: 'host' }, { algorithm: null, cause: 'build' }]));
    expect(result.verdict).toBe('failed');
  });
});
