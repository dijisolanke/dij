/**
 * The floating 3D cluster on /bts.
 *
 * Every item is a flat card ("billboard") at a point in a 3D cloud. Each frame
 * the cloud is rotated, projected through a perspective camera and each card
 * is placed with a single CSS transform. Cards always face the viewer, as in
 * the reference: rotating the cluster moves them around and changes their
 * depth and size, but never skews them.
 *
 * Input:
 *  - drag (mouse or one finger): spins the cluster, with momentum on release
 *  - wheel / trackpad pinch / two-finger pinch: camera moves toward or away
 *    from the cursor or pinch point, so near cards grow faster than far ones
 *  - two-finger drag: pans
 *  - keyboard on the focused stage: arrows spin, + / - zoom, 0 resets
 *
 * No dependencies. Positions are in "R units" (R = cluster radius in px, set
 * from the viewport) so resizing only changes R.
 */
import type { BtsMedia } from '../../lib/bts-model';

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Tile {
  media: BtsMedia;
  index: number;
  el: HTMLElement;
  inner: HTMLElement;
  img: HTMLImageElement;
  base: Vec3;
  /** Long edge as a fraction of R. */
  size: number;
  w: number;
  h: number;
  phase: [number, number, number];
  speed: [number, number, number];
  appear: number;
  appearTarget: number;
  appearAt: number;
  hidden: boolean;
  /** Sharpest size loaded so far: -1 = blur preview only, 0 = sm, 1 = md, 2 = lg. */
  level: number;
  loading: boolean;
  /** Last projected screen rect (viewport px). */
  rect: { x: number; y: number; w: number; h: number; visible: boolean };
  z: number;
}

export interface ConstellationOptions {
  reducedMotion: boolean;
  /** Called when a clickable card is tapped, clicked or activated by keyboard. */
  onActivate: (tile: Tile) => void;
  /** Which cards are clickable (get button semantics). */
  isClickable: (media: BtsMedia) => boolean;
  /** Builds extra content for a card (e.g. a video element and play icon). */
  decorate?: (tile: Tile) => void;
}

// Camera distance in R units. Larger = flatter perspective.
const CAMERA = 3.2;
// Cards closer than this to the camera fade out, then disappear.
const NEAR = 0.22;
const NEAR_FADE = 0.35;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 5;
// Auto-rotation, radians per second (~13 minutes per revolution).
const AUTO_SPIN = 0.008;
const DRAG_SPIN = 0.0045; // radians per px dragged
const TAP_SLOP = 8; // px a pointer may move and still count as a tap
// Image downloads at once. Few enough that on a slow connection the cards
// that matter most (big, in front) finish first instead of all crawling in.
const MAX_LOADS = 4;
// On-screen size (device px) above which a card needs the next image size.
const NEED_MD = 560;
const NEED_LG = 1300;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Small seeded PRNG (mulberry32): the same gallery always gets the same layout. */
function rng(seedText: string) {
  let a = 0;
  for (let i = 0; i < seedText.length; i++) a = (Math.imul(31, a) + seedText.charCodeAt(i)) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Spread n points through a unit ball, each as far as practical from the
    others (best-candidate sampling), so cards overlap only a little. */
function scatter(n: number, rand: () => number): Vec3[] {
  const pts: Vec3[] = [];
  const inBall = (): Vec3 => {
    for (;;) {
      const p = { x: rand() * 2 - 1, y: rand() * 2 - 1, z: rand() * 2 - 1 };
      if (p.x * p.x + p.y * p.y + p.z * p.z <= 1) return p;
    }
  };
  for (let i = 0; i < n; i++) {
    let best = inBall();
    let bestD = -1;
    for (let c = 0; c < 24 && pts.length; c++) {
      const cand = inBall();
      let d = Infinity;
      for (const p of pts) {
        // Depth counts for less: cards at different depths can share x/y and
        // still read as separate, but side-by-side ones overlap.
        const dx = cand.x - p.x, dy = cand.y - p.y, dz = (cand.z - p.z) * 0.5;
        d = Math.min(d, dx * dx + dy * dy + dz * dz);
      }
      if (d > bestD) {
        bestD = d;
        best = cand;
      }
    }
    pts.push(best);
  }
  return pts;
}

export class Constellation {
  readonly stage: HTMLElement;
  tiles: Tile[] = [];

  private opts: ConstellationOptions;
  private R = 300;
  private radii: Vec3 = { x: 1, y: 0.62, z: 0.85 };
  private center = { x: 0, y: 0 };
  /** Horizontal spread on screen (see fitWidth). */
  private stretchX = 1;
  private dpr = 1;

  private yaw = 0;
  private pitch = 0;
  private spinVel = { yaw: 0, pitch: 0 };
  private zoom = 1;
  private zoomTarget = 1;
  private zoomAnchor = { x: 0, y: 0 };
  private pan = { x: 0, y: 0 };

  private pointers = new Map<number, { x: number; y: number }>();
  private drag: null | {
    id: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    lastT: number;
    moved: boolean;
    target: Tile | null;
  } = null;
  private pinch: null | {
    dist: number;
    mid: { x: number; y: number };
    zoom: number;
    pan: { x: number; y: number };
  } = null;
  private hadPinch = false;

  private time = 0;
  private last = 0;
  private raf = 0;
  private generation = 0;
  private reserveBottom = 0;
  private loadingEnabled = false;
  private inflight = 0;

  constructor(stage: HTMLElement, opts: ConstellationOptions) {
    this.stage = stage;
    this.opts = opts;
    this.measure();
    new ResizeObserver(() => this.measure()).observe(stage);
    this.bindInput();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) cancelAnimationFrame(this.raf);
      else this.start();
    });
    this.start();
  }

  /** Space kept clear at the bottom of the stage (for the gallery nav). */
  setBottomReserve(px: number) {
    this.reserveBottom = px;
    this.measure();
  }

  // ---------- Items ----------

  /**
   * Replace the cluster's cards. Existing cards shrink and fade out first.
   * With reveal: false the new cards are built but stay invisible until
   * reveal() (the intro uses this).
   */
  async setItems(items: BtsMedia[], seed: string, { reveal = true } = {}) {
    const gen = ++this.generation;
    if (this.tiles.length) {
      const now = this.time;
      this.tiles.forEach((t, i) => {
        t.appearTarget = 0;
        t.appearAt = now + i * 0.008;
      });
      await new Promise((r) => setTimeout(r, 420));
      if (gen !== this.generation) return;
      this.tiles.forEach((t) => t.el.remove());
    }

    const rand = rng(seed);
    const points = scatter(items.length, rand);
    // Item 0 is the intro's hero image: give it the most central, frontmost
    // spot so it lands in the middle of the cluster.
    let front = 0;
    points.forEach((p, i) => {
      const score = (q: Vec3) => q.x * q.x + q.y * q.y - q.z * 0.5;
      if (score(p) < score(points[front])) front = i;
    });
    [points[0], points[front]] = [points[front], points[0]];
    const portrait = this.stage.clientWidth < this.stage.clientHeight;

    this.tiles = items.map((media, index) => {
      const el = document.createElement('div');
      el.className = 'tile';
      el.dataset.kind = media.kind;
      const inner = document.createElement('div');
      inner.className = 'tile-inner';
      // Blurred preview straight away; the real image fades in over it once
      // the loader has fetched and decoded it.
      inner.style.backgroundImage = `url("${media.picture.lqip}")`;
      const img = document.createElement('img');
      img.alt = media.alt;
      img.decoding = 'async';
      img.draggable = false;
      inner.append(img);
      el.append(inner);

      if (this.opts.isClickable(media)) {
        el.tabIndex = 0;
        el.setAttribute('role', 'button');
        el.setAttribute('aria-label', `Play video ${index + 1} of ${items.length}`);
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            this.opts.onActivate(tile);
          }
        });
      }

      const tile: Tile = {
        media,
        index,
        el,
        inner,
        img,
        base: points[index],
        size: (portrait ? 0.24 : 0.17) + rand() * (portrait ? 0.16 : 0.15),
        w: 0,
        h: 0,
        phase: [rand() * 6.28, rand() * 6.28, rand() * 6.28],
        // Float periods of roughly 15–26 s per axis.
        speed: [0.24 + rand() * 0.18, 0.24 + rand() * 0.18, 0.21 + rand() * 0.15],
        appear: 0,
        appearTarget: 0,
        appearAt: 0,
        hidden: false,
        level: -1,
        loading: false,
        rect: { x: 0, y: 0, w: 0, h: 0, visible: false },
        z: 0,
      };
      this.opts.decorate?.(tile);
      this.sizeTile(tile);
      this.stage.append(el);
      return tile;
    });

    this.fitWidth();
    if (reveal) this.reveal();
    this.render(0);
  }

  /** Start fetching card images (held back during the intro, so the intro's
      own images get the connection to themselves). */
  startLoading() {
    this.loadingEnabled = true;
  }

  /** Fade the cards in, staggered (or all at once with stagger: false). */
  reveal(stagger = true) {
    const now = this.time;
    this.tiles.forEach((t, i) => {
      t.appearTarget = 1;
      t.appearAt = now + (stagger && !this.opts.reducedMotion ? 0.05 + i * 0.035 : 0);
    });
  }

  setTileHidden(tile: Tile, hidden: boolean) {
    tile.hidden = hidden;
  }

  /** The card nearest the middle of the screen and toward the front. */
  centralTile(): Tile | undefined {
    let best: Tile | undefined;
    let bestScore = Infinity;
    for (const t of this.tiles) {
      const p = this.project(t, this.time);
      if (!p) continue;
      const dx = (p.x - this.center.x) / this.R;
      const dy = (p.y - this.center.y) / this.R;
      const score = dx * dx + dy * dy - p.s * 0.6;
      if (score < bestScore) {
        bestScore = score;
        best = t;
      }
    }
    return best;
  }

  /** Smoothly return to the default zoom and position. */
  resetView() {
    this.zoomTarget = 1;
    this.zoomAnchor = { ...this.center };
  }

  // ---------- Layout ----------

  private measure() {
    const w = this.stage.clientWidth;
    const h = this.stage.clientHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const availH = Math.max(200, h - this.reserveBottom);
    // The cloud follows the screen's shape: wide on landscape, tall on portrait.
    const aspect = w / availH;
    const t = clamp((aspect - 0.6) / 0.9, 0, 1);
    this.radii = { x: 0.62 + 0.38 * t, y: 1 - 0.38 * t, z: 0.8 };
    // Cards in front are drawn bigger by the perspective; leave room for them
    // and for the cards' own size so nothing starts off-screen.
    const front = CAMERA / (CAMERA - this.radii.z);
    const pad = 0.16;
    // Few points sit right at the edge of the cloud, so the strict fit leaves
    // the cluster looking small; FILL lets it use more of the screen.
    const FILL = 1.2;
    this.R = FILL * Math.max(
      90,
      Math.min((w / 2 - 12) / ((this.radii.x + pad) * front), (availH / 2 - 12) / ((this.radii.y + pad) * front))
    );
    this.center = { x: w / 2, y: availH / 2 + 4 };
    this.tiles.forEach((t) => this.sizeTile(t));
    this.fitWidth();
  }

  /**
   * Spread the cluster sideways to use the screen's width. On wide screens the
   * height decides R, which would otherwise leave the cards bunched in the
   * middle. The spread is applied on screen rather than in 3D, so the
   * cluster's width stays steady as it turns instead of swelling and
   * shrinking with each revolution.
   */
  private fitWidth() {
    const w = this.stage.clientWidth;
    if (!this.tiles.length) return;
    // Furthest any card reaches sideways as the cluster turns.
    let reach = 1;
    for (const t of this.tiles) {
      const r = Math.hypot(t.base.x * this.radii.x, t.base.z * this.radii.z) * this.R;
      reach = Math.max(reach, r + t.w / 2);
    }
    // Keep clear of the brand mark at the left edge on wide screens.
    const margin = w >= 900 ? 80 : 12;
    this.stretchX = clamp((w / 2 - margin) / reach, 1, 1.6);
  }

  private sizeTile(t: Tile) {
    const long = Math.max(44, t.size * this.R);
    const ratio = t.media.width / t.media.height;
    t.w = ratio >= 1 ? long : long * ratio;
    t.h = ratio >= 1 ? long / ratio : long;
    t.el.style.width = `${t.w}px`;
    t.el.style.height = `${t.h}px`;
  }

  // ---------- Frame loop ----------

  private start() {
    cancelAnimationFrame(this.raf);
    this.last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.render(dt);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private project(t: Tile, time: number) {
    const still = this.opts.reducedMotion;
    const f = still ? 0 : 0.035;
    const px = (t.base.x + f * Math.sin(time * t.speed[0] + t.phase[0])) * this.radii.x;
    const py = (t.base.y + f * Math.cos(time * t.speed[1] + t.phase[1])) * this.radii.y;
    const pz = (t.base.z + f * Math.sin(time * t.speed[2] + t.phase[2])) * this.radii.z;

    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const x1 = px * cy + pz * sy;
    const z1 = -px * sy + pz * cy;
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const y2 = py * cp - z1 * sp;
    const z2 = py * sp + z1 * cp;

    const depth = CAMERA / this.zoom - z2;
    if (depth < NEAR) return null;
    const s = CAMERA / depth;
    return {
      x: this.center.x + this.pan.x + x1 * this.R * s * this.stretchX,
      y: this.center.y + this.pan.y + y2 * this.R * s,
      s,
      depth,
    };
  }

  private render(dt: number) {
    this.time += dt;
    const k = (rate: number) => 1 - Math.exp(-dt * rate);

    if (!this.drag) {
      this.yaw += (this.opts.reducedMotion ? 0 : AUTO_SPIN) * dt + this.spinVel.yaw * dt;
      this.pitch += this.spinVel.pitch * dt;
      this.spinVel.yaw *= 1 - k(2.5);
      this.spinVel.pitch *= 1 - k(2.5);
      // Settle gently back upright, like an orbit finding its plane again.
      this.pitch += (0 - this.pitch) * k(0.5);
    }

    if (!this.pinch) {
      const prev = this.zoom;
      this.zoom += (this.zoomTarget - this.zoom) * k(9);
      if (Math.abs(this.zoom - this.zoomTarget) < 1e-4) this.zoom = this.zoomTarget;
      this.anchorPan(prev, this.zoom, this.zoomAnchor);
      // Back at (or below) normal size the cluster drifts home to the centre.
      if (this.zoomTarget <= 1) {
        this.pan.x *= 1 - k(4);
        this.pan.y *= 1 - k(4);
      }
    }

    for (const t of this.tiles) {
      if (this.time >= t.appearAt) t.appear += (t.appearTarget - t.appear) * k(t.appearTarget ? 5 : 9);

      const p = this.project(t, this.time);
      if (!p) {
        if (t.el.style.visibility !== 'hidden') t.el.style.visibility = 'hidden';
        t.rect.visible = false;
        continue;
      }
      const grow = 0.6 + 0.4 * t.appear;
      const s = p.s * grow;
      // Hidden cards still track where they are, so the intro and the viewer
      // can animate to and from them.
      t.rect = { x: p.x - (t.w * s) / 2, y: p.y - (t.h * s) / 2, w: t.w * s, h: t.h * s, visible: true };
      if (t.appear < 0.002 || t.hidden) {
        if (t.el.style.visibility !== 'hidden') t.el.style.visibility = 'hidden';
        continue;
      }
      if (t.el.style.visibility) t.el.style.visibility = '';

      const fade = clamp((p.depth - NEAR) / NEAR_FADE, 0, 1);
      t.el.style.transform = `translate3d(${p.x - t.w / 2}px, ${p.y - t.h / 2}px, 0) scale(${s})`;
      t.el.style.opacity = String(t.appear * fade);
      const z = Math.round(10000 - p.depth * 1000);
      if (z !== t.z) {
        t.z = z;
        t.el.style.zIndex = String(z);
      }

    }

    if (this.loadingEnabled) this.pumpLoads();
  }

  /** Size each card should show right now, from its size on screen. */
  private neededLevel(t: Tile) {
    const px = Math.max(t.rect.w, t.rect.h) * this.dpr;
    return px > NEED_LG ? 2 : px > NEED_MD ? 1 : 0;
  }

  /**
   * Start the next downloads: always the card that most needs a sharper image,
   * judged by how big it is on screen, so the front of the cluster sharpens
   * first and off-screen or tiny cards wait.
   */
  private pumpLoads() {
    while (this.inflight < MAX_LOADS) {
      let pick: Tile | undefined;
      let pickLevel = 0;
      let best = -1;
      for (const t of this.tiles) {
        if (t.loading || t.appearTarget === 0) continue;
        const need = this.neededLevel(t);
        if (need <= t.level) continue;
        // Cards with nothing sharp yet go first; then by on-screen size.
        const score = (t.level < 0 ? 1e6 : 0) + (t.rect.visible ? t.rect.w * t.rect.h : 0);
        if (score > best) {
          best = score;
          pick = t;
          // Fill in the basic image before jumping sizes, so it never waits
          // on a big file.
          pickLevel = t.level < 0 ? 0 : need;
        }
      }
      if (!pick) return;
      this.load(pick, pickLevel);
    }
  }

  private load(t: Tile, level: number) {
    const pic = t.media.picture;
    const src = [pic.sm, pic.md, pic.lg][level];
    const gen = this.generation;
    t.loading = true;
    this.inflight++;
    const img = new Image();
    img.src = src;
    img
      .decode()
      .then(
        () => {
          if (gen !== this.generation) return;
          t.img.src = src;
          t.img.classList.add('is-loaded');
          t.level = level;
        },
        () => {
          // Failed: don't retry this size in a loop.
          t.level = Math.max(t.level, level);
        }
      )
      .finally(() => {
        t.loading = false;
        this.inflight--;
      });
  }

  /** Keep the point under the anchor still while the zoom changes. */
  private anchorPan(from: number, to: number, anchor: { x: number; y: number }) {
    if (from === to) return;
    const ratio = to / from;
    const cx = anchor.x - this.center.x;
    const cy = anchor.y - this.center.y;
    this.pan.x = cx - (cx - this.pan.x) * ratio;
    this.pan.y = cy - (cy - this.pan.y) * ratio;
    this.clampPan();
  }

  private clampPan() {
    const max = this.R * 1.4 * Math.max(1, this.zoom);
    this.pan.x = clamp(this.pan.x, -max, max);
    this.pan.y = clamp(this.pan.y, -max, max);
  }

  private zoomBy(factor: number, anchor: { x: number; y: number }) {
    this.zoomTarget = clamp(this.zoomTarget * factor, ZOOM_MIN, ZOOM_MAX);
    this.zoomAnchor = anchor;
  }

  // ---------- Input ----------

  private bindInput() {
    const stage = this.stage;

    stage.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        // Trackpad pinch arrives as a wheel event with ctrlKey set; it gets a
        // stronger factor so it tracks the fingers. Lines → px for mice that
        // report in lines.
        const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
        const rate = e.ctrlKey ? 0.012 : 0.0018;
        this.zoomBy(Math.exp(-clamp(delta, -120, 120) * rate), { x: e.clientX, y: e.clientY });
      },
      { passive: false }
    );

    // Safari's own pinch gestures would zoom the whole page.
    const stop = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', stop);
    document.addEventListener('gesturechange', stop);

    stage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      // Native video controls inside a card handle their own pointer input.
      if ((e.target as Element).closest('video[controls]')) return;
      stage.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.pointers.size === 1) {
        this.hadPinch = false;
        const tileEl = (e.target as Element).closest<HTMLElement>('.tile');
        this.drag = {
          id: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
          lastT: performance.now(),
          moved: false,
          target: this.tiles.find((t) => t.el === tileEl) ?? null,
        };
        this.spinVel = { yaw: 0, pitch: 0 };
      } else if (this.pointers.size === 2) {
        this.startPinch();
      }
    });

    stage.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      p.x = e.clientX;
      p.y = e.clientY;

      if (this.pinch && this.pointers.size >= 2) {
        this.updatePinch();
        return;
      }

      const d = this.drag;
      if (!d || d.id !== e.pointerId) return;
      if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > TAP_SLOP) {
        d.moved = true;
        stage.classList.add('is-dragging');
      }
      if (!d.moved) return;

      const now = performance.now();
      const dx = e.clientX - d.lastX;
      const dy = e.clientY - d.lastY;
      const dts = Math.max(1, now - d.lastT) / 1000;
      // Zoomed in, the same drag turns the cluster less, so it stays controllable.
      const spin = DRAG_SPIN / Math.sqrt(Math.max(1, this.zoom));
      this.yaw += dx * spin;
      this.pitch = clamp(this.pitch + dy * spin, -1.1, 1.1);
      // Smoothed velocity for momentum on release.
      this.spinVel.yaw = this.spinVel.yaw * 0.6 + ((dx * spin) / dts) * 0.4;
      this.spinVel.pitch = this.spinVel.pitch * 0.6 + ((dy * spin) / dts) * 0.4;
      d.lastX = e.clientX;
      d.lastY = e.clientY;
      d.lastT = now;
    });

    const end = (e: PointerEvent) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.delete(e.pointerId);
      const d = this.drag;

      if (this.pinch && this.pointers.size < 2) {
        this.pinch = null;
        this.zoomTarget = this.zoom;
        // A finger left on the screen carries on as a drag, without a jump.
        const [id, rest] = [...this.pointers.entries()][0] ?? [];
        this.drag =
          id !== undefined && rest
            ? { id, startX: rest.x, startY: rest.y, lastX: rest.x, lastY: rest.y, lastT: performance.now(), moved: true, target: null }
            : null;
        return;
      }

      if (d && d.id === e.pointerId) {
        // Momentum only if the pointer was still moving when released.
        if (performance.now() - d.lastT > 80) this.spinVel = { yaw: 0, pitch: 0 };
        const tap = !d.moved && !this.hadPinch && e.type === 'pointerup';
        this.drag = null;
        stage.classList.remove('is-dragging');
        if (tap && d.target && this.opts.isClickable(d.target.media)) this.opts.onActivate(d.target);
      }
    };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);

    stage.addEventListener('keydown', (e) => {
      if (e.target !== stage) return;
      const step = 0.25;
      const keys: Record<string, () => void> = {
        ArrowLeft: () => (this.spinVel.yaw -= step * 4),
        ArrowRight: () => (this.spinVel.yaw += step * 4),
        ArrowUp: () => (this.spinVel.pitch -= step * 3),
        ArrowDown: () => (this.spinVel.pitch += step * 3),
        '+': () => this.zoomBy(1.25, this.center),
        '=': () => this.zoomBy(1.25, this.center),
        '-': () => this.zoomBy(0.8, this.center),
        '0': () => this.resetView(),
      };
      const action = keys[e.key];
      if (action) {
        e.preventDefault();
        action();
      }
    });
  }

  private startPinch() {
    const [a, b] = [...this.pointers.values()];
    this.hadPinch = true;
    this.drag = null;
    this.stage.classList.remove('is-dragging');
    this.spinVel = { yaw: 0, pitch: 0 };
    this.pinch = {
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      zoom: this.zoom,
      pan: { ...this.pan },
    };
  }

  private updatePinch() {
    const pinch = this.pinch!;
    const [a, b] = [...this.pointers.values()];
    const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const zoom = clamp((pinch.zoom * dist) / pinch.dist, ZOOM_MIN, ZOOM_MAX);
    const ratio = zoom / pinch.zoom;
    // The point that was under the fingers stays under them: zoom about the
    // starting midpoint, then follow the midpoint as it moves (two-finger pan).
    const sx = pinch.mid.x - this.center.x;
    const sy = pinch.mid.y - this.center.y;
    this.pan.x = sx - (sx - pinch.pan.x) * ratio + (mid.x - pinch.mid.x);
    this.pan.y = sy - (sy - pinch.pan.y) * ratio + (mid.y - pinch.mid.y);
    this.zoom = this.zoomTarget = zoom;
    this.clampPan();
  }
}
