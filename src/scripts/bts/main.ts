/**
 * /bts page wiring: gallery nav, the cluster, what a click on a card does
 * (overlay viewer for all-video galleries, play in place for mixed ones,
 * nothing for images) and the intro.
 */
import { galleryMode, type BtsGallery, type BtsVideo, type GalleryMode } from '../../lib/bts-model';
import { Constellation, type Tile } from './constellation';
import { Viewer } from './viewer';
import { playIntro } from './intro';
import { clearStream, preloadPlayer, setStream } from './stream';

const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';

const root = document.querySelector<HTMLElement>('[data-bts]');
if (root) init(root);

function init(root: HTMLElement) {
  const data: { galleries: { slug: string; title: string }[]; initial: BtsGallery } = JSON.parse(
    root.querySelector('#bts-data')!.textContent!
  );
  // Galleries other than the first one shown are fetched on demand (and
  // prefetched when idle), then kept.
  const cache = new Map<string, Promise<BtsGallery>>([[data.initial.slug, Promise.resolve(data.initial)]]);
  const fetchGallery = (slug: string) => {
    let p = cache.get(slug);
    if (!p) {
      p = fetch(`/bts/${slug}.json`).then((r) => {
        if (!r.ok) throw new Error(`Gallery ${slug}: ${r.status}`);
        return r.json() as Promise<BtsGallery>;
      });
      p.catch(() => cache.delete(slug)); // let a later click retry
      cache.set(slug, p);
    }
    return p;
  };
  const stage = root.querySelector<HTMLElement>('[data-stage]')!;
  const nav = root.querySelector<HTMLElement>('[data-gallery-nav]')!;
  const buttons = [...nav.querySelectorAll<HTMLButtonElement>('[data-gallery]')];
  const status = root.querySelector<HTMLElement>('[data-status]')!;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let current = data.initial;
  let mode: GalleryMode = galleryMode(current);
  let playing: { tile: Tile; video: HTMLVideoElement } | null = null;
  /** Each in-card video's stream, once first played (released on gallery change). */
  const attached = new Map<HTMLVideoElement, Promise<void>>();

  // ---------- Play in place (mixed galleries) ----------

  const stopInline = () => {
    if (!playing) return;
    playing.video.pause();
    playing = null;
  };

  const toggleInline = (tile: Tile) => {
    const video = tile.el.querySelector('video');
    if (!video) return;
    if (playing?.video === video) {
      video.paused ? video.play().catch(() => {}) : video.pause();
      return;
    }
    stopInline();
    playing = { tile, video };
    // Nothing is downloaded until a video is first played. Cards are small,
    // so the stream is capped at 720p.
    if (!tile.el.classList.contains('has-started')) {
      tile.el.classList.add('has-started');
      attached.set(video, setStream(video, (tile.media as BtsVideo).src, { maxResolution: '720p' }).catch(() => {}));
    }
    attached.get(video)?.then(() => {
      if (playing?.video === video) video.play().catch(() => {});
    });
  };

  const decorate = (tile: Tile) => {
    if (tile.media.kind !== 'video') return;
    if (mode === 'mixed') {
      const video = document.createElement('video');
      // No src or poster yet: the card's image is the poster, and the video
      // file is only requested on first play.
      video.preload = 'none';
      video.playsInline = true;
      video.setAttribute('aria-hidden', 'true');
      const progress = document.createElement('span');
      progress.className = 'tile-progress';
      const sync = () => {
        const isPlaying = !video.paused && !video.ended;
        tile.el.classList.toggle('is-playing', isPlaying);
        icon.innerHTML = isPlaying ? PAUSE_ICON : PLAY_ICON;
        tile.el.setAttribute('aria-label', `${isPlaying ? 'Pause' : 'Play'} video`);
        tile.el.setAttribute('aria-pressed', String(isPlaying));
      };
      video.addEventListener('play', sync);
      video.addEventListener('pause', sync);
      video.addEventListener('ended', () => {
        video.currentTime = 0;
        sync();
      });
      video.addEventListener('timeupdate', () => {
        progress.style.transform = `scaleX(${video.duration ? video.currentTime / video.duration : 0})`;
      });
      tile.inner.append(video, progress);
    }
    const icon = document.createElement('span');
    icon.className = 'tile-icon';
    icon.innerHTML = PLAY_ICON;
    tile.inner.append(icon);
  };

  // ---------- Cluster + viewer ----------

  const engine = new Constellation(stage, {
    reducedMotion,
    isClickable: (media) => media.kind === 'video',
    decorate,
    onActivate: (tile) => {
      if (mode === 'videos') viewer.open(tile.index);
      else if (mode === 'mixed') toggleInline(tile);
    },
  });

  const viewer = new Viewer(root.querySelector<HTMLDialogElement>('[data-viewer]')!, {
    reducedMotion,
    sourceRect: (i) => {
      const t = engine.tiles[i];
      return t?.rect.visible ? t.rect : null;
    },
    setSourceHidden: (i, hidden) => {
      const t = engine.tiles[i];
      if (t) engine.setTileHidden(t, hidden);
    },
  });

  // Keep the cluster clear of the nav, which wraps onto two rows on phones.
  const reserve = () => {
    const navTop = nav.getBoundingClientRect().top;
    engine.setBottomReserve(Math.max(0, stage.clientHeight - navTop + 8));
  };
  new ResizeObserver(reserve).observe(nav);
  reserve();

  // ---------- Gallery switching ----------

  const show = (gallery: BtsGallery, { reveal = true } = {}) => {
    current = gallery;
    mode = galleryMode(gallery);
    stopInline();
    attached.forEach((_, video) => clearStream(video));
    attached.clear();
    root.dataset.mode = mode;
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.gallery === gallery.slug)));
    if (mode === 'videos') viewer.setItems(gallery.items as BtsVideo[]);
    if (mode !== 'images') idle(preloadPlayer);
    status.textContent = `${gallery.title}: ${gallery.items.length} ${mode === 'videos' ? 'videos' : 'items'}`;
    return engine.setItems(gallery.items, gallery.slug, { reveal });
  };

  let requested = current.slug;
  buttons.forEach((button) =>
    button.addEventListener('click', async () => {
      const slug = button.dataset.gallery!;
      if (slug === requested) return;
      requested = slug;
      buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
      const url = new URL(location.href);
      url.searchParams.set('g', slug);
      url.searchParams.delete('intro');
      history.replaceState(null, '', url);
      let next: BtsGallery;
      try {
        next = await fetchGallery(slug);
      } catch {
        // Offline or failed: put the nav back as it was.
        requested = current.slug;
        buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.gallery === current.slug)));
        status.textContent = 'Couldn’t load that gallery. Check your connection and try again.';
        return;
      }
      if (slug !== requested) return; // another gallery was picked meanwhile
      engine.resetView();
      show(next);
    })
  );

  // Fetch the other galleries' lists (small JSON, no images) once things are
  // quiet, so switching feels instant.
  const prefetch = () => data.galleries.forEach((g) => fetchGallery(g.slug).catch(() => {}));
  const idle = (fn: () => void) =>
    'requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 8000 }) : setTimeout(fn, 4000);

  // ---------- Info panel ----------

  const info = root.querySelector<HTMLDialogElement>('[data-info]')!;
  root.querySelector('[data-info-open]')!.addEventListener('click', () => info.showModal());
  info.querySelectorAll('[data-info-close]').forEach((el) => el.addEventListener('click', () => info.close()));
  info.addEventListener('click', (e) => {
    if (e.target === info) info.close();
  });

  // ---------- Start ----------

  if (root.classList.contains('is-intro') && root.querySelector('[data-intro]')) {
    show(current, { reveal: false })
      .then(() => playIntro(root, engine))
      .then(() => idle(prefetch));
  } else {
    root.classList.remove('is-intro');
    engine.startLoading();
    show(current);
    idle(prefetch);
  }
}
