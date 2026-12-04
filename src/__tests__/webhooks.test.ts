import { describe, it, expect } from 'vitest';
import { generateKeyPairSync, createHash, sign as edSign, type KeyObject } from 'node:crypto';
import { signPayload, parseSignatureHeader, verifySignature, constructEvent, verifyRfc9421, constructEventRfc9421 } from '../webhooks/verify.js';
import type { VerificationKey } from '../types.js';

describe('Webhook Verification', () => {
  const secret = 'whsec_test_secret_key';
  const body = '{"event":"record.fulfilled","data":{"id":"rec-123"}}';

  describe('signPayload', () => {
    it('produces valid header format', () => {
      const result = signPayload(body, secret, 1709913600);
      expect(result.header).toMatch(/^t=\d+,v1=[a-f0-9]+$/);
      expect(result.timestamp).toBe(1709913600);
      expect(result.signature).toMatch(/^[a-f0-9]{64}$/);
    });

    it('uses current time when no timestamp provided', () => {
      const result = signPayload(body, secret);
      const now = Math.floor(Date.now() / 1000);
      expect(Math.abs(result.timestamp - now)).toBeLessThan(2);
    });
  });

  describe('parseSignatureHeader', () => {
    it('parses valid header', () => {
      const parsed = parseSignatureHeader('t=1234567890,v1=abcdef0123456789');
      expect(parsed).not.toBeNull();
      expect(parsed!.timestamp).toBe(1234567890);
      expect(parsed!.signatures).toEqual(['abcdef0123456789']);
    });

    it('supports multiple v1 signatures (key rotation)', () => {
      const parsed = parseSignatureHeader('t=1234567890,v1=sig1,v1=sig2');
      expect(parsed!.signatures).toEqual(['sig1', 'sig2']);
    });

    it('returns null for invalid header', () => {
      expect(parseSignatureHeader('')).toBeNull();
      expect(parseSignatureHeader('invalid')).toBeNull();
      expect(parseSignatureHeader('t=abc')).toBeNull();
      expect(parseSignatureHeader('v1=sig')).toBeNull();
    });
  });

  describe('verifySignature', () => {
    it('verifies a valid signature', () => {
      const { header } = signPayload(body, secret);
      expect(verifySignature(body, header, secret)).toBe(true);
    });

    it('rejects wrong body', () => {
      const { header } = signPayload(body, secret);
      expect(verifySignature('wrong body', header, secret)).toBe(false);
    });

    it('rejects wrong secret', () => {
      const { header } = signPayload(body, secret);
      expect(verifySignature(body, header, 'wrong_secret')).toBe(false);
    });

    it('rejects expired signatures', () => {
      const oldTimestamp = Math.floor(Date.now() / 1000) - 600;
      const { header } = signPayload(body, secret, oldTimestamp);
      expect(verifySignature(body, header, secret)).toBe(false);
    });

    it('accepts within tolerance', () => {
      const recentTimestamp = Math.floor(Date.now() / 1000) - 100;
      const { header } = signPayload(body, secret, recentTimestamp);
      expect(verifySignature(body, header, secret, 300)).toBe(true);
    });

    it('caps tolerance at 300 seconds', () => {
      const oldTimestamp = Math.floor(Date.now() / 1000) - 400;
      const { header } = signPayload(body, secret, oldTimestamp);
      // Even with 600s tolerance, should be capped at 300
      expect(verifySignature(body, header, secret, 600)).toBe(false);
    });

    it('supports array of secrets (key rotation)', () => {
      const { header } = signPayload(body, secret);
      expect(verifySignature(body, header, ['old_secret', secret, 'new_secret'])).toBe(true);
    });

    it('rejects when no secret matches', () => {
      const { header } = signPayload(body, secret);
      expect(verifySignature(body, header, ['wrong1', 'wrong2'])).toBe(false);
    });
  });

  describe('constructEvent', () => {
    const eventBody = JSON.stringify({
      type: 'record.created',
      data: { id: 'rec-123', status: 'CREATED' },
      timestamp: '2026-03-16T12:00:00Z',
      id: 'evt-456',
    });

    it('verifies and parses in one step', () => {
      const { header } = signPayload(eventBody, secret);
      const event = constructEvent(eventBody, header, secret);
      expect(event.type).toBe('record.created');
      expect(event.data).toEqual({ id: 'rec-123', status: 'CREATED' });
      expect(event.timestamp).toBe('2026-03-16T12:00:00Z');
      expect(event.id).toBe('evt-456');
    });

    it('throws on invalid signature', () => {
      const { header } = signPayload(eventBody, 'wrong_secret');
      expect(() => constructEvent(eventBody, header, secret)).toThrow('Webhook signature verification failed');
    });

    it('throws on expired signature', () => {
      const oldTs = Math.floor(Date.now() / 1000) - 600;
      const { header } = signPayload(eventBody, secret, oldTs);
      expect(() => constructEvent(eventBody, header, secret)).toThrow('Webhook signature verification failed');
    });
  });
});

describe('RFC 9421 (ed25519) Webhook Verification', () => {
  // Replicates the API's outbound signer (webhooks.rfc9421-signer.ts) so the
  // SDK verifier is tested against the exact wire format it must accept.
  const IDEMPOTENCY = 'x-agledger-idempotency-key';
  const COVERED = ['content-digest', IDEMPOTENCY];
  const contentDigest = (raw: string) => `sha-256=:${createHash('sha256').update(raw, 'utf8').digest('base64')}:`;
  const sigParams = (created: number, kid: string) =>
    `(${COVERED.map((c) => `"${c}"`).join(' ')});created=${created};keyid="${kid}";alg="ed25519"`;

  function sign(opts: {
    rawBody: string;
    idempotencyKey: string;
    privateKey: KeyObject;
    keyId: string;
    created?: number;
  }): Record<string, string> {
    const created = opts.created ?? Math.floor(Date.now() / 1000);
    const cd = contentDigest(opts.rawBody);
    const params = sigParams(created, opts.keyId);
    const base = [`"content-digest": ${cd}`, `"${IDEMPOTENCY}": ${opts.idempotencyKey}`, `"@signature-params": ${params}`].join('\n');
    const signature = edSign(null, Buffer.from(base, 'utf8'), opts.privateKey);
    return {
      'content-digest': cd,
      'signature-input': `sig1=${params}`,
      signature: `sig1=:${signature.toString('base64')}:`,
      [IDEMPOTENCY]: opts.idempotencyKey,
    };
  }

  const kp = generateKeyPairSync('ed25519');
  const keyId = 'a1b2c3d4e5f60718';
  const spkiBase64 = kp.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const rawBase64 = Buffer.from(kp.publicKey.export({ format: 'jwk' }).x as string, 'base64url').toString('base64');
  const verificationKeys: VerificationKey[] = [
    { keyId, algorithm: 'Ed25519', publicKey: spkiBase64, publicKeyRaw: rawBase64, status: 'active', activatedAt: '2026-01-01T00:00:00.000000Z', retiredAt: null, statements: [] },
  ];
  const body = '{"type":"signal.emitted","data":{"recordId":"rec-1","signal":"SETTLE"},"timestamp":"2026-05-25T00:00:00Z","id":"evt-9"}';
  const idk = '11111111-2222-3333-4444-555555555555';

  it('verifies a valid delivery against a single SPKI key', async () => {
    const headers = sign({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId });
    expect(await verifyRfc9421(headers, body, spkiBase64)).toBe(true);
  });

  it('verifies against a single raw 32-byte key', async () => {
    const headers = sign({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId });
    expect(await verifyRfc9421(headers, body, rawBase64)).toBe(true);
  });

  it('resolves the key by keyid from a verification-keys array', async () => {
    const headers = sign({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId });
    expect(await verifyRfc9421(headers, body, verificationKeys)).toBe(true);
  });

  it('handles header casing and string[] values', async () => {
    const headers = sign({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId });
    const messy: Record<string, string | string[]> = {
      'Content-Digest': headers['content-digest'],
      'Signature-Input': [headers['signature-input']],
      Signature: headers.signature,
      'X-AGLedger-Idempotency-Key': headers[IDEMPOTENCY],
    };
    expect(await verifyRfc9421(messy, body, verificationKeys)).toBe(true);
  });

  it('rejects a tampered body (Content-Digest mismatch)', async () => {
    const headers = sign({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId });
    expect(await verifyRfc9421(headers, body + ' ', spkiBase64)).toBe(false);
  });

  it('rejects a tampered idempotency key', async () => {
    const headers = sign({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId });
    expect(await verifyRfc9421({ ...headers, [IDEMPOTENCY]: 'different-key' }, body, spkiBase64)).toBe(false);
  });

  it('rejects the wrong public key', async () => {
    const other = generateKeyPairSync('ed25519');
    const otherSpki = other.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    const headers = sign({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId });
    expect(await verifyRfc9421(headers, body, otherSpki)).toBe(false);
  });

  it('rejects when keyid is absent from the verification-keys array', async () => {
    const headers = sign({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId: 'unknown-kid' });
    expect(await verifyRfc9421(headers, body, verificationKeys)).toBe(false);
  });

  it('accepts an aged-but-fresh delivery (network latency must not reject)', async () => {
    // Pins the replay-window math: maxAge = tolerance would make the past
    // window zero seconds and reject every delivery older than the same tick.
    const created = Math.floor(Date.now() / 1000) - 250;
    const headers = sign({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId, created });
    expect(await verifyRfc9421(headers, body, spkiBase64)).toBe(true);
  });

  it('rejects a stale signature beyond the replay window', async () => {
    const created = Math.floor(Date.now() / 1000) - 600;
    const headers = sign({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId, created });
    expect(await verifyRfc9421(headers, body, spkiBase64)).toBe(false);
  });

  it('holds the replay window at its edges, whatever the signature library reads maxAge as', async () => {
    const now = Math.floor(Date.now() / 1000);
    for (const [age, ok] of [[290, true], [310, false], [-290, true], [-310, false]] as const) {
      const headers = sign({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId, created: now - age });
      expect(await verifyRfc9421(headers, body, spkiBase64), `age ${age}s`).toBe(ok);
    }
    const narrow = sign({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId, created: now - 90 });
    expect(await verifyRfc9421(narrow, body, spkiBase64, { toleranceSeconds: 60 })).toBe(false);
    expect(await verifyRfc9421(narrow, body, spkiBase64, { toleranceSeconds: 120 })).toBe(true);
  });

  it('rejects a far-future signature beyond clock skew', async () => {
    const created = Math.floor(Date.now() / 1000) + 600;
    const headers = sign({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId, created });
    expect(await verifyRfc9421(headers, body, spkiBase64)).toBe(false);
  });

  it('rejects when required headers are missing', async () => {
    const headers = sign({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId });
    const { signature: _omit, ...withoutSig } = headers;
    expect(await verifyRfc9421(withoutSig, body, spkiBase64)).toBe(false);
    const { 'content-digest': _omit2, ...withoutDigest } = headers;
    expect(await verifyRfc9421(withoutDigest, body, spkiBase64)).toBe(false);
  });

  it('holds created to the signing key window from a verification-keys array, 300s allowed at each edge', async () => {
    const now = Math.floor(Date.now() / 1000);
    const at = (seconds: number) => new Date(seconds * 1000).toISOString().replace('Z', '000Z');
    const listed = (activatedAt: unknown, retiredAt: unknown, status = 'retired') =>
      [{ ...verificationKeys[0], status, activatedAt, retiredAt }] as VerificationKey[];
    const signedAt = (created: number) => sign({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId, created });
    const long = at(now - 86_400);

    // A retired key still verifies what it signed while active, and up to 300s after.
    expect(await verifyRfc9421(signedAt(now - 100), body, listed(long, at(now - 50)))).toBe(true);
    expect(await verifyRfc9421(signedAt(now), body, listed(long, at(now - 300)))).toBe(true);
    expect(await verifyRfc9421(signedAt(now), body, listed(long, at(now - 301)))).toBe(false);
    expect(await verifyRfc9421(signedAt(now), body, listed(long, at(now - 23 * 60)))).toBe(false);
    // Activation edge.
    expect(await verifyRfc9421(signedAt(now), body, listed(at(now + 300), null, 'active'))).toBe(true);
    expect(await verifyRfc9421(signedAt(now), body, listed(at(now + 301), null, 'active'))).toBe(false);
    // A window that cannot be read places nothing.
    expect(await verifyRfc9421(signedAt(now), body, listed(undefined, null, 'active'))).toBe(false);
    expect(await verifyRfc9421(signedAt(now), body, listed('2026-01-01', null, 'active'))).toBe(false);
    expect(await verifyRfc9421(signedAt(now), body, listed(long, 'yesterday'))).toBe(false);
    // The same delivery under the pinned key string: no window to hold it to.
    expect(await verifyRfc9421(signedAt(now), body, spkiBase64)).toBe(true);
    await expect(constructEventRfc9421(signedAt(now), body, listed(long, at(now - 23 * 60)))).rejects.toThrow(
      'RFC 9421 webhook signature verification failed',
    );
  });

  it('constructEventRfc9421 parses a verified delivery and throws otherwise', async () => {
    const headers = sign({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId });
    const event = await constructEventRfc9421(headers, body, verificationKeys);
    expect(event.type).toBe('signal.emitted');
    expect(event.id).toBe('evt-9');
    await expect(constructEventRfc9421({ ...headers, [IDEMPOTENCY]: 'x' }, body, verificationKeys)).rejects.toThrow(
      'RFC 9421 webhook signature verification failed',
    );
  });
});

describe('RFC 9421 (ecdsa-p256-sha256) Webhook Verification', () => {
  // Replicates the API's outbound ES256 path (signing-agility api R2): the
  // signature base is unchanged, alg="ecdsa-p256-sha256", and the signature
  // bytes are raw r||s (ieee-p1363) per RFC 9421, not DER.
  const IDEMPOTENCY = 'x-agledger-idempotency-key';
  const COVERED = ['content-digest', IDEMPOTENCY];
  const contentDigest = (raw: string) => `sha-256=:${createHash('sha256').update(raw, 'utf8').digest('base64')}:`;
  const sigParams = (created: number, kid: string, alg: string) =>
    `(${COVERED.map((c) => `"${c}"`).join(' ')});created=${created};keyid="${kid}";alg="${alg}"`;

  function signEs256(opts: {
    rawBody: string;
    idempotencyKey: string;
    privateKey: KeyObject;
    keyId: string;
    alg?: string;
    dsaEncoding?: 'ieee-p1363' | 'der';
  }): Record<string, string> {
    const created = Math.floor(Date.now() / 1000);
    const cd = contentDigest(opts.rawBody);
    const params = sigParams(created, opts.keyId, opts.alg ?? 'ecdsa-p256-sha256');
    const base = [`"content-digest": ${cd}`, `"${IDEMPOTENCY}": ${opts.idempotencyKey}`, `"@signature-params": ${params}`].join('\n');
    const signature = edSign('sha256', Buffer.from(base, 'utf8'), {
      key: opts.privateKey,
      dsaEncoding: opts.dsaEncoding ?? 'ieee-p1363',
    });
    return {
      'content-digest': cd,
      'signature-input': `sig1=${params}`,
      signature: `sig1=:${signature.toString('base64')}:`,
      [IDEMPOTENCY]: opts.idempotencyKey,
    };
  }

  const kp = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const keyId = 'f6e5d4c3b2a10897';
  const spkiBase64 = kp.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const verificationKeys: VerificationKey[] = [
    { keyId, algorithm: 'ES256', coseAlgorithm: -7, publicKey: spkiBase64, status: 'active', activatedAt: '2026-08-01T00:00:00.000000Z', retiredAt: null, statements: [] },
  ];
  const body = '{"type":"signal.emitted","data":{"recordId":"rec-2","signal":"SETTLE"},"timestamp":"2026-08-05T00:00:00Z","id":"evt-10"}';
  const idk = '66666666-7777-8888-9999-aaaaaaaaaaaa';

  it('verifies a valid ES256 delivery against a single SPKI key', async () => {
    const headers = signEs256({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId });
    expect(await verifyRfc9421(headers, body, spkiBase64)).toBe(true);
  });

  it('resolves the key by keyid from a verification-keys array (no publicKeyRaw on EC keys)', async () => {
    const headers = signEs256({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId });
    expect(await verifyRfc9421(headers, body, verificationKeys)).toBe(true);
  });

  it('rejects an alg parameter that contradicts the key type', async () => {
    // The algs allowlist binds dispatch to the resolved key: a P-256 key with
    // alg="ed25519" must fail, never fall into a different code path.
    const headers = signEs256({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId, alg: 'ed25519' });
    expect(await verifyRfc9421(headers, body, spkiBase64)).toBe(false);
  });

  it('rejects a DER-encoded signature (the wire is raw r||s)', async () => {
    const headers = signEs256({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId, dsaEncoding: 'der' });
    expect(await verifyRfc9421(headers, body, spkiBase64)).toBe(false);
  });

  it('rejects a tampered body', async () => {
    const headers = signEs256({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId });
    expect(await verifyRfc9421(headers, body + ' ', spkiBase64)).toBe(false);
  });

  it('fails closed on a key type with no supported algorithm', async () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const rsaSpki = rsa.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    const headers = signEs256({ rawBody: body, idempotencyKey: idk, privateKey: kp.privateKey, keyId });
    expect(await verifyRfc9421(headers, body, rsaSpki)).toBe(false);
  });
});

describe('RFC 9421 Webhook Verification under the Server 4.0.0 vault keys (ecdsa-p384-sha384, ml-dsa-65, ml-dsa-87)', () => {
  // Replicates the Server's outbound signer for each algorithm: the same
  // signature base, `alg` set to the key's RFC 9421 name, ES384 as SHA-384
  // over the base with raw r||s (96 bytes), and ML-DSA signing the base itself
  // with the empty context (node:crypto's default).
  const IDEMPOTENCY = 'x-agledger-idempotency-key';
  const COVERED = ['content-digest', IDEMPOTENCY];
  const contentDigest = (raw: string) => `sha-256=:${createHash('sha256').update(raw, 'utf8').digest('base64')}:`;
  const body = '{"type":"signal.emitted","data":{"recordId":"rec-3","signal":"SETTLE"},"timestamp":"2026-12-03T00:00:00Z","id":"evt-11"}';
  const idk = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff';

  const cases = [
    { alg: 'ecdsa-p384-sha384', algorithm: 'ES384', coseAlgorithm: -35, kp: generateKeyPairSync('ec', { namedCurve: 'secp384r1' }), length: 96 },
    { alg: 'ml-dsa-65', algorithm: 'ML-DSA-65', coseAlgorithm: -49, kp: generateKeyPairSync('ml-dsa-65'), length: 3309 },
    { alg: 'ml-dsa-87', algorithm: 'ML-DSA-87', coseAlgorithm: -50, kp: generateKeyPairSync('ml-dsa-87'), length: 4627 },
  ] as const;

  function signWith(opts: { privateKey: KeyObject; alg: string; keyId: string; created?: number; dsaEncoding?: 'ieee-p1363' | 'der' }): Record<string, string> {
    const created = opts.created ?? Math.floor(Date.now() / 1000);
    const cd = contentDigest(body);
    const params = `(${COVERED.map((c) => `"${c}"`).join(' ')});created=${created};keyid="${opts.keyId}";alg="${opts.alg}"`;
    const base = Buffer.from([`"content-digest": ${cd}`, `"${IDEMPOTENCY}": ${idk}`, `"@signature-params": ${params}`].join('\n'), 'utf8');
    const signature = opts.privateKey.asymmetricKeyType === 'ec'
      ? edSign('sha384', base, { key: opts.privateKey, dsaEncoding: opts.dsaEncoding ?? 'ieee-p1363' })
      : edSign(null, base, opts.privateKey);
    return {
      'content-digest': cd,
      'signature-input': `sig1=${params}`,
      signature: `sig1=:${signature.toString('base64')}:`,
      [IDEMPOTENCY]: idk,
    };
  }

  for (const { alg, algorithm, coseAlgorithm, kp, length } of cases) {
    const keyId = `kid-${alg}`;
    const spkiBase64 = kp.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    const keys: VerificationKey[] = [
      { keyId, algorithm, coseAlgorithm, publicKey: spkiBase64, status: 'active', activatedAt: '2026-12-01T00:00:00.000000Z', retiredAt: null, statements: [] },
    ];

    describe(alg, () => {
      it('verifies a delivery against the SPKI key and against the key list', async () => {
        const headers = signWith({ privateKey: kp.privateKey, alg, keyId });
        expect(Buffer.from(headers.signature.slice('sig1=:'.length, -1), 'base64')).toHaveLength(length);
        expect(await verifyRfc9421(headers, body, spkiBase64)).toBe(true);
        expect(await verifyRfc9421(headers, body, keys)).toBe(true);
        const event = await constructEventRfc9421(headers, body, keys);
        expect(event.id).toBe('evt-11');
      });

      it('rejects a tampered body and a tampered signature', async () => {
        const headers = signWith({ privateKey: kp.privateKey, alg, keyId });
        expect(await verifyRfc9421(headers, body + ' ', spkiBase64)).toBe(false);
        const sig = Buffer.from(headers.signature.slice('sig1=:'.length, -1), 'base64');
        sig[sig.length - 1] ^= 0x01;
        expect(await verifyRfc9421({ ...headers, signature: `sig1=:${sig.toString('base64')}:` }, body, spkiBase64)).toBe(false);
      });

      it('rejects an alg that does not name the key algorithm', async () => {
        for (const other of ['ed25519', 'ecdsa-p256-sha256', 'ecdsa-p384-sha384', 'ml-dsa-65', 'ml-dsa-87'].filter((a) => a !== alg)) {
          const headers = signWith({ privateKey: kp.privateKey, alg: other, keyId });
          expect(await verifyRfc9421(headers, body, spkiBase64), other).toBe(false);
        }
      });

      it('rejects the right alg under a key of another algorithm', async () => {
        const headers = signWith({ privateKey: kp.privateKey, alg, keyId });
        const other = cases.find((c) => c.alg !== alg)!;
        const otherSpki = other.kp.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
        expect(await verifyRfc9421(headers, body, otherSpki)).toBe(false);
        const p256 = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
        expect(await verifyRfc9421(headers, body, p256)).toBe(false);
      });

      it('holds the replay window at both edges', async () => {
        const now = Math.floor(Date.now() / 1000);
        for (const [age, ok] of [[290, true], [310, false], [-290, true], [-310, false]] as const) {
          const headers = signWith({ privateKey: kp.privateKey, alg, keyId, created: now - age });
          expect(await verifyRfc9421(headers, body, spkiBase64), `age ${age}s`).toBe(ok);
        }
      });
    });
  }

  it('rejects a DER-encoded ES384 signature (the wire is raw r||s)', async () => {
    const { kp } = cases[0];
    const spkiBase64 = kp.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    const headers = signWith({ privateKey: kp.privateKey, alg: 'ecdsa-p384-sha384', keyId: 'k', dsaEncoding: 'der' });
    expect(await verifyRfc9421(headers, body, spkiBase64)).toBe(false);
  });

  it('fails closed on an ML-DSA-44 key, which the Server never signs deliveries with', async () => {
    const kp = generateKeyPairSync('ml-dsa-44');
    const spkiBase64 = kp.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    const headers = signWith({ privateKey: kp.privateKey, alg: 'ml-dsa-44', keyId: 'k' });
    expect(await verifyRfc9421(headers, body, spkiBase64)).toBe(false);
  });
});
