import { studioRedirect } from '../lib/studio-redirect';

export const prerender = false;

/** /enkule → the BTS Studio (studio-bts/, a separate Sanity project). */
export const GET = studioRedirect('https://dijibts.sanity.studio');
