import './styles/base.css';
import './styles/landing.css';
import { registerServiceWorker } from './pwa';

const nav = document.getElementById('nav');

function syncNav(): void {
  nav?.classList.toggle('is-stuck', window.scrollY > 8);
}

syncNav();
window.addEventListener('scroll', syncNav, { passive: true });

const revealTargets = Array.from(document.querySelectorAll<HTMLElement>('.reveal'));

if ('IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const el = entry.target as HTMLElement;
        const siblings = Array.from(el.parentElement?.children ?? []);
        const index = siblings.indexOf(el);
        el.style.transitionDelay = `${Math.min(Math.max(index, 0), 4) * 70}ms`;
        el.classList.add('is-in');
        observer.unobserve(el);
      });
    },
    { threshold: 0.12, rootMargin: '0px 0px -8% 0px' },
  );
  revealTargets.forEach((el) => observer.observe(el));
} else {
  revealTargets.forEach((el) => el.classList.add('is-in'));
}

/**
 * Decorative QR pattern for the "how it works" card. Rendering it here keeps the
 * markup readable and gives the card the same silhouette as a real pairing code.
 */
function buildMiniQr(root: HTMLElement): void {
  const n = 11;
  root.style.gridTemplateColumns = `repeat(${n}, 5px)`;
  const finder = (r: number, c: number): boolean => {
    const inBox = (row: number, col: number) =>
      r >= row && r < row + 3 && c >= col && c < col + 3;
    return inBox(0, 0) || inBox(0, n - 3) || inBox(n - 3, 0);
  };

  let seed = 20260501;
  const next = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };

  const fragment = document.createDocumentFragment();
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      const cell = document.createElement('i');
      if (finder(r, c) || next() > 0.58) cell.classList.add('on');
      fragment.appendChild(cell);
    }
  }
  root.replaceChildren(fragment);
}

document.querySelectorAll<HTMLElement>('[data-mini-qr]').forEach(buildMiniQr);

const year = document.getElementById('year');
if (year) year.textContent = String(new Date().getFullYear());

registerServiceWorker();
