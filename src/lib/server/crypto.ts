const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64Url(bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i++) {
		binary += String.fromCharCode(bytes[i]);
	}
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
	const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
	const binary = atob(padded);
	const bytes = new Uint8Array(new ArrayBuffer(binary.length));
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}

export function constantTimeEqual(a: string, b: string): boolean {
	const ab = encoder.encode(a);
	const bb = encoder.encode(b);
	const maxLen = Math.max(ab.length, bb.length);
	let diff = ab.length ^ bb.length;
	for (let i = 0; i < maxLen; i++) {
		diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
	}
	return diff === 0;
}

export function randomToken(byteLength = 24): string {
	const bytes = new Uint8Array(byteLength);
	crypto.getRandomValues(bytes);
	return bytesToBase64Url(bytes);
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
	const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`run.nat:aes:${secret}`));
	return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function deriveHmacKey(secret: string): Promise<CryptoKey> {
	return crypto.subtle.importKey(
		'raw',
		encoder.encode(`run.nat:hmac:${secret}`),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign', 'verify']
	);
}

export async function encryptSecret(plaintext: string, appSecret: string): Promise<string> {
	const key = await deriveAesKey(appSecret);
	const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
	const ciphertext = await crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv },
		key,
		encoder.encode(plaintext)
	);
	return `v1.${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(ciphertext))}`;
}

export async function decryptSecret(encoded: string, appSecret: string): Promise<string> {
	const parts = encoded.split('.');
	if (parts.length !== 3 || parts[0] !== 'v1') {
		throw new Error('Invalid encrypted secret format');
	}
	const key = await deriveAesKey(appSecret);
	const iv = base64UrlToBytes(parts[1]);
	const ciphertext = base64UrlToBytes(parts[2]);
	const plainBuffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
	return decoder.decode(plainBuffer);
}

export interface SessionPayload {
	sub: string;
	exp: number;
	iat: number;
}

export async function signSessionToken(payload: SessionPayload, appSecret: string): Promise<string> {
	const body = bytesToBase64Url(encoder.encode(JSON.stringify(payload)));
	const key = await deriveHmacKey(appSecret);
	const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(body));
	return `${body}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

export async function verifySessionToken(
	token: string | undefined,
	appSecret: string,
	nowMs = Date.now()
): Promise<SessionPayload | null> {
	if (!token) return null;
	const parts = token.split('.');
	if (parts.length !== 2) return null;
	const [body, sigB64] = parts;
	if (!body || !sigB64) return null;

	const key = await deriveHmacKey(appSecret);
	const expectedSig = await crypto.subtle.sign('HMAC', key, encoder.encode(body));
	const expectedB64 = bytesToBase64Url(new Uint8Array(expectedSig));
	if (!constantTimeEqual(sigB64, expectedB64)) return null;

	try {
		const decoded = JSON.parse(decoder.decode(base64UrlToBytes(body))) as SessionPayload;
		if (typeof decoded.sub !== 'string' || typeof decoded.exp !== 'number') return null;
		if (decoded.exp <= Math.floor(nowMs / 1000)) return null;
		return decoded;
	} catch {
		return null;
	}
}
