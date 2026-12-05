/**
 * Pairing-code codec.
 *
 * An invite/reply is a compact SDP fragment plus an ephemeral ECDH public key.
 * The JSON is deflated with the platform CompressionStream and base64url
 * encoded, which keeps the QR image small enough to scan from a phone.
 */

import { b64urlDecode, b64urlEncode } from './crypto';

export interface SignalPayload {
  v: 1;
  role: 'host' | 'guest';
  sid: string;
  sdp: string;
  pub: string;
  name: string;
  pin: boolean;
}

const PREFIX = 'SP1';

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(
    new CompressionStream('gzip'),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(
    new DecompressionStream('gzip'),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function encodeSignal(payload: SignalPayload): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  if (typeof CompressionStream === 'function') {
    try {
      return `${PREFIX}g.${b64urlEncode(await deflate(bytes))}`;
    } catch {
      // Fall through to the uncompressed variant.
    }
  }
  return `${PREFIX}r.${b64urlEncode(bytes)}`;
}

export function extractCode(input: string): string {
  let value = input.trim();
  if (!value) throw new Error('Paste the pairing code you received.');

  const marker = value.indexOf('#join=');
  if (marker >= 0) {
    value = decodeURIComponent(value.slice(marker + '#join='.length));
  } else if (/^https?:\/\//i.test(value)) {
    throw new Error('That link has no pairing code in it. Copy the whole invite link again.');
  }

  value = value.replace(/\s+/g, '');
  if (!value.startsWith(PREFIX)) {
    throw new Error('This does not look like a SokeriPeer pairing code.');
  }
  return value;
}

export async function decodeSignal(input: string): Promise<SignalPayload> {
  const code = extractCode(input);
  const variant = code.slice(PREFIX.length, PREFIX.length + 1);
  const body = code.slice(PREFIX.length + 2);
  if (!body || (variant !== 'g' && variant !== 'r')) {
    throw new Error('This pairing code is incomplete. Copy the whole line and try again.');
  }

  let bytes: Uint8Array;
  try {
    const raw = b64urlDecode(body);
    bytes = variant === 'g' ? await inflate(raw) : raw;
  } catch {
    throw new Error('The pairing code could not be read. Ask for it again.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error('The pairing code is damaged. Ask for it again.');
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('The pairing code is damaged. Ask for it again.');
  }

  const value = parsed as Record<string, unknown>;
  if (value.v !== 1) {
    throw new Error('This code was made by a different version of SokeriPeer.');
  }
  if (value.role !== 'host' && value.role !== 'guest') {
    throw new Error('The pairing code is missing its role.');
  }
  if (typeof value.sid !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(value.sid)) {
    throw new Error('The pairing code has an invalid session identifier.');
  }
  if (typeof value.sdp !== 'string' || !value.sdp.startsWith('v=0') || value.sdp.length > 8000) {
    throw new Error('The pairing code has no usable connection description.');
  }
  if (typeof value.pub !== 'string') {
    throw new Error('The pairing code has no public key.');
  }

  let publicKey: Uint8Array;
  try {
    publicKey = b64urlDecode(value.pub);
  } catch {
    throw new Error('The pairing code public key is malformed.');
  }
  if (publicKey.length !== 65) {
    throw new Error('The pairing code public key is malformed.');
  }

  return {
    v: 1,
    role: value.role,
    sid: value.sid,
    sdp: value.sdp,
    pub: value.pub,
    name: typeof value.name === 'string' ? value.name.slice(0, 24) : '',
    pin: value.pin === true,
  };
}

/** Builds the link that opens the app with the invite pre-filled. */
export function buildJoinUrl(code: string): string {
  const url = new URL(window.location.href);
  url.hash = `join=${code}`;
  url.search = '';
  return url.toString();
}
