import type { Unit } from './cgm';

export interface ChartPoint {
  at: number;
  mgdl: number;
}

interface ChartOptions {
  low: number;
  high: number;
  unit: Unit;
}

/**
 * Small, dependency-free canvas chart: target band, threshold lines, filled
 * trend line and a marker on the newest value.
 */
export class GlucoseChart {
  private points: ChartPoint[] = [];
  private options: ChartOptions;
  private observer: ResizeObserver | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    options: ChartOptions,
  ) {
    this.options = options;
    if (typeof ResizeObserver === 'function') {
      this.observer = new ResizeObserver(() => this.render());
      this.observer.observe(canvas);
    }
  }

  setRange(low: number, high: number): void {
    this.options = { ...this.options, low, high };
    this.render();
  }

  setUnit(unit: Unit): void {
    this.options = { ...this.options, unit };
    this.render();
  }

  setPoints(points: ChartPoint[]): void {
    this.points = points.slice(-240);
    this.render();
  }

  destroy(): void {
    this.observer?.disconnect();
    this.observer = null;
  }

  render(): void {
    const { canvas } = this;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width < 10 || height < 10) return;

    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const pad = { left: 36, right: 10, top: 12, bottom: 20 };
    const plotWidth = width - pad.left - pad.right;
    const plotHeight = height - pad.top - pad.bottom;

    const inkMuted = '#9a9084';
    const font = "10px 'Inter', system-ui, sans-serif";
    ctx.font = font;

    if (this.points.length === 0) {
      ctx.fillStyle = inkMuted;
      ctx.textAlign = 'center';
      ctx.fillText('Waiting for readings…', width / 2, height / 2);
      return;
    }

    const lastPoint = this.points[this.points.length - 1] as ChartPoint;
    const firstPoint = this.points[0] as ChartPoint;
    // Start with the window the readings actually cover; grow from there.
    const span = Math.max(lastPoint.at - firstPoint.at, 60 * 1000);
    const tMax = lastPoint.at;
    const tMin = tMax - span;

    let dataMin = Infinity;
    let dataMax = -Infinity;
    for (const point of this.points) {
      if (point.mgdl < dataMin) dataMin = point.mgdl;
      if (point.mgdl > dataMax) dataMax = point.mgdl;
    }

    const yMin = Math.max(30, Math.min(this.options.low - 25, dataMin - 20));
    const yMax = Math.min(420, Math.max(this.options.high + 45, dataMax + 30));

    const x = (at: number): number =>
      pad.left + ((at - tMin) / Math.max(1, tMax - tMin)) * plotWidth;
    const y = (mgdl: number): number =>
      pad.top + (1 - (mgdl - yMin) / Math.max(1, yMax - yMin)) * plotHeight;

    // Target band
    ctx.fillStyle = 'rgba(37, 107, 83, 0.07)';
    ctx.fillRect(pad.left, y(this.options.high), plotWidth, y(this.options.low) - y(this.options.high));

    // Horizontal grid + labels
    const step = 50;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let value = Math.ceil(yMin / step) * step; value <= yMax; value += step) {
      const py = y(value);
      ctx.strokeStyle = 'rgba(22, 18, 14, 0.06)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, py);
      ctx.lineTo(pad.left + plotWidth, py);
      ctx.stroke();

      ctx.fillStyle = inkMuted;
      const label =
        this.options.unit === 'mmol' ? (value / 18.0182).toFixed(1) : String(Math.round(value));
      ctx.fillText(label, pad.left - 7, py);
    }

    // Threshold lines
    for (const threshold of [this.options.low, this.options.high]) {
      const py = y(threshold);
      ctx.strokeStyle = threshold === this.options.low ? 'rgba(210, 103, 79, 0.45)' : 'rgba(222, 160, 74, 0.5)';
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(pad.left, py);
      ctx.lineTo(pad.left + plotWidth, py);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Time labels
    ctx.fillStyle = inkMuted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(timeLabel(tMin), pad.left, height - 6);
    ctx.textAlign = 'right';
    ctx.fillText('now', pad.left + plotWidth, height - 6);

    // Trend line + fill
    const path = new Path2D();
    this.points.forEach((point, index) => {
      const px = x(point.at);
      const py = y(point.mgdl);
      if (index === 0) path.moveTo(px, py);
      else path.lineTo(px, py);
    });

    const fill = new Path2D(path);
    fill.lineTo(x(tMax), pad.top + plotHeight);
    fill.lineTo(x(tMin), pad.top + plotHeight);
    fill.closePath();

    const gradient = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotHeight);
    gradient.addColorStop(0, 'rgba(217, 80, 43, 0.20)');
    gradient.addColorStop(1, 'rgba(217, 80, 43, 0)');
    ctx.fillStyle = gradient;
    ctx.fill(fill);

    ctx.strokeStyle = '#d9502b';
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke(path);

    // Newest point
    const lastX = x(lastPoint.at);
    const lastY = y(lastPoint.mgdl);
    ctx.beginPath();
    ctx.arc(lastX, lastY, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = '#d9502b';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }
}

function timeLabel(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
