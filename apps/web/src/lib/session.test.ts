import { describe, it, expect } from 'vitest';
import { signSession, verifySession, SESSION_PAYLOAD } from './session.js';

const secret = 'test-secret-value';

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
});
