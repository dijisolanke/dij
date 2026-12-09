/**
 * BTS gallery types and helpers, shared by the server and the browser.
 * Kept free of data so importing it from page scripts adds next to nothing
 * to the bundle (the content itself arrives embedded in the page).
 */

/** Each cluster holds at most this many items. */
export const MAX_ITEMS = 30;

/**
 * One still image in every size the page needs (sizes are the long edge).
 * Photos come from Sanity's image CDN, which serves WebP/AVIF where
 * supported, with lqip from asset->metadata.lqip. Video frames come from
 * Mux's image service (see lib/bts.ts).
 */
export interface Picture {
  /** Tiny blurred preview (a data URI, or a ~24px image URL for video
      frames), shown while the rest loads. */
  lqip: string;
  /** ~480px: cluster cards. */
  sm: string;
  /** ~1000px: intro and zoomed-in cards. */
  md: string;
  /** ~2000px: deep zoom on large screens. */
  lg: string;
}

interface MediaBase {
  id: string;
  /** Intrinsic size, used for the card's aspect ratio. */
  width: number;
  height: number;
  alt: string;
  /** The image itself, or a video's poster frame. */
  picture: Picture;
}

export interface BtsImage extends MediaBase {
  kind: 'image';
}

export interface BtsVideo extends MediaBase {
  kind: 'video';
  /** Adaptive stream (HLS .m3u8) from Mux; play with scripts/bts/stream.ts. */
  src: string;
}

export type BtsMedia = BtsImage | BtsVideo;

export interface BtsGallery {
  slug: string;
  title: string;
  items: BtsMedia[];
}

/** All-video galleries open clicked videos in the overlay viewer; mixed
    galleries play videos in place; image galleries have no click action. */
export type GalleryMode = 'images' | 'videos' | 'mixed';

export function galleryMode(gallery: BtsGallery): GalleryMode {
  const videos = gallery.items.filter((item) => item.kind === 'video').length;
  if (videos === 0) return 'images';
  return videos === gallery.items.length ? 'videos' : 'mixed';
}
