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
const { uncomputableNote, unverifiableDetail, verifyExport } = await import('../verify/verify-export.js');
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

  it('with an entry checked under a key of a type this build cannot compute, is failed', () => {
    const exp = load();
    const meta = exp.exportMetadata as unknown as { signingPublicKeys: Record<string, string> };
    const other = exp.entries.find((e) => meta.signingPublicKeys[e.integrity.signingKeyId ?? ''] !== undefined && e.integrity.signingKeyId !== exp.entries[0]!.integrity.signingKeyId)!;
    meta.signingPublicKeys[other.integrity.signingKeyId!] = generateKeyPairSync('x25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    const result = verifyExport(exp);
    expect(result.uncomputable.algorithms).toEqual(expect.arrayContaining([{ algorithm: 'Ed25519', cause: 'host' }, { algorithm: null, cause: 'build' }]));
    expect(result.verdict).toBe('failed');
  });
});

// A Server that moved from Ed25519 to ES384: its Ed25519 history, with the
// closure the ES384 key signed for the Ed25519 key. pins.json names its keys.
const SUCCESSOR = (name: string): RecordAuditExport =>
  JSON.parse(readFileSync(new URL(`./fixtures/es384-successor/${name}`, import.meta.url), 'utf8')) as RecordAuditExport;
const PINS = JSON.parse(readFileSync(new URL('./fixtures/es384-successor/pins.json', import.meta.url), 'utf8')) as Record<string, { ed25519: string; es384: string }>;

describe('verifyExport on a host that refuses Ed25519, a Server that moved to ES384', () => {
  const pins = PINS['ed25519-history.json']!;

  it('is unverifiable under each pin and with none; under the ES384 pin only the data signatures are assumed', () => {
    for (const anchors of [[], [pins.ed25519, pins.es384]]) {
      expect(verifyExport(SUCCESSOR('ed25519-history.json'), anchors.length > 0 ? { trustAnchors: anchors } : {}).verdict).toBe('unverifiable');
    }
    // Under the ES384 pin a key is trusted only through signatures this host
    // computed: the ES384 key's own half of the succession reaches the
    // Ed25519 key.
    const es384 = verifyExport(SUCCESSOR('ed25519-history.json'), { trustAnchors: [pins.es384] });
    expect(es384.verdict).toBe('unverifiable');
    expect(es384.uncomputable.assumed).toBe('data');
    const both = verifyExport(SUCCESSOR('ed25519-history.json'), { trustAnchors: [pins.ed25519, pins.es384] });
    expect(both.uncomputable.assumed).toBe('data');
    const result = verifyExport(SUCCESSOR('ed25519-history.json'), { trustAnchors: [pins.ed25519] });
    expect(result.verdict).toBe('unverifiable');
    expect(result.uncomputable).toMatchObject({ consequences: ['KEY_CLOSURE_INVALID'], assumed: 'data-and-key-statements', anchorAlgorithms: ['Ed25519'] });
    const detail = unverifiableDetail(result.uncomputable);
    expect(detail).toContain('The other findings listed (KEY_CLOSURE_INVALID) rest on key statements this host could not check');
    expect(detail).toContain("pin the Server's current key of an algorithm this host computes");
    expect(detail).not.toMatch(/Nothing was found wrong|with them verified, nothing fails/);
    const es384Entries = verifyExport(SUCCESSOR('es384-entries.json'), { trustAnchors: [PINS['es384-entries.json']!.ed25519] });
    expect(es384Entries.verdict).toBe('unverifiable');
  });

  it('with an entry hash altered, is failed, and brokenAt is that entry rather than a check this host refused', () => {
    const exp = SUCCESSOR('ed25519-history.json');
    exp.entries[2]!.integrity.payloadHash = 'cc'.repeat(32);
    const result = verifyExport(exp, { trustAnchors: [pins.es384] });
    expect(result.verdict).toBe('failed');
    expect(result.entries[0]?.code).toBe('CHAIN_UNSUPPORTED_ALGORITHM');
    expect(result.brokenAt).toMatchObject({ position: exp.entries[2]!.chainPosition, code: 'CHAIN_HASH_MISMATCH' });
    expect(uncomputableNote(result.uncomputable)).toMatch(/^Beside that, \d+ signature checks under Ed25519 could not be computed on this host/);
  });
});

describe('verifyExport on a host that refuses Ed25519: forgeries of a record a Server signed under ES384', () => {
  const read = (name: string): RecordAuditExport =>
    JSON.parse(readFileSync(new URL(`./fixtures/es384-forgeries/${name}`, import.meta.url), 'utf8')) as RecordAuditExport;
  const pins = JSON.parse(readFileSync(new URL('./fixtures/es384-forgeries/pins.json', import.meta.url), 'utf8')) as { es384: string; ed25519: string; rows: Record<string, string> };

  it('the genuine record is trusted, and every forgery failed, under the ES384 pin and under both pins', () => {
    expect(verifyExport(read('genuine.json'), { trustAnchors: [pins.es384] }).verdict).toBe('trusted');
    for (const file of Object.keys(pins.rows)) {
      for (const anchors of [[pins.es384], [pins.ed25519, pins.es384]]) {
        const result = verifyExport(read(file), { trustAnchors: anchors });
        expect(result.verdict).toBe('failed');
        expect(result.brokenAt?.code).not.toBe('CHAIN_UNSUPPORTED_ALGORITHM');
      }
    }
  });
});

describe('verifyExport on a host that refuses Ed25519: two Ed25519 keys before ES384', () => {
  const dir = './fixtures/es384-two-ed25519-keys/';
  const exp = JSON.parse(readFileSync(new URL(`${dir}export.json`, import.meta.url), 'utf8')) as RecordAuditExport;
  const pins = JSON.parse(readFileSync(new URL(`${dir}pins.json`, import.meta.url), 'utf8')) as { es384: string; ed1: string; ed2: string };

  it('is failed under the ES384 pin: the first key signs an entry and is reached only through the half this host refused', () => {
    const result = verifyExport(exp, { trustAnchors: [pins.es384] });
    expect(result.verdict).toBe('failed');
    expect(result.brokenAt?.code).toBe('KEY_STATEMENT_INVALID');
    expect(result.keyTrust.undecidedKeyIds).toContain(pins.ed1);
  });
});
