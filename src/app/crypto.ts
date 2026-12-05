/**
 * SokeriPeer — session cryptography.
 *
 * Layering:
 *   1. WebRTC already encrypts the transport with DTLS (mandatory).
 *   2. On top of that, both peers perform an ECDH P-256 exchange and derive a
 *      fresh AES-256-GCM key with HKDF-SHA-256 for the session.
 *   3. Every application frame is sealed with a unique nonce built from a
 *      monotonic counter, and replayed counters are rejected.
 *
 * The ECDH public keys travel in the pairing codes, so the key exchange is
 * authenticated out of band by the four verification symbols both screens show.
 */

export const PROTOCOL_VERSION = 1;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** 64 unambiguous emoji, used for the human-verifiable safety code. */
const SAS_EMOJI: readonly string[] = [
  '🦊', '🐝', '🌵', '🎈', '🐙', '🍋', '🐳', '🌰',
  '🦉', '🍇', '🐢', '🍒', '🦋', '🌻', '🐬', '🥑',
  '🐸', '🍑', '🦜', '🌿', '🐞', '🍉', '🌾', '🦔',
  '🍊', '🐠', '🎃', '🦩', '🍄', '🦕', '🍍', '🌈',
  '🐧', '🍎', '🐼', '🍓', '🦁', '🍌', '🐨', '🍁',
  '🐺', '🍐', '🦒', '🌸', '🐋', '🍈', '🦓', '🌴',
  '🐛', '🍅', '🦀', '🍆', '🐟', '🥝', '🦭', '🍯',
  '🐚', '🍿', '🦦', '🧊', '🦌', '🍫', '🌙', '⭐',
];

export interface Sas {
  emoji: string[];
  code: string;
}

export interface KeyBundle {
  privateKey: CryptoKey;
  publicKeyRaw: Uint8Array<ArrayBuffer>;
}

export function b64urlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i] as number);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function randomId(byteLength = 16): string {
  return b64urlEncode(randomBytes(byteLength));
}

/**
 * Generates an ephemeral ECDH P-256 key pair. The private key is re-imported as
 * non-extractable so it cannot be read back out of the crypto engine.
 */
export async function createKeyBundle(): Promise<KeyBundle> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const publicKeyRaw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const privateKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  );
  return { privateKey, publicKeyRaw };
}

export async function deriveSessionKey(
  privateKey: CryptoKey,
  peerPublicRaw: Uint8Array<ArrayBuffer>,
  sessionId: string,
): Promise<CryptoKey> {
  const peerKey = await crypto.subtle.importKey(
    'raw',
    peerPublicRaw,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const sharedSecret = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerKey },
    privateKey,
    256,
  );
  const hkdfKey = await crypto.subtle.importKey('raw', sharedSecret, 'HKDF', false, [
    'deriveKey',
  ]);
  const salt = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(`SokeriPeer/v1/salt:${sessionId}`),
  );
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt,
      info: encoder.encode('SokeriPeer/v1/session-key'),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Safety symbols derived from both public keys, in a fixed order (host first)
 * so both devices compute the same value regardless of their role.
 */
export async function deriveSas(
  hostPublicRaw: Uint8Array<ArrayBuffer>,
  guestPublicRaw: Uint8Array<ArrayBuffer>,
): Promise<Sas> {
  const label = encoder.encode('SokeriPeer/v1/sas');
  const input = new Uint8Array(label.length + hostPublicRaw.length + guestPublicRaw.length);
  input.set(label, 0);
  input.set(hostPublicRaw, label.length);
  input.set(guestPublicRaw, label.length + hostPublicRaw.length);

  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  const view = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);

  const emoji: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    const pair = view.getUint16(i * 2);
    emoji.push(SAS_EMOJI[pair % SAS_EMOJI.length] as string);
  }

  const numeric = view.getUint32(8) % 1_000_000;
  return { emoji, code: String(numeric).padStart(6, '0') };
}

/**
 * Authenticated, replay-resistant framing for the data channel.
 * Frame layout: [version:1][counter:8][ciphertext+tag:...] → base64url text.
 */
export class SecureChannel {
  private readonly direction: 1 | 2;
  private sendCounter = 0;
  private lastReceived = 0;
  private key: CryptoKey | null;

  constructor(
    key: CryptoKey,
    private readonly sessionId: string,
    private readonly role: 'host' | 'guest',
  ) {
    this.key = key;
    this.direction = role === 'host' ? 1 : 2;
  }

  private aad(senderRole: 'host' | 'guest'): Uint8Array<ArrayBuffer> {
    return encoder.encode(`SokeriPeer/v1|${this.sessionId}|${senderRole}`);
  }

  private nonce(counter: number, direction: 1 | 2): Uint8Array<ArrayBuffer> {
    const nonce = new Uint8Array(12);
    const view = new DataView(nonce.buffer);
    view.setBigUint64(0, BigInt(counter));
    nonce[11] = direction;
    return nonce;
  }

  private requireKey(): CryptoKey {
    if (!this.key) throw new Error('The session key has been destroyed.');
    return this.key;
  }

  async seal(message: unknown): Promise<string> {
    const counter = this.sendCounter + 1;
    const plaintext = encoder.encode(JSON.stringify(message));
    const ciphertext = new Uint8Array(
      await crypto.subtle.encrypt(
        {
          name: 'AES-GCM',
          iv: this.nonce(counter, this.direction),
          additionalData: this.aad(this.role),
        },
        this.requireKey(),
        plaintext,
      ),
    );
    const frame = new Uint8Array(9 + ciphertext.length);
    frame[0] = PROTOCOL_VERSION;
    new DataView(frame.buffer).setBigUint64(1, BigInt(counter));
    frame.set(ciphertext, 9);
    this.sendCounter = counter;
    return b64urlEncode(frame);
  }

  async open(frame: string, senderRole: 'host' | 'guest'): Promise<unknown> {
    const bytes = b64urlDecode(frame);
    if (bytes.length < 9 + 16) throw new Error('Frame too short.');
    if (bytes[0] !== PROTOCOL_VERSION) throw new Error('Unsupported frame version.');

    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const counter = Number(header.getBigUint64(1));
    if (!Number.isSafeInteger(counter) || counter <= this.lastReceived) {
      throw new Error('Replayed or reordered frame.');
    }

    const plaintext = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: this.nonce(counter, senderRole === 'host' ? 1 : 2),
        additionalData: this.aad(senderRole),
      },
      this.requireKey(),
      bytes.subarray(9),
    );

    if (plaintext.byteLength > 8192) throw new Error('Frame too large.');

    this.lastReceived = counter;
    return JSON.parse(decoder.decode(plaintext)) as unknown;
  }

  /** Drops the only reference this channel holds to the session key. */
  dispose(): void {
    this.key = null;
    this.lastReceived = 0;
    this.sendCounter = 0;
  }
}
