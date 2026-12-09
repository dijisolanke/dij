import type { APIRoute } from 'astro';
import { PUBLIC_SANITY_DATASET } from 'astro:env/client';

/**
 * A redirect to a hosted Sanity Studio, opened on the workspace for this
 * site's data: the live site goes to the live workspace, the dev site to the
 * test one (each Studio names its workspaces "production" and "development").
 * Signing in (and who's allowed in) is handled by Sanity, not this site.
 * 302 (not 301) so browsers don't cache it, in case the destination changes.
 */
export const studioRedirect =
  (studioUrl: string): APIRoute =>
  () =>
    new Response(null, {
      status: 302,
      headers: {
        Location: `${studioUrl}/${PUBLIC_SANITY_DATASET === 'production' ? 'production' : 'development'}`,
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex',
      },
    });
