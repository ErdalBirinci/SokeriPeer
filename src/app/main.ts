import '../styles/base.css';
import '../styles/app.css';
import { registerServiceWorker } from '../pwa';

import { GlucoseChart, type ChartPoint } from './chart';
import {
  DemoSensor,
  formatDelta,
  formatGlucose,
  glucoseState,
  thresholdInUnit,
  timeOfDay,
  toMgdl,
  trendForRate,
  unitLabel,
} from './cgm';
import { isTrend, TREND_META, type Message, type Reading, type Trend } from './protocol';
import { loadPrefs, savePrefs, type Prefs } from './prefs';
import { renderQr } from './qr';
import { canScanQr, scanQr } from './scan';
import { asError, GuestSession, HostSession, prewarmHostKeys, type SessionEvents } from './session';
import type { Sas } from './crypto';

const el = <T extends HTMLElement = HTMLElement>(id: string): T =>
  document.getElementById(id) as unknown as T;

/* ------------------------------------------------------------------ state */
type Role = 'host' | 'guest';

let host: HostSession | null = null;
let guest: GuestSession | null = null;
let currentSource: 'demo' | 'manual' = 'demo';
let hostStreamTimer: number | null = null;
let ageTimer: number | null = null;
let previousMgdl: number | null = null;
let lastReading: Reading | null = null;
let lastReadingLocalAt = 0;

const demo = new DemoSensor();
const guestHistory: Reading[] = [];
const hostHistory: Reading[] = [];
let prefs: Prefs = loadPrefs();

/* -------------------------------------------------------------- elements */
const chooseView = el('view-choose');
const hostView = el('view-host');
const guestView = el('view-guest');

const connPill = el('conn-pill');
const connText = el('conn-text');

// Host
const hostName = el<HTMLInputElement>('host-name');
const hostInterval = el<HTMLSelectElement>('host-interval');
const hostPinToggle = el<HTMLInputElement>('host-pin-toggle');
const hostPin = el<HTMLInputElement>('host-pin');
const hostCreate = el<HTMLButtonElement>('host-create');
const hostConfigError = el('host-config-error');
const hostSourceNote = el('host-source-note');
const hostSourceButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('#host-config [data-source]'),
);
const hostInvite = el('host-invite');
const hostOfferCode = el<HTMLTextAreaElement>('host-offer-code');
const hostQr = el('host-qr');
const hostQrWrap = el('host-qr-wrap');
const hostQrToggle = el<HTMLButtonElement>('host-qr-toggle');
const hostCreateNote = el('host-create-note');
const hostCopyLink = el<HTMLButtonElement>('host-copy-link');
const hostCopyCode = el<HTMLButtonElement>('host-copy-code');
const hostCopyNote = el('host-copy-note');
const hostAnswerPanel = el('host-answer-panel');
const hostAnswer = el<HTMLTextAreaElement>('host-answer');
const hostConnect = el<HTMLButtonElement>('host-connect');
const hostConnectNote = el('host-connect-note');
const hostAnswerError = el('host-answer-error');
const hostVerify = el('host-verify');
const hostVerifyBadge = el('host-verify-badge');
const hostSas = el('host-sas');
const hostSasCode = el('host-sas-code');
const hostVerifyOk = el<HTMLButtonElement>('host-verify-ok');
const hostVerifyAbort = el<HTMLButtonElement>('host-verify-abort');
const hostVerifyActions = el('host-verify-actions');
const hostSessionTag = el('host-session-tag');
const hostSessionId = el('host-session-id');
const hostPeerName = el('host-peer-name');
const hostDelivery = el('host-delivery');
const hostRtt = el('host-rtt');
const hostEnd = el<HTMLButtonElement>('host-end');
const hostLive = el('host-live');
const hostLiveValue = el('host-live-value');
const hostLiveArrow = el('host-live-arrow');
const hostLiveMeta = el('host-live-meta');
const hostLiveManual = el('host-live-manual');
const hostLiveManualValue = el<HTMLInputElement>('host-live-manual-value');
const hostLiveManualTrend = el<HTMLSelectElement>('host-live-manual-trend');
const hostLiveSend = el<HTMLButtonElement>('host-live-send');
const hostBack = el<HTMLButtonElement>('host-back');

// Guest
const guestName = el('guest-host-name');
const guestBack = el<HTMLButtonElement>('guest-back');
const guestInvitePanel = el('guest-invite-panel');
const guestOffer = el<HTMLTextAreaElement>('guest-offer');
const guestAccept = el<HTMLButtonElement>('guest-accept');
const guestAcceptNote = el('guest-accept-note');
const guestOfferError = el('guest-offer-error');
const guestPinPanel = el('guest-pin-panel');
const guestPin = el<HTMLInputElement>('guest-pin');
const guestPinSubmit = el<HTMLButtonElement>('guest-pin-submit');
const guestPinError = el('guest-pin-error');
const guestAnswerPanel = el('guest-answer-panel');
const guestAnswerCode = el<HTMLTextAreaElement>('guest-answer-code');
const guestQr = el('guest-qr');
const guestCopyCode = el<HTMLButtonElement>('guest-copy-code');
const guestScan = el<HTMLButtonElement>('guest-scan');
const scanDialog = el<HTMLDialogElement>('scan-dialog');
const scanVideo = el<HTMLVideoElement>('scan-video');
const scanStatus = el('scan-status');
const scanError = el('scan-error');
const scanCancel = el<HTMLButtonElement>('scan-cancel');
let stopScan: (() => void) | null = null;
const guestCopyNote = el('guest-copy-note');
const guestAnswerError = el('guest-answer-error');
const guestSessionTag = el('guest-session-tag');
const guestPair = el('guest-pair');
const guestDash = el('guest-dash');
const guestPeerName = el('guest-peer-name');
const guestLinkBadge = el('guest-link-badge');
const guestDashVerified = el('guest-dash-verified');
const guestVerifySlot = el('guest-dash-verify-slot');
const guestVerify = el('guest-verify');
const guestVerifyParent = guestVerify.parentElement;
const guestVerifyBadge = el('guest-verify-badge');
const guestSas = el('guest-sas');
const guestSasCode = el('guest-sas-code');
const guestVerifyOk = el<HTMLButtonElement>('guest-verify-ok');
const guestVerifyAbort = el<HTMLButtonElement>('guest-verify-abort');
const guestVerifyActions = el('guest-verify-actions');
const guestSessionId = el('guest-session-id');
const guestMsgs = el('guest-msgs');
const guestEnd = el<HTMLButtonElement>('guest-end');
const glucoseCard = el('glucose-card');
const guestValue = el('guest-value');
const guestUnit = el('guest-unit');
const guestArrow = el('guest-arrow');
const guestDelta = el('guest-delta');
const guestAge = el('guest-age');
const guestAlert = el('guest-alert');
const guestChartCanvas = el<HTMLCanvasElement>('guest-chart');
const hostChartCanvas = el<HTMLCanvasElement>('host-chart');
const tirIn = el('tir-in');
const tirLow = el('tir-low');
const tirHigh = el('tir-high');
const tirInPct = el('tir-in-pct');
const tirLowPct = el('tir-low-pct');
const tirHighPct = el('tir-high-pct');
const guestRangeNote = el('guest-range-note');
const guestUnitButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('[data-unit]'),
);
const guestLow = el<HTMLInputElement>('guest-low');
const guestHigh = el<HTMLInputElement>('guest-high');
const guestState = el('guest-state');
const guestVerifiedState = el('guest-verified-state');
const guestReceived = el('guest-received');
const guestLast = el('guest-last');

const charts = {
  host: new GlucoseChart(hostChartCanvas, { low: 70, high: 180, unit: 'mgdl' }),
  guest: new GlucoseChart(guestChartCanvas, { low: prefs.low, high: prefs.high, unit: prefs.unit }),
};

/* --------------------------------------------------------------- helpers */
function setView(view: Role | 'choose'): void {
  chooseView.hidden = view !== 'choose';
  hostView.hidden = view !== 'host';
  guestView.hidden = view !== 'guest';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function setStatus(state: 'idle' | 'pending' | 'live' | 'error', text: string): void {
  connPill.dataset.state = state;
  connText.textContent = text;
}

function showError(node: HTMLElement, message: string): void {
  node.textContent = message;
  node.hidden = false;
}

function hideError(node: HTMLElement): void {
  node.hidden = true;
  node.textContent = '';
}

function shortId(id: string): string {
  return `${id.slice(0, 6)}…${id.slice(-4)}`;
}

function renderSas(container: HTMLElement, codeNode: HTMLElement, sas: Sas): void {
  const fragment = document.createDocumentFragment();
  for (const symbol of sas.emoji) {
    const span = document.createElement('span');
    span.className = 'sas__emoji';
    span.textContent = symbol;
    fragment.appendChild(span);
  }
  container.replaceChildren(fragment);
  codeNode.textContent = `${sas.code.slice(0, 3)} ${sas.code.slice(3)}`;
}

let toastTimer: number | null = null;

function toast(message: string): void {
  let node = document.getElementById('app-toast');
  if (!node) {
    node = document.createElement('div');
    node.id = 'app-toast';
    node.className = 'toast';
    node.setAttribute('role', 'status');
    document.body.appendChild(node);
  }
  node.textContent = message;
  node.classList.add('is-visible');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    node?.classList.remove('is-visible');
  }, 3800);
}

async function copyText(value: string, note: HTMLElement, confirmation: string): Promise<void> {
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    note.textContent = confirmation;
  } catch {
    const area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    document.body.appendChild(area);
    area.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    area.remove();
    note.textContent = copied ? confirmation : 'Copy blocked — select the code manually.';
  }
  window.setTimeout(() => {
    note.textContent = '';
  }, 2600);
}

/* ---------------------------------------------------------------- charts */
function toPoints(readings: Reading[]): ChartPoint[] {
  return readings.map((reading) => ({ at: reading.at, mgdl: reading.mgdl }));
}

/* ----------------------------------------------------------- status mirror */
function hostEvents(): SessionEvents {
  return {
    phase(phase, detail) {
      switch (phase) {
        case 'invite':
          setStatus('pending', 'Invite ready');
          break;
        case 'connecting':
          setStatus('pending', 'Connecting');
          break;
        case 'open':
          setStatus('pending', 'Handshaking');
          hostConnectNote.textContent = 'Channel open. Waiting for your follower…';
          break;
        case 'live': {
          setStatus('live', 'Live · encrypted');
          hostPeerName.textContent = host?.peerName ?? 'Follower';
          hostInvite.hidden = true;
          hostAnswerPanel.hidden = true;
          hostSessionTag.hidden = false;
          hostEnd.hidden = false;
          hostLive.hidden = false;
          hostConnectNote.textContent = '';
          updateHostManualVisibility();
          startHostStream();
          charts.host.render();
          break;
        }
        case 'closed':
          onHostClosed(detail);
          break;
        case 'error':
          setStatus('error', detail ?? 'Connection problem');
          break;
        default:
          break;
      }
    },
    sas(sas) {
      renderSas(hostSas, hostSasCode, sas);
      hostVerify.hidden = false;
    },
    message(message) {
      if (message.t === 'ack') {
        hostDelivery.textContent = `${message.seq} reading${message.seq === 1 ? '' : 's'}`;
      }
      if (message.t === 'auth' && message.ok) {
        hostPeerName.textContent = host?.peerName ?? 'Follower';
      }
    },
    error(message) {
      showError(hostAnswerError, message);
      setStatus('error', 'Connection problem');
    },
    latency(ms) {
      hostRtt.textContent = `${ms} ms`;
    },
  };
}

function guestEvents(): SessionEvents {
  return {
    phase(phase, detail) {
      switch (phase) {
        case 'connecting':
          setStatus('pending', 'Connecting');
          guestState.textContent = 'Connecting';
          break;
        case 'open':
          if (detail === 'PIN required') {
            setStatus('pending', 'PIN required');
            guestState.textContent = 'PIN required';
            guestPinPanel.hidden = false;
            guestPin.focus();
          } else {
            setStatus('pending', 'Handshaking');
            guestState.textContent = detail ?? 'Handshaking';
          }
          break;
        case 'live': {
          setStatus('live', 'Live · encrypted');
          guestState.textContent = 'Live';
          guestPair.hidden = true;
          guestDash.hidden = false;
          guestLinkBadge.textContent = 'Live · direct';
          guestLinkBadge.dataset.tone = 'ok';
          guestEnd.hidden = false;
          guestPinPanel.hidden = true;
          guestVerifySlot.appendChild(guestVerify);
          startAgeTimer();
          charts.guest.render();
          break;
        }
        case 'closed':
          onGuestClosed(detail);
          break;
        case 'error':
          setStatus('error', 'Connection problem');
          break;
        default:
          break;
      }
    },
    sas(sas) {
      renderSas(guestSas, guestSasCode, sas);
      guestVerify.hidden = false;
    },
    message(message) {
      handleGuestMessage(message);
    },
    error(message) {
      setStatus('error', 'Attention needed');
      toast(message);
    },
  };
}

/* ------------------------------------------------------------------- host */
function beginHost(): void {
  previousMgdl = null;
  // The key pair does not depend on the name or the PIN, so it can be made
  // while the host fills the form instead of after the button press.
  prewarmHostKeys();
  setView('host');
  setStatus('idle', 'Not paired');
  hostName.focus({ preventScroll: true });
}

async function createHostSession(): Promise<void> {
  if (host) return;
  hideError(hostConfigError);
  const pinRequired = hostPinToggle.checked;
  const pin = hostPin.value.trim();
  if (pinRequired && !/^\d{4}$/.test(pin)) {
    showError(hostConfigError, 'Enter four digits for the PIN, or switch the PIN requirement off.');
    return;
  }

  hostCreate.disabled = true;
  hostCreate.textContent = 'Generating keys…';
  hostCreateNote.textContent = 'Generating a one-time key pair…';
  const stageTimer = window.setTimeout(() => {
    if (host) return;
    hostCreate.textContent = 'Gathering network addresses…';
    hostCreateNote.textContent = 'This can take a few seconds on a strict network.';
  }, 650);

  try {
    const session = await HostSession.create({
      name: hostName.value.trim(),
      pinRequired,
      ...(pinRequired ? { pin } : {}),
      events: hostEvents(),
    });
    host = session;
    hostSessionId.textContent = shortId(session.sessionId);
    hostSessionTag.hidden = false;
    hostOfferCode.value = session.inviteCode;
    renderQr(hostQr, session.inviteUrl);
    hostInvite.hidden = false;
    hostAnswerPanel.hidden = false;
    hostEnd.hidden = false;
    hostPeerName.textContent = 'Waiting…';
    hostDelivery.textContent = '0 readings';
    setStatus('pending', 'Waiting for follower');
    hostAnswer.focus({ preventScroll: true });
  } catch (error) {
    showError(hostConfigError, asError(error));
  } finally {
    window.clearTimeout(stageTimer);
    hostCreate.disabled = Boolean(host);
    hostCreate.textContent = host ? 'Session is active' : 'Create one-time pairing code';
    hostCreateNote.textContent = '';
  }
}

async function connectHost(): Promise<void> {
  if (!host) return;
  hideError(hostAnswerError);
  hostConnect.disabled = true;
  hostConnect.textContent = 'Connecting…';
  try {
    await host.acceptAnswer(hostAnswer.value);
    hostConnectNote.textContent = 'Waiting for the channel to open…';
  } catch (error) {
    showError(hostAnswerError, asError(error));
  } finally {
    hostConnect.disabled = false;
    hostConnect.textContent = 'Connect';
  }
}

function startHostStream(): void {
  stopHostStream();
  if (currentSource === 'demo') {
    const interval = Number(hostInterval.value) || 5000;
    demo.setInterval(interval);
    const tick = (): void => {
      const sample = demo.next();
      void publishReading(sample.mgdl, sample.trend);
    };
    tick();
    hostStreamTimer = window.setInterval(tick, interval);
  }
}

function stopHostStream(): void {
  if (hostStreamTimer !== null) {
    window.clearInterval(hostStreamTimer);
    hostStreamTimer = null;
  }
}

async function publishReading(mgdl: number, trend: Trend): Promise<void> {
  if (!host) return;
  const delta = previousMgdl === null ? null : mgdl - previousMgdl;
  const reading = await host.sendReading({ mgdl, trend, delta });
  if (!reading) return;
  previousMgdl = reading.mgdl;

  hostHistory.push(reading);
  if (hostHistory.length > 240) hostHistory.shift();

  hostLiveValue.textContent = formatGlucose(reading.mgdl, 'mgdl');
  hostLiveArrow.textContent = TREND_META[reading.trend].glyph;
  const state = glucoseState(reading.mgdl, 70, 180);
  hostLiveValue.style.color =
    state === 'low' ? 'var(--danger)' : state === 'high' ? '#b06e0f' : 'var(--ink)';
  hostLiveMeta.textContent = `${TREND_META[reading.trend].label} · ${host.sentCount} reading${
    host.sentCount === 1 ? '' : 's'
  } sent`;
  charts.host.setPoints(toPoints(hostHistory));
}

function updateHostManualVisibility(): void {
  hostLiveManual.hidden = hostLive.hidden || currentSource !== 'manual';
}

function onHostClosed(detail?: string): void {
  if (!host && hostView.hidden) return;
  stopHostStream();
  host = null;
  previousMgdl = null;
  hostHistory.length = 0;
  charts.host.setPoints([]);

  hostLive.hidden = true;
  hostLiveValue.textContent = '—';
  hostLiveValue.style.color = 'var(--ink)';
  hostLiveArrow.textContent = '→';
  hostLiveMeta.textContent = 'Waiting for the first reading…';
  hostInvite.hidden = true;
  hostAnswerPanel.hidden = true;
  hostVerify.hidden = true;
  hostSessionTag.hidden = true;
  hostEnd.hidden = true;
  hostOfferCode.value = '';
  hostAnswer.value = '';
  hostSas.replaceChildren();
  hostSasCode.textContent = '······';
  hostSessionId.textContent = '—';
  hostPeerName.textContent = 'Waiting…';
  hostDelivery.textContent = '0 readings';
  hostRtt.textContent = '—';
  hostConnectNote.textContent = '';
  hostVerifyBadge.textContent = 'Unverified';
  hostVerifyBadge.dataset.tone = 'warn';
  hostVerify.classList.remove('is-verified');
  hostVerifyActions.hidden = false;
  hostCreate.disabled = false;
  hostCreate.textContent = 'Create one-time pairing code';
  setStatus('idle', 'Not paired');
  setView('choose');
  if (detail) toast(detail);
}

/* ------------------------------------------------------------------ guest */
function beginGuest(): void {
  setView('guest');
  setStatus('idle', 'Not paired');
  guestOffer.focus({ preventScroll: true });
}

async function acceptInvite(): Promise<void> {
  if (guest) return;
  hideError(guestOfferError);
  const code = guestOffer.value.trim();
  if (!code) {
    showError(guestOfferError, 'Paste the invite code first.');
    return;
  }

  guestAccept.disabled = true;
  guestAccept.textContent = 'Working…';
  guestAcceptNote.textContent = 'Deriving session key…';

  try {
    const session = await GuestSession.fromInvite(code, guestEvents());
    guest = session;
    guestName.textContent = session.hostName;
    guestPeerName.textContent = session.hostName;
    guestSessionId.textContent = shortId(session.sessionId);
    guestSessionTag.hidden = false;
    guestAnswerCode.value = session.answerCode;
    renderQr(guestQr, session.answerCode);
    guestAnswerPanel.hidden = false;
    guestInvitePanel.hidden = true;
    guestAcceptNote.textContent = '';
    if (session.pinRequired) guestPinPanel.hidden = false;
    setStatus('pending', 'Waiting for host');
    window.history.replaceState(null, '', window.location.pathname);
  } catch (error) {
    showError(guestOfferError, asError(error));
    guestAcceptNote.textContent = '';
  } finally {
    guestAccept.disabled = false;
    guestAccept.textContent = 'Continue';
  }
}

async function submitGuestPin(): Promise<void> {
  hideError(guestPinError);
  if (!guest) return;
  const pin = guestPin.value.trim();
  if (!/^\d{4}$/.test(pin)) {
    showError(guestPinError, 'Enter the four-digit PIN from the host.');
    return;
  }
  guestPinSubmit.disabled = true;
  try {
    await guest.submitPin(pin);
    guestAcceptNote.textContent = '';
  } catch (error) {
    showError(guestPinError, asError(error));
  } finally {
    guestPinSubmit.disabled = false;
  }
}

function handleGuestMessage(message: Message): void {
  switch (message.t) {
    case 'reading':
      handleReading(message);
      break;
    case 'auth':
      if (!message.ok) {
        showError(guestPinError, message.reason ?? 'The host rejected the PIN.');
        guestPinPanel.hidden = false;
        guestPin.select();
      }
      break;
    case 'hello':
      guestName.textContent = message.name;
      guestPeerName.textContent = message.name;
      break;
    case 'bye':
      toast(message.reason);
      onGuestClosed(message.reason);
      break;
    default:
      break;
  }
}

function handleReading(reading: Reading): void {
  lastReading = reading;
  lastReadingLocalAt = Date.now();
  guestHistory.push(reading);
  if (guestHistory.length > 240) guestHistory.shift();

  guestMsgs.textContent = `${guestHistory.length} reading${guestHistory.length === 1 ? '' : 's'}`;
  guestReceived.textContent = String(guestHistory.length);
  guestLast.textContent = timeOfDay(lastReadingLocalAt);

  renderGuestValue();
  updateTargets();
  charts.guest.setPoints(toPoints(guestHistory));
  updateAge();
}

function renderGuestValue(): void {
  if (!lastReading) return;
  guestValue.textContent = formatGlucose(lastReading.mgdl, prefs.unit);
  guestUnit.textContent = unitLabel(prefs.unit);
  guestArrow.textContent = TREND_META[lastReading.trend].glyph;
  guestDelta.textContent =
    lastReading.delta === null
      ? '—'
      : `${formatDelta(lastReading.delta, prefs.unit)} ${unitLabel(prefs.unit)} since last`;

  const state = glucoseState(lastReading.mgdl, prefs.low, prefs.high);
  glucoseCard.classList.toggle('is-low', state === 'low');
  glucoseCard.classList.toggle('is-high', state === 'high');

  if (state === 'in') {
    guestAlert.hidden = true;
    guestAlert.textContent = '';
  } else {
    guestAlert.hidden = false;
    guestAlert.dataset.tone = state;
    guestAlert.textContent = `${state === 'low' ? 'Low glucose' : 'High glucose'} · ${formatGlucose(
      lastReading.mgdl,
      prefs.unit,
    )} ${unitLabel(prefs.unit)}`;
  }
}

function updateTargets(): void {
  charts.guest.setRange(prefs.low, prefs.high);
  charts.guest.setUnit(prefs.unit);

  guestRangeNote.textContent = `${thresholdInUnit(prefs.low, prefs.unit)}–${thresholdInUnit(
    prefs.high,
    prefs.unit,
  )} ${unitLabel(prefs.unit)}`;

  const total = guestHistory.length;
  let inRange = 0;
  let lowCount = 0;
  let highCount = 0;
  for (const reading of guestHistory) {
    const state = glucoseState(reading.mgdl, prefs.low, prefs.high);
    if (state === 'low') lowCount += 1;
    else if (state === 'high') highCount += 1;
    else inRange += 1;
  }

  const pct = (count: number): number => (total === 0 ? 0 : Math.round((count / total) * 100));
  const inPct = pct(inRange);
  const lowPct = pct(lowCount);
  const highPct = Math.max(0, 100 - inPct - lowPct);

  tirIn.style.width = `${inPct}%`;
  tirLow.style.width = `${lowPct}%`;
  tirHigh.style.width = `${highPct}%`;
  tirInPct.textContent = `${inPct}%`;
  tirLowPct.textContent = `${lowPct}%`;
  tirHighPct.textContent = `${highPct}%`;
}

function startAgeTimer(): void {
  stopAgeTimer();
  ageTimer = window.setInterval(updateAge, 1000);
  updateAge();
}

function stopAgeTimer(): void {
  if (ageTimer !== null) {
    window.clearInterval(ageTimer);
    ageTimer = null;
  }
}

function updateAge(): void {
  if (!lastReadingLocalAt) {
    guestAge.textContent = 'Waiting for the first reading…';
    return;
  }
  const age = Math.max(0, Math.floor((Date.now() - lastReadingLocalAt) / 1000));
  const fresh = age < 20;
  const lost = age >= 60;

  glucoseCard.classList.toggle('is-stale', !fresh && !lost);
  glucoseCard.classList.toggle('is-lost', lost);

  guestAge.textContent = fresh
    ? 'Updated just now'
    : lost
      ? `No reading for ${Math.floor(age / 60)} min ${age % 60} s`
      : `Updated ${age} s ago`;

  guestLinkBadge.textContent = lost ? 'Signal lost' : 'Live · direct';
  guestLinkBadge.dataset.tone = lost ? 'bad' : fresh ? 'ok' : 'warn';
  guestState.textContent = lost ? 'Signal lost' : 'Live';
}

function onGuestClosed(detail?: string): void {
  if (!guest && guestDash.hidden) return;
  stopAgeTimer();
  guest = null;
  guestHistory.length = 0;
  lastReading = null;
  lastReadingLocalAt = 0;

  if (guestVerifyParent && guestVerify.parentElement !== guestVerifyParent) {
    guestVerifyParent.appendChild(guestVerify);
  }

  guestPair.hidden = false;
  guestDash.hidden = true;
  guestInvitePanel.hidden = false;
  guestPinPanel.hidden = true;
  guestAnswerPanel.hidden = true;
  guestVerify.hidden = true;
  guestEnd.hidden = true;
  guestSessionTag.hidden = true;
  guestOffer.value = '';
  guestAnswerCode.value = '';
  guestQr.replaceChildren();
  guestPin.value = '';
  guestOfferError.hidden = true;
  guestPinError.hidden = true;
  guestAnswerError.hidden = true;
  guestAcceptNote.textContent = '';
  guestCopyNote.textContent = '';

  guestValue.textContent = '—';
  guestUnit.textContent = unitLabel(prefs.unit);
  guestArrow.textContent = '→';
  guestDelta.textContent = '—';
  guestAge.textContent = 'Waiting for the first reading…';
  glucoseCard.classList.remove('is-low', 'is-high', 'is-stale', 'is-lost');
  guestAlert.hidden = true;
  guestSessionId.textContent = '—';
  guestName.textContent = 'Waiting…';
  guestPeerName.textContent = 'Your host';
  guestMsgs.textContent = '0 readings';
  guestReceived.textContent = '0';
  guestLast.textContent = '—';
  guestState.textContent = 'Waiting';
  guestVerifiedState.textContent = 'No';
  guestDashVerified.textContent = 'Unverified';
  guestDashVerified.dataset.tone = 'warn';
  guestLinkBadge.textContent = 'Connecting…';
  guestLinkBadge.dataset.tone = 'warn';
  guestSas.replaceChildren();
  guestSasCode.textContent = '······';
  guestVerifyBadge.textContent = 'Unverified';
  guestVerifyBadge.dataset.tone = 'warn';
  guestVerify.classList.remove('is-verified');
  guestVerifyActions.hidden = false;

  guestHistory.length = 0;
  charts.guest.setPoints([]);
  updateTargets();

  setStatus('idle', 'Not paired');
  setView('choose');
  if (detail) toast(detail);
}

/* ---------------------------------------------------------- verification */
function markHostVerified(): void {
  hostVerifyBadge.textContent = 'Verified';
  hostVerifyBadge.dataset.tone = 'ok';
  hostVerify.classList.add('is-verified');
  hostVerifyActions.hidden = true;
  toast('Tunnel verified on this device.');
}

function markGuestVerified(): void {
  guestVerifyBadge.textContent = 'Verified';
  guestVerifyBadge.dataset.tone = 'ok';
  guestVerify.classList.add('is-verified');
  guestVerifyActions.hidden = true;
  guestDashVerified.textContent = 'Verified';
  guestDashVerified.dataset.tone = 'ok';
  guestVerifiedState.textContent = 'Yes';
  toast('Tunnel verified on this device.');
}

/* ------------------------------------------------------------------ prefs */
function applyPrefs(): void {
  for (const button of guestUnitButtons) {
    const active = button.dataset.unit === prefs.unit;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-checked', String(active));
  }

  guestLow.value = String(thresholdInUnit(prefs.low, prefs.unit));
  guestHigh.value = String(thresholdInUnit(prefs.high, prefs.unit));

  const lowLabel = document.querySelector<HTMLLabelElement>('label[for="guest-low"]');
  const highLabel = document.querySelector<HTMLLabelElement>('label[for="guest-high"]');
  if (lowLabel) lowLabel.textContent = `Low alert (${unitLabel(prefs.unit)})`;
  if (highLabel) highLabel.textContent = `High alert (${unitLabel(prefs.unit)})`;

  charts.guest.setRange(prefs.low, prefs.high);
  charts.guest.setUnit(prefs.unit);
  guestRangeNote.textContent = `${thresholdInUnit(prefs.low, prefs.unit)}–${thresholdInUnit(
    prefs.high,
    prefs.unit,
  )} ${unitLabel(prefs.unit)}`;
}

function commitPrefs(): void {
  savePrefs(prefs);
  applyPrefs();
  updateTargets();
  if (lastReading) renderGuestValue();
}

function openQrWindow(container: HTMLElement): void {
  const svg = container.innerHTML;
  if (!svg.includes('<svg')) return;
  const documentText = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SokeriPeer pairing code</title>
<style>
  html,body{margin:0;min-height:100%;background:#fbf7f0;color:#16120e;font-family:system-ui,sans-serif}
  main{min-height:100vh;display:grid;place-items:center;padding:24px;text-align:center}
  svg{width:min(78vmin,620px);height:auto;background:#fff;padding:16px;border-radius:20px;box-shadow:0 18px 50px rgba(22,18,14,.14)}
  p{margin:20px auto 0;max-width:42ch;font-size:14px;line-height:1.6;color:#7a7267}
</style></head><body><main><div>
${svg}
<p>Scan this with the follower's camera. The code is single-use and expires when the session ends.</p>
</div></main></body></html>`;

  const blob = new Blob([documentText], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener,noreferrer,width=760,height=860');
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/* ------------------------------------------------------------------ setup */
function bindEvents(): void {
  el('btn-share').addEventListener('click', beginHost);
  el('btn-follow').addEventListener('click', beginGuest);

  hostBack.addEventListener('click', () => {
    if (host) {
      void host.close('The host ended the session.');
    } else {
      setView('choose');
    }
  });

  guestBack.addEventListener('click', () => {
    if (guest) {
      void guest.close('The follower left the session.');
    } else {
      setView('choose');
    }
  });

  for (const button of hostSourceButtons) {
    button.addEventListener('click', () => {
      const source = button.dataset.source === 'manual' ? 'manual' : 'demo';
      currentSource = source;
      for (const other of hostSourceButtons) {
        const active = other === button;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-checked', String(active));
      }
      hostSourceNote.textContent =
        source === 'demo'
          ? 'A local simulator produces plausible readings. Nothing leaves this browser until you pair.'
          : 'You type each value and trend. Nothing is sent until the channel is live and you press Send.';
      updateHostManualVisibility();
      if (host) startHostStream();
    });
  }

  hostPinToggle.addEventListener('change', () => {
    hostPin.hidden = !hostPinToggle.checked;
    if (hostPinToggle.checked) hostPin.focus({ preventScroll: true });
  });

  hostCreate.addEventListener('click', () => {
    void createHostSession();
  });

  hostQrToggle.addEventListener('click', () => {
    const show = hostQrWrap.hidden;
    hostQrWrap.hidden = !show;
    hostQrToggle.setAttribute('aria-expanded', String(show));
    hostQrToggle.textContent = show ? 'Hide QR' : 'Show QR';
    if (show) hostQr.focus({ preventScroll: true });
  });

  hostQr.addEventListener('click', () => openQrWindow(hostQr));
  hostQr.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openQrWindow(hostQr);
    }
  });

  hostCopyLink.addEventListener('click', () => {
    if (!host) return;
    void copyText(host.inviteUrl, hostCopyNote, 'Invite link copied.');
  });

  hostCopyCode.addEventListener('click', () => {
    if (!host) return;
    void copyText(host.inviteCode, hostCopyNote, 'Pairing code copied.');
  });

  hostConnect.addEventListener('click', () => {
    void connectHost();
  });

  hostVerifyOk.addEventListener('click', markHostVerified);
  hostVerifyAbort.addEventListener('click', () => {
    void host?.close('Verification aborted by the host.');
  });

  hostEnd.addEventListener('click', () => {
    void host?.close('Session ended by the host.');
  });

  hostLiveSend.addEventListener('click', () => {
    const value = Number(hostLiveManualValue.value);
    if (!Number.isFinite(value) || value < 20 || value > 600) {
      toast('Enter a glucose value between 20 and 600 mg/dL.');
      return;
    }
    const trendValue = hostLiveManualTrend.value;
    const trend: Trend = isTrend(trendValue) ? trendValue : trendFromValue(value);
    void publishReading(value, trend);
  });

  guestAccept.addEventListener('click', () => {
    void acceptInvite();
  });

  guestScan.addEventListener('click', () => {
    void openScanner();
  });

  scanCancel.addEventListener('click', () => scanDialog.close());
  scanDialog.addEventListener('click', (event) => {
    if (event.target === scanDialog) scanDialog.close();
  });
  scanDialog.addEventListener('close', () => {
    stopScan?.();
    stopScan = null;
    scanStatus.textContent = '';
    scanVideo.srcObject = null;
  });

  guestCopyCode.addEventListener('click', () => {
    if (!guest) return;
    void copyText(guest.answerCode, guestCopyNote, 'Reply code copied.');
  });

  guestPinSubmit.addEventListener('click', () => {
    void submitGuestPin();
  });

  guestPin.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') void submitGuestPin();
  });

  guestVerifyOk.addEventListener('click', markGuestVerified);
  guestVerifyAbort.addEventListener('click', () => {
    void guest?.close('Verification aborted by the guest.');
  });

  guestEnd.addEventListener('click', () => {
    void guest?.close('The follower left the session.');
  });

  for (const button of guestUnitButtons) {
    button.addEventListener('click', () => {
      prefs = { ...prefs, unit: button.dataset.unit === 'mmol' ? 'mmol' : 'mgdl' };
      commitPrefs();
    });
  }

  guestLow.addEventListener('change', () => {
    const typed = Number(guestLow.value);
    if (!Number.isFinite(typed)) {
      applyPrefs();
      return;
    }
    const mgdl = toMgdl(typed, prefs.unit);
    prefs = { ...prefs, low: Math.min(Math.max(mgdl, 40), prefs.high - 20) };
    commitPrefs();
    if (lastReading) updateAge();
  });

  guestHigh.addEventListener('change', () => {
    const typed = Number(guestHigh.value);
    if (!Number.isFinite(typed)) {
      applyPrefs();
      return;
    }
    const mgdl = toMgdl(typed, prefs.unit);
    prefs = { ...prefs, high: Math.max(Math.min(mgdl, 400), prefs.low + 20) };
    commitPrefs();
    if (lastReading) updateAge();
  });

  window.addEventListener('pagehide', () => {
    void host?.close('The host closed the page.');
    void guest?.close('The follower closed the page.');
  });
}

function trendFromValue(mgdl: number): Trend {
  // Manual entries have no rate; derive a plausible arrow from the last value.
  if (previousMgdl === null) return 'flat';
  return trendForRate(((mgdl - previousMgdl) / 5) * 1);
}

function initFromHash(): void {
  const raw = window.location.hash.replace(/^#/, '');
  if (!raw) return;

  let hash: string;
  try {
    hash = decodeURIComponent(raw);
  } catch {
    return;
  }

  if (hash.startsWith('join=')) {
    setView('guest');
    guestOffer.value = hash.slice('join='.length);
    void acceptInvite();
  } else if (hash === 'share') {
    beginHost();
  } else if (hash === 'follow') {
    beginGuest();
  }
}

function extractInvite(raw: string): string | null {
  const value = raw.trim();
  const marker = '#join=';
  if (value.includes(marker)) {
    try {
      return decodeURIComponent(value.slice(value.indexOf(marker) + marker.length));
    } catch {
      return null;
    }
  }
  return value.startsWith('SP1') ? value : null;
}

async function openScanner(): Promise<void> {
  hideError(scanError);
  hideError(guestOfferError);
  if (!canScanQr()) {
    showError(guestOfferError, 'This browser cannot scan QR codes. Paste the invite code instead.');
    guestOffer.focus({ preventScroll: true });
    return;
  }

  scanStatus.textContent = 'Starting the camera…';
  scanDialog.showModal();
  const stop = await scanQr(
    scanVideo,
    (raw) => {
      const code = extractInvite(raw);
      if (!code) {
        scanDialog.close();
        showError(guestOfferError, 'That QR is not a SokeriPeer invite. Ask the host for their invite.');
        guestOffer.focus({ preventScroll: true });
        return;
      }
      guestOffer.value = code;
      scanDialog.close();
      guestAcceptNote.textContent = 'Invite scanned. Press Continue.';
      guestAccept.focus({ preventScroll: true });
    },
    (message) => {
      scanStatus.textContent = message;
    },
  );

  // The dialog may have been closed while the camera was starting. In that
  // case release the camera now instead of leaving it running behind the page.
  if (!scanDialog.open) {
    stop();
    return;
  }
  stopScan = stop;
}

applyPrefs();
bindEvents();
updateTargets();
initFromHash();

if (!('crypto' in window) || !window.isSecureContext) {
  setStatus('error', 'Requires HTTPS');
  toast('SokeriPeer needs a secure context (HTTPS or localhost) for Web Crypto and WebRTC.');
}

registerServiceWorker();
