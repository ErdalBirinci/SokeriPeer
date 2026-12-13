/**
 * WebRTC session management.
 *
 * Signaling is manual by design: the host produces one invite code, the guest
 * turns it into one reply code, and the host pastes it back. No rendezvous
 * server exists. Both peers derive the same session key before the data channel
 * opens, so the first byte on the wire is already encrypted twice (DTLS + GCM).
 */

import {
  b64urlDecode,
  b64urlEncode,
  createKeyBundle,
  deriveSas,
  deriveSessionKey,
  randomId,
  SecureChannel,
  type KeyBundle,
  type Sas,
} from './crypto';
import { parseMessage, type Message, type Reading, type Trend } from './protocol';
import { buildJoinUrl, decodeSignal, encodeSignal } from './signaling';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
];

const GATHER_TIMEOUT_MS = 4000;
const CONNECT_TIMEOUT_MS = 25_000;
const MAX_FRAME_LENGTH = 24_000;

export type Phase = 'idle' | 'invite' | 'connecting' | 'open' | 'live' | 'closed' | 'error';

export interface SessionEvents {
  phase(phase: Phase, detail?: string): void;
  sas(sas: Sas): void;
  message(message: Message): void;
  error(message: string): void;
  latency?(ms: number): void;
}

export interface HostOptions {
  name: string;
  pinRequired: boolean;
  pin?: string;
  events: SessionEvents;
}

/**
 * Removes everything a browser can regenerate or that is not needed for a
 * data-only channel, which keeps the pairing code (and its QR image) small.
 */
function compactSdp(sdp: string): string {
  const keepPatterns = [
    /^v=/,
    /^o=/,
    /^s=/,
    /^t=/,
    /^a=group:BUNDLE/,
    /^a=mid:/,
    /^a=ice-ufrag:/,
    /^a=ice-pwd:/,
    /^a=ice-options:/,
    /^a=fingerprint:/,
    /^a=setup:/,
    /^a=sctp-port:/,
    /^a=max-message-size:/,
    /^a=candidate:/,
    /^m=application/,
    /^c=IN IP4/,
  ];

  const lines = sdp
    .split(/\r\n|\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const kept: string[] = [];
  const candidates: string[] = [];

  for (const line of lines) {
    if (line.startsWith('a=candidate:')) {
      if (/ tcp /i.test(line) || /tcptype/i.test(line)) continue;
      if (candidates.length >= 6) continue;
      candidates.push(line);
      kept.push(line);
      continue;
    }
    if (line.startsWith('a=extmap')) continue;
    if (line.startsWith('a=end-of-candidates')) continue;
    if (!keepPatterns.some((pattern) => pattern.test(line))) continue;
    kept.push(line);
  }

  return `${kept.join('\r\n')}\r\n`;
}

function waitForIce(pc: RTCPeerConnection, timeoutMs = GATHER_TIMEOUT_MS): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', onChange);
      resolve();
    };
    const onChange = (): void => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

function createPeerConnection(): RTCPeerConnection {
  // A small candidate pool starts gathering before the first offer, which
  // shortens the wait between pressing Create and seeing the invite.
  return new RTCPeerConnection({ iceServers: ICE_SERVERS, iceCandidatePoolSize: 2 });
}

function asError(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}


/**
 * A WebRTC connection reports "disconnected" for a moment when a phone changes
 * network, without the channel being gone. Treating that as a failure would end a
 * working pair; ignoring it leaves the follower looking at a stale number. So the
 * interruption is reported, given a grace period of two ping intervals, and only
 * then does the session end.
 */
const RECOVER_GRACE_MS = 25_000;

interface ConnectionHooks {
  interrupted(): void;
  restored(): void;
  failed(): void;
}

function watchConnection(pc: RTCPeerConnection, hooks: ConnectionHooks): () => void {
  let timer: number | null = null;

  const stop = (): void => {
    if (timer === null) return;
    window.clearTimeout(timer);
    timer = null;
  };

  const onChange = (): void => {
    switch (pc.connectionState) {
      case 'disconnected':
        if (timer !== null) return;
        hooks.interrupted();
        timer = window.setTimeout(() => {
          timer = null;
          hooks.failed();
        }, RECOVER_GRACE_MS);
        break;
      case 'connected':
        if (timer !== null) {
          stop();
          hooks.restored();
        }
        break;
      case 'failed':
        stop();
        hooks.failed();
        break;
      default:
        break;
    }
  };

  pc.addEventListener('connectionstatechange', onChange);
  return () => {
    stop();
    pc.removeEventListener('connectionstatechange', onChange);
  };
}

// The key pair is independent of the name and PIN, so it can be generated as
// soon as the host role is chosen. A consumed bundle is replaced on the next
// attempt; a failed attempt never reuses private key material.
let prewarmedBundle: Promise<KeyBundle> | null = null;

export function prewarmHostKeys(): void {
  prewarmedBundle ??= createKeyBundle();
}

function takeHostKeys(): Promise<KeyBundle> {
  const bundle = prewarmedBundle ?? createKeyBundle();
  prewarmedBundle = null;
  return bundle;
}

export class HostSession {
  private inviteCodeValue = '';
  private inviteUrlValue = '';
  private channel: SecureChannel | null = null;
  private dc: RTCDataChannel | null = null;
  private pinAttempts = 0;
  private authenticated = false;
  private disposed = false;
  private seq = 0;
  private pingTimer: number | null = null;
  private pingSentAt = 0;
  private connectTimer: number | null = null;
  private peerNameValue = 'Follower';
  private stopWatching: (() => void) | null = null;

  sas: Sas | null = null;
  sentCount = 0;
  ackedCount = 0;

  private constructor(
    private readonly options: HostOptions,
    readonly sessionId: string,
    private readonly bundle: KeyBundle,
    private readonly pc: RTCPeerConnection,
  ) {}

  static async create(options: HostOptions): Promise<HostSession> {
    const bundle = await takeHostKeys();
    const sessionId = randomId(16);
    const pc = createPeerConnection();
    const session = new HostSession(options, sessionId, bundle, pc);
    await session.start();
    return session;
  }

  get inviteCode(): string {
    return this.inviteCodeValue;
  }

  get inviteUrl(): string {
    return this.inviteUrlValue;
  }

  get peerName(): string {
    return this.peerNameValue;
  }

  private async start(): Promise<void> {
    const dc = this.pc.createDataChannel('sokeripeer', { ordered: true });
    this.attachChannel(dc);

    this.stopWatching = watchConnection(this.pc, {
      interrupted: () =>
        this.options.events.phase(
          'connecting',
          'The connection dropped. Reconnecting — a phone switching between Wi-Fi and mobile data does this.',
        ),
      restored: () => this.options.events.phase(this.authenticated ? 'live' : 'open', 'Reconnected.'),
      failed: () =>
        this.fail('The direct connection failed. A strict NAT or firewall may be blocking it.'),
    });

    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await waitForIce(this.pc);

    const local = this.pc.localDescription;
    if (!local) throw new Error('The browser did not produce a local connection description.');

    this.inviteCodeValue = await encodeSignal({
      v: 1,
      role: 'host',
      sid: this.sessionId,
      sdp: compactSdp(local.sdp),
      pub: b64urlEncode(this.bundle.publicKeyRaw),
      name: this.options.name || 'Host',
      pin: this.options.pinRequired,
    });
    this.inviteUrlValue = buildJoinUrl(this.inviteCodeValue);
    this.options.events.phase('invite');
  }

  async acceptAnswer(input: string): Promise<void> {
    if (this.disposed) throw new Error('This session has already ended.');
    if (this.channel) throw new Error('This session is already connected.');
    if (!input.trim()) throw new Error('Paste the reply code your follower sent you.');

    const payload = await decodeSignal(input);
    if (payload.role !== 'guest') {
      throw new Error('That is an invite, not a reply. Paste the code your follower sent back.');
    }
    if (payload.sid !== this.sessionId) {
      throw new Error('That reply belongs to a different invite. Create a new code and pair again.');
    }

    const peerPublic = b64urlDecode(payload.pub);
    if (peerPublic.length !== 65) throw new Error('The reply contains an invalid public key.');

    this.peerNameValue = payload.name || 'Follower';
    const key = await deriveSessionKey(this.bundle.privateKey, peerPublic, this.sessionId);
    this.channel = new SecureChannel(key, this.sessionId, 'host');
    this.sas = await deriveSas(this.bundle.publicKeyRaw, peerPublic);
    this.options.events.sas(this.sas);

    await this.pc.setRemoteDescription({ type: 'answer', sdp: payload.sdp });
    this.options.events.phase('connecting');

    this.connectTimer = window.setTimeout(() => {
      if (this.dc?.readyState !== 'open') {
        this.fail('The connection timed out. Check that both devices are online and create a new code.');
      }
    }, CONNECT_TIMEOUT_MS);
  }

  async sendReading(input: { mgdl: number; trend: Trend; delta: number | null }): Promise<Reading | null> {
    if (this.disposed || !this.authenticated || !this.channel) return null;
    this.seq += 1;
    const reading: Reading = {
      seq: this.seq,
      at: Date.now(),
      mgdl: Math.max(10, Math.min(800, Math.round(input.mgdl))),
      trend: input.trend,
      delta: input.delta === null ? null : Math.round(input.delta),
    };
    await this.send({ t: 'reading', ...reading });
    this.sentCount += 1;
    return reading;
  }

  async close(reason = 'Session ended by the host.'): Promise<void> {
    if (this.disposed) return;
    try {
      await this.send({ t: 'bye', reason });
    } catch {
      // The channel may already be gone; teardown still runs.
    }
    this.teardown(reason);
  }

  private attachChannel(dc: RTCDataChannel): void {
    this.dc = dc;

    dc.onopen = () => {
      if (this.connectTimer !== null) {
        window.clearTimeout(this.connectTimer);
        this.connectTimer = null;
      }
      this.options.events.phase('open');
      void this.sendHello();
      this.startPing();
    };

    dc.onmessage = (event: MessageEvent<string>) => {
      void this.handleFrame(event.data);
    };

    dc.onclose = () => {
      if (!this.disposed) this.fail('The connection closed before the host ended the session.');
    };

    dc.onerror = () => {
      if (!this.disposed) this.options.events.error('The data channel reported an error.');
    };
  }

  private async sendHello(): Promise<void> {
    await this.send({
      t: 'hello',
      v: 1,
      role: 'host',
      name: this.options.name || 'Host',
      pinRequired: this.options.pinRequired,
    });
  }

  private async handleFrame(raw: unknown): Promise<void> {
    if (this.disposed || !this.channel) return;
    if (typeof raw !== 'string' || raw.length > MAX_FRAME_LENGTH) return;

    let payload: unknown;
    try {
      payload = await this.channel.open(raw, 'guest');
    } catch (error) {
      console.warn('SokeriPeer: rejected an unauthenticated frame.', error);
      this.fail('A message failed authentication. The session was closed.');
      return;
    }

    const message = parseMessage(payload);
    if (!message) return;

    switch (message.t) {
      case 'hello':
        await this.handleHello(message);
        break;
      case 'ack':
        this.ackedCount = Math.max(this.ackedCount, message.seq);
        this.options.events.message(message);
        break;
      case 'pong': {
        if (this.pingSentAt > 0) {
          const rtt = Date.now() - this.pingSentAt;
          this.pingSentAt = 0;
          this.options.events.latency?.(rtt);
        }
        break;
      }
      case 'ping':
        await this.send({ t: 'pong', at: message.at });
        break;
      case 'bye':
        this.teardown(message.reason);
        break;
      default:
        break;
    }
  }

  private async handleHello(message: Extract<Message, { t: 'hello' }>): Promise<void> {
    if (this.authenticated) return;
    this.peerNameValue = message.name;

    if (this.options.pinRequired) {
      if (message.pin !== this.options.pin) {
        this.pinAttempts += 1;
        const remaining = 3 - this.pinAttempts;
        await this.send({
          t: 'auth',
          ok: false,
          reason:
            remaining > 0
              ? `Incorrect PIN. ${remaining} attempt${remaining === 1 ? '' : 's'} left.`
              : 'Too many incorrect PIN attempts.',
        });
        if (remaining <= 0) {
          await this.close('Too many incorrect PIN attempts.');
        } else {
          this.options.events.message({ t: 'auth', ok: false, reason: 'Incorrect PIN.' });
        }
        return;
      }
    }

    this.authenticated = true;
    await this.send({ t: 'auth', ok: true });
    this.options.events.message({ t: 'auth', ok: true });
    this.options.events.phase('live');
  }

  private async send(message: Message): Promise<void> {
    if (!this.channel || !this.dc || this.dc.readyState !== 'open') return;
    const frame = await this.channel.seal(message);
    this.dc.send(frame);
  }

  private startPing(): void {
    if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
    this.pingTimer = window.setInterval(() => {
      if (!this.authenticated || this.dc?.readyState !== 'open') return;
      this.pingSentAt = Date.now();
      void this.send({ t: 'ping', at: this.pingSentAt });
    }, 10_000);
  }

  private fail(reason: string): void {
    if (this.disposed) return;
    this.options.events.error(reason);
    void this.close(reason);
  }

  private teardown(reason: string): void {
    if (this.disposed) return;
    this.disposed = true;

    this.stopWatching?.();
    this.stopWatching = null;

    if (this.connectTimer !== null) {
      window.clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }

    try {
      this.dc?.close();
    } catch {
      // Already closed.
    }
    try {
      this.pc.close();
    } catch {
      // Already closed.
    }

    this.channel?.dispose();
    this.channel = null;
    this.dc = null;
    this.options.events.phase('closed', reason);
  }
}

export class GuestSession {
  private answerCodeValue = '';
  private channel: SecureChannel | null = null;
  private dc: RTCDataChannel | null = null;
  private handshakeStarted = false;
  private authenticated = false;
  private disposed = false;
  private hostNameValue = 'Host';
  private pinValue: string | null = null;
  private connectTimer: number | null = null;
  private stopWatching: (() => void) | null = null;

  sas: Sas | null = null;
  receivedCount = 0;

  private constructor(
    readonly sessionId: string,
    readonly pinRequired: boolean,
    private readonly pc: RTCPeerConnection,
    private readonly events: SessionEvents,
    hostName: string,
  ) {
    this.hostNameValue = hostName || 'Host';
  }

  static async fromInvite(input: string, events: SessionEvents): Promise<GuestSession> {
    const payload = await decodeSignal(input);
    if (payload.role !== 'host') {
      throw new Error('That looks like a reply code, not an invite. Ask the host for the invite.');
    }

    const hostPublic = b64urlDecode(payload.pub);
    if (hostPublic.length !== 65) throw new Error('The invite contains an invalid public key.');

    const bundle = await createKeyBundle();
    const key = await deriveSessionKey(bundle.privateKey, hostPublic, payload.sid);
    const sas = await deriveSas(hostPublic, bundle.publicKeyRaw);

    const pc = createPeerConnection();
    const session = new GuestSession(payload.sid, payload.pin, pc, events, payload.name);
    session.sas = sas;
    session.channel = new SecureChannel(key, payload.sid, 'guest');

    pc.addEventListener('datachannel', (event) => {
      session.attachChannel(event.channel);
    });
    session.stopWatching = watchConnection(pc, {
      interrupted: () =>
        events.phase(
          'connecting',
          'The connection dropped. Reconnecting — a phone switching between Wi-Fi and mobile data does this.',
        ),
      restored: () => events.phase(session.authenticated ? 'live' : 'open', 'Reconnected.'),
      failed: () =>
        session.fail('The direct connection failed. A strict NAT or firewall may be blocking it.'),
    });

    await pc.setRemoteDescription({ type: 'offer', sdp: payload.sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    await waitForIce(pc);

    const local = pc.localDescription;
    if (!local) throw new Error('The browser did not produce a local connection description.');

    session.answerCodeValue = await encodeSignal({
      v: 1,
      role: 'guest',
      sid: payload.sid,
      sdp: compactSdp(local.sdp),
      pub: b64urlEncode(bundle.publicKeyRaw),
      name: 'Follower',
      pin: false,
    });

    events.sas(sas);
    events.phase('connecting');
    return session;
  }

  get answerCode(): string {
    return this.answerCodeValue;
  }

  get hostName(): string {
    return this.hostNameValue;
  }

  /** Sends the PIN-protected hello once the guest has typed a PIN. */
  async submitPin(pin: string): Promise<void> {
    if (!/^\d{4}$/.test(pin)) {
      throw new Error('The PIN is four digits.');
    }
    this.pinValue = pin;
    this.handshakeStarted = false;
    await this.handshake();
  }

  async close(reason = 'The follower left the session.'): Promise<void> {
    if (this.disposed) return;
    try {
      await this.send({ t: 'bye', reason });
    } catch {
      // The channel may already be gone.
    }
    this.teardown(reason);
  }

  private attachChannel(dc: RTCDataChannel): void {
    this.dc = dc;

    dc.onopen = () => {
      if (this.connectTimer !== null) {
        window.clearTimeout(this.connectTimer);
        this.connectTimer = null;
      }
      this.events.phase('open');
      void this.handshake();
    };

    dc.onmessage = (event: MessageEvent<string>) => {
      void this.handleFrame(event.data);
    };

    dc.onclose = () => {
      if (!this.disposed) this.fail('The connection to the host was closed.');
    };

    dc.onerror = () => {
      if (!this.disposed) this.events.error('The data channel reported an error.');
    };

    this.connectTimer = window.setTimeout(() => {
      if (this.dc?.readyState !== 'open') {
        this.fail('The connection timed out. Ask the host for a fresh invite.');
      }
    }, CONNECT_TIMEOUT_MS);
  }

  private async handshake(): Promise<void> {
    if (this.disposed || this.handshakeStarted || this.authenticated) return;
    if (this.pinRequired && !this.pinValue) {
      this.events.phase('open', 'PIN required');
      return;
    }

    this.handshakeStarted = true;
    const hello: Message = {
      t: 'hello',
      v: 1,
      role: 'guest',
      name: 'Follower',
      pinRequired: false,
      ...(this.pinValue ? { pin: this.pinValue } : {}),
    };
    await this.send(hello);
    this.events.phase('open', 'Waiting for the host to accept…');
  }

  private async handleFrame(raw: unknown): Promise<void> {
    if (this.disposed || !this.channel) return;
    if (typeof raw !== 'string' || raw.length > MAX_FRAME_LENGTH) return;

    let payload: unknown;
    try {
      payload = await this.channel.open(raw, 'host');
    } catch (error) {
      console.warn('SokeriPeer: rejected an unauthenticated frame.', error);
      this.fail('A message failed authentication. The session was closed.');
      return;
    }

    const message = parseMessage(payload);
    if (!message) return;

    switch (message.t) {
      case 'reading':
        this.receivedCount = Math.max(this.receivedCount, message.seq);
        this.events.message(message);
        await this.send({ t: 'ack', seq: message.seq });
        break;
      case 'auth':
        if (message.ok) {
          this.authenticated = true;
          this.events.message(message);
          this.events.phase('live');
        } else {
          this.handshakeStarted = false;
          this.events.message(message);
        }
        break;
      case 'hello':
        this.hostNameValue = message.name;
        this.events.message(message);
        break;
      case 'ping':
        await this.send({ t: 'pong', at: message.at });
        break;
      case 'bye':
        this.teardown(message.reason);
        break;
      default:
        break;
    }
  }

  private async send(message: Message): Promise<void> {
    if (!this.channel || !this.dc || this.dc.readyState !== 'open') return;
    const frame = await this.channel.seal(message);
    this.dc.send(frame);
  }

  private fail(reason: string): void {
    if (this.disposed) return;
    this.events.error(reason);
    void this.close(reason);
  }

  private teardown(reason: string): void {
    if (this.disposed) return;
    this.disposed = true;

    this.stopWatching?.();
    this.stopWatching = null;

    if (this.connectTimer !== null) {
      window.clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }

    try {
      this.dc?.close();
    } catch {
      // Already closed.
    }
    try {
      this.pc.close();
    } catch {
      // Already closed.
    }

    this.channel?.dispose();
    this.channel = null;
    this.dc = null;
    this.authenticated = false;
    this.events.phase('closed', reason);
  }
}

export { asError };
