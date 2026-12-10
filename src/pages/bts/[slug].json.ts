import type { APIRoute } from 'astro';
import { getBtsGalleries, type BtsGallery } from '../../lib/bts';

/**
 * One gallery as JSON. /bts embeds only the gallery being viewed; the page
 * fetches the others from here when idle, so switching is instant without
 * every visitor downloading every gallery up front.
 */
export const GET: APIRoute = async ({ params }) => {
  let galleries: BtsGallery[];
  try {
    galleries = await getBtsGalleries();
  } catch (err) {
    console.error('BTS galleries failed to load', err);
    // Not cached, so the page's retry gets a fresh attempt.
    return new Response('Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  const gallery = galleries.find((g) => g.slug === params.slug);
  if (!gallery) return new Response('Not found', { status: 404 });
  return new Response(JSON.stringify(gallery), {
    headers: {
      'Content-Type': 'application/json',
      // Browser cache only: Cloudflare doesn't edge-cache Worker responses. The
      // Sanity data behind this is edge-cached in lib/edge-cache.ts.
      'Cache-Control': 'public, max-age=300, stale-while-revalidate=86400',
    },
  });
};
