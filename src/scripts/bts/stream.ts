/**
 * Plays a BTS video. Mux serves adaptive streams (HLS): the player starts on
 * a small rendition and steps up as the connection allows, so playback
 * starts quickly even on a weak connection. Wherever Media Source
 * Extensions exist (desktop browsers, Android, iPad) hls.js plays it,
 * downloaded only once a video is about to play. iPhones lack MSE but play
 * HLS natively. Native support is NOT trusted elsewhere: desktop Chrome
 * answers "maybe" to canPlayType for HLS yet fails to play Mux streams.
 */
import type HlsType from 'hls.js';

const HLS_MIME = 'application/vnd.apple.mpegurl';

let hlsModule: Promise<typeof import('hls.js')> | null = null;
const players = new WeakMap<HTMLVideoElement, HlsType>();
/** Bumped on every set/clear, so a slow hls.js load can't attach a stale video. */
const generation = new WeakMap<HTMLVideoElement, number>();

const isHls = (src: string) => /\.m3u8(\?|$)/.test(src);
/** Use the browser's own HLS playback only where hls.js can't run (iPhone). */
const useNative = () => !('MediaSource' in window) && document.createElement('video').canPlayType(HLS_MIME) !== '';
const loadHls = () => (hlsModule ??= import('hls.js'));

/** Start downloading hls.js ahead of time if this browser will need it. */
export function preloadPlayer() {
  if (!useNative()) loadHls().catch(() => {});
}

export interface StreamOptions {
  /** Cap the quality, e.g. for small in-card playback ('720p'). */
  maxResolution?: '480p' | '720p' | '1080p';
}

/**
 * Point the video at a stream. Resolves once it's attached and play() may be
 * called (immediately for native playback).
 */
export async function setStream(video: HTMLVideoElement, src: string, { maxResolution }: StreamOptions = {}) {
  clearStream(video, { reload: false });
  const gen = generation.get(video) ?? 0;
  const url = maxResolution && isHls(src) ? `${src}?max_resolution=${maxResolution}` : src;
  if (!isHls(src) || useNative()) {
    video.src = url;
    return;
  }
  const { default: Hls } = await loadHls();
  if (generation.get(video) !== gen) return; // replaced or cleared meanwhile
  if (!Hls.isSupported()) {
    video.src = url; // last resort
    return;
  }
  // Never fetch more pixels than the player shows.
  const hls = new Hls({ capLevelToPlayerSize: true });
  hls.loadSource(url);
  hls.attachMedia(video);
  players.set(video, hls);
}

/** Stop and release the video's stream (and its network connections). */
export function clearStream(video: HTMLVideoElement, { reload = true } = {}) {
  generation.set(video, (generation.get(video) ?? 0) + 1);
  players.get(video)?.destroy();
  players.delete(video);
  if (video.hasAttribute('src')) {
    video.removeAttribute('src');
    if (reload) video.load();
  }
}
