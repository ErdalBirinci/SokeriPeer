import qrcode from 'qrcode-generator';

/**
 * Renders a pairing code as an inline SVG. Returns false when the payload is
 * too large to encode, so the UI can fall back to the text code.
 */
export function renderQr(container: HTMLElement, value: string): boolean {
  try {
    const qr = qrcode(0, 'M');
    qr.addData(value, 'Byte');
    qr.make();

    const count = qr.getModuleCount();
    const quiet = 2;
    const size = count + quiet * 2;
    let path = '';
    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        if (qr.isDark(row, col)) path += `M${col + quiet} ${row + quiet}h1v1h-1z`;
      }
    }

    container.innerHTML =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" ` +
      `shape-rendering="crispEdges" role="img" aria-label="Pairing QR code">` +
      `<rect width="${size}" height="${size}" fill="#ffffff"/>` +
      `<path d="${path}" fill="#16120e"/></svg>`;
    return true;
  } catch {
    container.innerHTML =
      '<p class="qr__empty">This code is too long for a QR image.<br>Copy the text instead.</p>';
    return false;
  }
}
