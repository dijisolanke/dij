/**
 * Overlay viewer for all-video galleries.
 *
 * The clicked card grows out of its place in the cluster into a large player
 * (and shrinks back into place on close). Arrow buttons, the keyboard arrows
 * and horizontal swipes step through the gallery.
 */
import type { BtsVideo } from '../../lib/bts-model';
import { clearStream, setStream } from './stream';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ViewerOptions {
  reducedMotion: boolean;
  /** Current on-screen rect of item i's card, if visible. */
  sourceRect: (index: number) => Rect | null;
  /** Hide or show item i's card (hidden while it is "lifted" into the viewer). */
  setSourceHidden: (index: number, hidden: boolean) => void;
}

const OPEN_MS = 560;
const SWAP_MS = 220;
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

export class Viewer {
  private dialog: HTMLDialogElement;
  private figure: HTMLElement;
  private video: HTMLVideoElement;
  private count: HTMLElement;
  private opts: ViewerOptions;
  private items: BtsVideo[] = [];
  private index = 0;
  private busy = false;
  /** Settles once the current video's stream is attached. */
  private attached: Promise<void> = Promise.resolve();

  constructor(dialog: HTMLDialogElement, opts: ViewerOptions) {
    this.dialog = dialog;
    this.opts = opts;
    this.figure = dialog.querySelector('.viewer-figure')!;
    this.video = dialog.querySelector('video')!;
    this.count = dialog.querySelector('.viewer-count')!;

    dialog.querySelector('.viewer-close')!.addEventListener('click', () => this.close());
    dialog.querySelector('.viewer-prev')!.addEventListener('click', () => this.step(-1));
    dialog.querySelector('.viewer-next')!.addEventListener('click', () => this.step(1));

    // Esc: animate back into place instead of vanishing. Browsers don't
    // always let a page cancel Esc, so a native close is cleaned up too.
    dialog.addEventListener('cancel', (e) => {
      if (!e.cancelable) return;
      e.preventDefault();
      this.close();
    });
    dialog.addEventListener('close', () => this.cleanup());

    // Clicking the empty backdrop closes.
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog || (e.target as Element).classList.contains('viewer-stage')) this.close();
    });

    // Left/right always change video, even with the player focused (where
    // they would otherwise seek), so they're caught before the video sees them.
    dialog.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        e.stopPropagation();
        this.step(e.key === 'ArrowRight' ? 1 : -1);
      },
      { capture: true }
    );

    // Horizontal swipe to change video.
    let start: { x: number; y: number; t: number } | null = null;
    dialog.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') start = { x: e.clientX, y: e.clientY, t: performance.now() };
    });
    dialog.addEventListener('pointerup', (e) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && performance.now() - start.t < 600) {
        this.step(dx < 0 ? 1 : -1);
      }
      start = null;
    });

    window.addEventListener('resize', () => {
      if (this.dialog.open) this.layout();
    });
  }

  get isOpen() {
    return this.dialog.open;
  }

  setItems(items: BtsVideo[]) {
    this.items = items;
  }

  async open(index: number) {
    if (this.busy || !this.items[index]) return;
    this.busy = true;
    this.index = index;
    this.load();
    this.dialog.showModal();
    this.dialog.classList.add('is-open');
    this.layout();
    const from = this.opts.sourceRect(index);
    this.opts.setSourceHidden(index, true);
    this.play();
    if (from && !this.opts.reducedMotion) {
      await this.figure.animate([{ transform: this.transformFrom(from) }, { transform: 'none' }], {
        duration: OPEN_MS,
        easing: EASE,
      }).finished;
    }
    this.busy = false;
  }

  async close() {
    if (this.busy || !this.dialog.open) return;
    this.busy = true;
    this.video.pause();
    this.dialog.classList.remove('is-open');
    const to = this.opts.sourceRect(this.index);
    if (to && !this.opts.reducedMotion) {
      await this.figure.animate([{ transform: 'none' }, { transform: this.transformFrom(to) }], {
        duration: OPEN_MS * 0.85,
        easing: EASE,
        fill: 'forwards',
      }).finished;
    }
    this.dialog.close();
  }

  /** Runs on every close, animated or native. */
  private cleanup() {
    this.dialog.classList.remove('is-open');
    this.opts.setSourceHidden(this.index, false);
    this.figure.getAnimations().forEach((a) => a.cancel());
    this.video.pause();
    clearStream(this.video);
    this.busy = false;
  }

  private async step(dir: number) {
    if (this.busy || this.items.length < 2) return;
    this.busy = true;
    const motion = !this.opts.reducedMotion;
    const shift = 40 * dir;
    this.video.pause();
    if (motion) {
      await this.figure.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${-shift}px)` }], {
        duration: SWAP_MS,
        easing: 'ease-in',
        fill: 'forwards',
      }).finished;
    }
    this.opts.setSourceHidden(this.index, false);
    this.index = (this.index + dir + this.items.length) % this.items.length;
    this.opts.setSourceHidden(this.index, true);
    this.load();
    this.layout();
    this.play();
    this.figure.getAnimations().forEach((a) => a.cancel());
    if (motion) {
      await this.figure.animate([{ opacity: 0, transform: `translateX(${shift}px)` }, { opacity: 1, transform: 'none' }], {
        duration: SWAP_MS * 1.6,
        easing: EASE,
      }).finished;
    }
    this.busy = false;
  }

  private load() {
    const item = this.items[this.index];
    this.video.poster = item.picture.md;
    this.attached = setStream(this.video, item.src).catch(() => {});
    this.video.setAttribute('aria-label', item.alt);
    this.count.textContent = `${String(this.index + 1).padStart(2, '0')} / ${String(this.items.length).padStart(2, '0')}`;
  }

  private play() {
    // Opened by a click or key press, so playing with sound is allowed.
    const index = this.index;
    this.attached.then(() => {
      // Skip if the viewer closed or moved on while the player was loading.
      if (this.dialog.open && this.index === index) this.video.play().catch(() => {});
    });
  }

  /** Size the player to fit the screen at the video's aspect ratio. */
  private layout() {
    const item = this.items[this.index];
    const small = window.innerWidth < 700;
    const maxW = window.innerWidth - (small ? 24 : 200);
    const maxH = window.innerHeight - (small ? 170 : 140);
    const ratio = item.width / item.height;
    let w = maxW;
    let h = w / ratio;
    if (h > maxH) {
      h = maxH;
      w = h * ratio;
    }
    this.figure.style.width = `${Math.round(w)}px`;
    this.figure.style.height = `${Math.round(h)}px`;
  }

  /** Transform that puts the (laid out) figure exactly over rect. */
  private transformFrom(rect: Rect) {
    const box = this.figure.getBoundingClientRect();
    const sx = rect.w / box.width;
    const sy = rect.h / box.height;
    const dx = rect.x + rect.w / 2 - (box.left + box.width / 2);
    const dy = rect.y + rect.h / 2 - (box.top + box.height / 2);
    return `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
  }
}
