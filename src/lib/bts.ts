/**
 * Behind-the-scenes galleries (/bts), from the BTS Sanity project.
 *
 * That project ("Diji BTS") is entirely separate from the main site's
 * (lib/sanity.ts), so its storage, members and costs stay apart. Its Studio
 * lives in studio-bts/ and is reached at /enkule. Videos are hosted on Mux
 * (uploaded through the Studio) and stream adaptively, so they start fast
 * even on weak connections.
 */
import { createClient } from '@sanity/client';
import { createImageUrlBuilder } from '@sanity/image-url';
import { PUBLIC_SANITY_DATASET } from 'astro:env/client';
import { edgeCached } from './edge-cache';

export * from './bts-model';
import { MAX_ITEMS, type BtsGallery, type BtsMedia, type Picture } from './bts-model';

/** Keep in step with studio-bts/project.ts. Not secret. */
const BTS_PROJECT_ID = 'chvv6oil';

// Same split as the main site: the live site reads the live dataset, every
// other environment the test one.
const BTS_DATASET = PUBLIC_SANITY_DATASET === 'production' ? 'production' : 'development';
const bts = createClient({
  projectId: BTS_PROJECT_ID,
  dataset: BTS_DATASET,
  apiVersion: '2024-01-01',
  useCdn: true,
});
const builder = createImageUrlBuilder(bts);

// ---------- Query ----------

interface ImageSource {
  asset?: { _id: string; metadata?: { lqip?: string; dimensions?: { width: number; height: number } } };
  crop?: { top: number; bottom: number; left: number; right: number };
  hotspot?: { x: number; y: number; width: number; height: number };
}

type RawItem =
  | ({ _type: 'btsImage'; _key: string; alt?: string } & ImageSource)
  | {
      _type: 'btsVideo';
      _key: string;
      alt?: string;
      playbackId?: string;
      status?: string;
      thumbTime?: number;
      aspect?: string;
      track?: { max_width?: number; max_height?: number };
      poster?: ImageSource;
    };

interface RawGallery {
  title: string;
  slug: string;
  items: RawItem[];
}

const imageFields = `asset->{ _id, metadata { lqip, dimensions { width, height } } }, crop, hotspot`;

// Hidden galleries and ones with nothing in them never reach the page.
// `hidden != true` (not `!hidden`) so galleries saved before the field
// existed still count as visible.
const QUERY = `*[_type == "btsGallery" && hidden != true && count(items) > 0 && defined(slug.current)]
  | order(orderRank) {
    title,
    "slug": slug.current,
    "items": items[0...${MAX_ITEMS}] {
      _type, _key, alt,
      _type == "btsImage" => { ${imageFields} },
      _type == "btsVideo" => {
        "playbackId": video.asset->playbackId,
        "status": video.asset->status,
        "thumbTime": video.asset->thumbTime,
        "aspect": video.asset->data.aspect_ratio,
        "track": video.asset->data.tracks[type == "video"][0] { max_width, max_height },
        poster { ${imageFields} }
      }
    }
  }`;

// ---------- Mapping onto the page's types ----------

/** Long-edge sizes, matching what the page's srcset expects. */
const SIZES = { sm: 480, md: 1000, lg: 2000 } as const;

const sanityPicture = (
  src: ImageSource & { asset: NonNullable<ImageSource['asset']> },
  size: { width: number; height: number } | null
): Picture => {
  const source = { asset: { _ref: src.asset._id }, ...(src.crop && { crop: src.crop }), ...(src.hotspot && { hotspot: src.hotspot }) };
  // Only the long edge: asking for width and height together would crop to
  // that shape. Never upscale past the original.
  const portrait = !!size && size.height > size.width;
  const at = (long: number) => {
    const img = builder.image(source).fit('max').auto('format');
    return (portrait ? img.height(long) : img.width(long)).url();
  };
  return {
    lqip: src.asset.metadata?.lqip ?? at(24),
    sm: at(SIZES.sm),
    md: at(SIZES.md),
    lg: at(SIZES.lg),
  };
};

/** Size after any crop the editor applied, so the card's shape matches. */
const croppedSize = (src: ImageSource) => {
  const d = src.asset?.metadata?.dimensions;
  if (!d) return null;
  const c = src.crop;
  return {
    width: Math.round(d.width * (1 - (c?.left ?? 0) - (c?.right ?? 0))),
    height: Math.round(d.height * (1 - (c?.top ?? 0) - (c?.bottom ?? 0))),
  };
};

/** A frame from the video, from Mux's image service (fits within long×long). */
const muxPicture = (playbackId: string, thumbTime?: number): Picture => {
  const time = thumbTime != null ? `&time=${thumbTime}` : '';
  const at = (long: number, ext = 'webp') =>
    `https://image.mux.com/${playbackId}/thumbnail.${ext}?width=${long}&height=${long}&fit_mode=preserve${time}`;
  // Mux has no inline blur preview; a 24px frame is a few hundred bytes.
  return { lqip: at(24, 'jpg'), sm: at(SIZES.sm), md: at(SIZES.md), lg: at(1920) };
};

const videoSize = (item: Extract<RawItem, { _type: 'btsVideo' }>) => {
  if (item.track?.max_width && item.track.max_height) {
    return { width: item.track.max_width, height: item.track.max_height };
  }
  const [w, h] = (item.aspect ?? '').split(':').map(Number);
  if (w > 0 && h > 0) return { width: w * 100, height: h * 100 };
  return { width: 1080, height: 1920 }; // phone footage is the likeliest
};

function toMedia(item: RawItem): BtsMedia | null {
  if (item._type === 'btsImage') {
    const size = croppedSize(item);
    if (!item.asset || !size) return null;
    return {
      kind: 'image',
      id: item._key,
      ...size,
      alt: item.alt ?? '',
      picture: sanityPicture({ ...item, asset: item.asset }, size),
    };
  }
  // Still uploading or processing at Mux: leave it out until it's playable.
  if (!item.playbackId || item.status !== 'ready') return null;
  const poster = item.poster?.asset
    ? sanityPicture({ ...item.poster, asset: item.poster.asset }, croppedSize(item.poster))
    : null;
  return {
    kind: 'video',
    id: item._key,
    ...videoSize(item),
    alt: item.alt ?? '',
    src: `https://stream.mux.com/${item.playbackId}.m3u8`,
    picture: poster ?? muxPicture(item.playbackId, item.thumbTime),
  };
}

/**
 * Visible galleries, in the order set in the Studio, each with only the items
 * that are ready to show. Galleries left empty after that are dropped.
 * Cached at the edge (lib/edge-cache.ts): Sanity is asked at most every few
 * minutes per data centre, whatever the traffic, and the last good copy is
 * served for up to a week if Sanity fails or the free quota runs out. Studio
 * edits show within ~5 minutes.
 * Throws if Sanity can't be reached and nothing is cached (the page shows a
 * "couldn't load" state).
 */
export function getBtsGalleries(): Promise<BtsGallery[]> {
  return edgeCached(`bts-galleries:${BTS_PROJECT_ID}:${BTS_DATASET}`, { freshFor: 300, staleFor: 7 * 86400 }, loadBtsGalleries);
}

async function loadBtsGalleries(): Promise<BtsGallery[]> {
  const raw = await bts.fetch<RawGallery[]>(QUERY);
  return raw
    .map((g) => ({
      slug: g.slug,
      title: g.title,
      items: (g.items ?? []).map(toMedia).filter((m): m is BtsMedia => m !== null),
    }))
    .filter((g) => g.items.length > 0);
}
