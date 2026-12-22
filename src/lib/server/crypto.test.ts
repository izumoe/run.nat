import { describe, expect, it } from 'vitest';
import {
	constantTimeEqual,
	decryptSecret,
	encryptSecret,
	signSessionToken,
	verifySessionToken
} from './crypto';

describe('crypto (Web Crypto portable)', () => {
	it('encrypts and decrypts secrets with AES-256-GCM', async () => {
		const secret = 'super-strong-app-secret-123456';
		const plaintext = 'ya29.a0ARrdaM-test-oauth-refresh-token';
		const enc1 = await encryptSecret(plaintext, secret);
		const enc2 = await encryptSecret(plaintext, secret);

		expect(enc1.startsWith('v1.')).toBe(true);
		expect(enc1).not.toBe(enc2); // fresh IV each call
		expect(await decryptSecret(enc1, secret)).toBe(plaintext);
		expect(await decryptSecret(enc2, secret)).toBe(plaintext);
	});

	it('rejects wrong secret or tampered ciphertext', async () => {
		const enc = await encryptSecret('sensitive-token', 'secret-a');
		await expect(decryptSecret(enc, 'secret-b')).rejects.toThrow();

		const parts = enc.split('.');
		const tampered = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -2)}AA`;
		await expect(decryptSecret(tampered, 'secret-a')).rejects.toThrow();
	});

	it('signs, verifies, and expires HMAC session tokens', async () => {
		const secret = 'session-secret-xyz';
		const now = Math.floor(Date.now() / 1000);
		const token = await signSessionToken({ sub: 'admin', iat: now, exp: now + 3600 }, secret);

		const ok = await verifySessionToken(token, secret, now * 1000);
		expect(ok?.sub).toBe('admin');

		const expired = await verifySessionToken(token, secret, (now + 4000) * 1000);
		expect(expired).toBeNull();

		const badSig = await verifySessionToken(`${token}x`, secret, now * 1000);
		expect(badSig).toBeNull();
	});

	it('compares strings in constant time', () => {
		expect(constantTimeEqual('abc123', 'abc123')).toBe(true);
		expect(constantTimeEqual('abc123', 'abc124')).toBe(false);
		expect(constantTimeEqual('abc', 'abcd')).toBe(false);
	});
});
