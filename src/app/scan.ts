/**
 * Camera QR scanning for the follower's invite. BarcodeDetector is the only
 * decoder we use: it ships with the browser, runs on the device and needs no
 * download. When it is missing the UI keeps the paste field as the fallback.
 */
interface DetectedBarcode {
  rawValue: string;
}

type BarcodeDetectorLike = {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
};

type DetectorConstructor = new (options: { formats: string[] }) => BarcodeDetectorLike;

function detectorConstructor(): DetectorConstructor | null {
  const scope = window as unknown as { BarcodeDetector?: DetectorConstructor };
  return scope.BarcodeDetector ?? null;
}

export function canScanQr(): boolean {
  return Boolean(detectorConstructor() && navigator.mediaDevices?.getUserMedia);
}

/**
 * Starts the rear camera and resolves once it is playing. Returns a stop
 * function in every case, so the caller can release the camera on close.
 */
export async function scanQr(
  video: HTMLVideoElement,
  onCode: (code: string) => void,
  onStatus: (message: string) => void,
): Promise<() => void> {
  const Detector = detectorConstructor();
  let stream: MediaStream | null = null;
  let frame = 0;
  let stopped = false;

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  };

  if (!Detector) {
    onStatus('This browser cannot scan QR codes. Paste the code instead.');
    return stop;
  }

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
  } catch {
    onStatus('Camera access was refused. Paste the code instead.');
    stop();
    return stop;
  }

  if (stopped) {
    stop();
    return stop;
  }

  const detector = new Detector({ formats: ['qr_code'] });
  onStatus('Looking for a QR code…');

  const tick = async (): Promise<void> => {
    if (stopped) return;
    try {
      const codes = await detector.detect(video);
      const value = codes[0]?.rawValue;
      if (value) {
        stop();
        onCode(value);
        return;
      }
    } catch {
      /* a frame without a detectable code is normal */
    }
    if (!stopped) frame = requestAnimationFrame(() => void tick());
  };

  frame = requestAnimationFrame(() => void tick());
  return stop;
}
