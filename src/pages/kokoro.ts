import { studioRedirect } from '../lib/studio-redirect';

export const prerender = false;

/** /kokoro → the main content Studio (studio/, hosted per studio/sanity.cli.ts). */
export const GET = studioRedirect('https://dijiofficial.sanity.studio');
