# BTS Studio

The Studio for the behind-the-scenes galleries at **[YOUR-SITE-NAME].com/bts**. It's a separate Sanity project ("[ARTISTS NAME] BTS", `chvv6oil`) from the main site's, so its storage, members and costs stay apart. Videos are stored and streamed by **Mux**, uploaded straight from this Studio.

- Open it at **[YOUR-SITE-NAME].com/other-room** (or /other-room on the dev site for the test content). Sign in with your Sanity account.
- Hosted at https://[ARTISTS NAME]bts.sanity.studio. Two workspaces, switched from the menu at the top left:
  - **[ARTISTS NAME] BTS — live site**: what [YOUR-SITE-NAME].com/bts shows.
  - **[ARTISTS NAME] BTS — TEST site**: what the dev site shows. Safe to experiment.

## Day to day

- **Galleries**: each one is a button on the page. Drag them in the list to change their order. Create, rename or delete them freely. A gallery shows up once it has something in it (unless **Hide from the page** is on).
- **Photos and videos**: up to 30 per gallery. Drop several photos at once to add them all; drag to reorder. Fill in **Description** for each (it's read out to people using screen readers).
  - A gallery of only videos opens them full screen; a mix plays them in place.
  - A new video takes a minute or two to process at Mux. It appears on the site once it's ready.
- Changes appear on the site within about five minutes.
- To give someone access (e.g. an assistant): sanity.io/manage → **[ARTISTS NAME] BTS** → **Members → Invite**, role **Editor**.

## One-time setup

1. **Mux account** (mux.com). Add a card to switch to pay-as-you-go: the free plan stops at 10 videos, and the $20 monthly credit on pay-as-you-go covers this site's expected use.
2. In Mux → **Settings → Access tokens**, create a token with **Mux Video: Read + Write** (tick "System" too if offered). Use the **Production** environment for the live workspace and **Development** for the test one.
3. Open each workspace in this Studio → **Videos** tool (top bar) → plugin settings (cog), and paste that environment's token ID and secret. They're stored in the dataset privately (not readable from the public API).

## Developing

```
cd studio-bts
npm install
npm run dev      # http://localhost:3334
npm run deploy   # republish https://[ARTISTS NAME]bts.sanity.studio after any change here
```

Cost settings live in `sanity.config.ts` (Mux "basic" quality, 1080p cap, no MP4 copies). Keep `MAX_ITEMS` in `schemaTypes/btsGallery.ts` in step with the site's `src/lib/bts-model.ts`.
