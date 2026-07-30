import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import { signSession, verifySession, safeEqual, SESSION_PAYLOAD } from './session.js';

const secret = 'test-secret-value';

// Node's WebCrypto implementation throws "Zero-length key is not supported"
// for HMAC with an empty key, so `signSession(payload, '')` cannot be used
// directly in this (Node) test environment to reproduce the forged token.
// Other runtimes (e.g. edge/browser WebCrypto) do allow empty HMAC keys --
// that's precisely the forgery the middleware's fail-closed check defends
// against. Reproduce that forged token here via Node's classic `crypto`
// module (which does support an empty key) using the same encoding as the
// module's private `hmac`/`toB64url` helpers.
function forgeWithEmptySecret(payload: string): string {
  const sig = crypto.createHmac('sha256', '').update(payload).digest();
  const b64url = sig.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${payload}.${b64url}`;
}

describe('session sign/verify (Web Crypto, edge-safe)', () => {
  it('a freshly signed token verifies', async () => {
    const token = await signSession(SESSION_PAYLOAD, secret);
    expect(await verifySession(token, secret)).toBe(true);
  });
  it('a tampered payload fails', async () => {
    const token = await signSession(SESSION_PAYLOAD, secret);
    const tampered = 'evil' + token.slice(4);
    expect(await verifySession(tampered, secret)).toBe(false);
  });
  it('a wrong secret fails', async () => {
    const token = await signSession(SESSION_PAYLOAD, secret);
    expect(await verifySession(token, 'other-secret')).toBe(false);
  });
  it('undefined / malformed tokens fail', async () => {
    expect(await verifySession(undefined, secret)).toBe(false);
    expect(await verifySession('nodot', secret)).toBe(false);
  });
  it('a token signed with an empty secret does not verify against a real secret', async () => {
    const forged = forgeWithEmptySecret(SESSION_PAYLOAD);
    expect(await verifySession(forged, secret)).toBe(false);
  });
});

describe('safeEqual', () => {
  it('true for equal strings, false for different', async () => {
    expect(await safeEqual('hunter2', 'hunter2', secret)).toBe(true);
    expect(await safeEqual('hunter2', 'hunter3', secret)).toBe(false);
    expect(await safeEqual('short', 'longer-string', secret)).toBe(false);
  });
});
