/**
 * Opening sequence for /bts:
 *   1. black screen; the title rises in letter by letter
 *   2. full-screen images flash past behind the title
 *   3. the last (hero) image shrinks from full screen into its place in the
 *      cluster as the other cards fade in around it
 *   4. brand mark and gallery nav fade in
 *
 * Loading: the server writes the intro images into the HTML (see bts.astro),
 * so they start downloading before any script runs, and the cluster's own
 * images are held back until they're done. The sequence never waits on the
 * network for long: after a short budget it flashes only the images that
 * have arrived, skipping the rest, and the hero always has its blurred preview
 * underneath, so a slow connection gets a shorter intro, never a blank one.
 *
 * Any click, tap or key press skips to the end. The server decides whether it
 * plays at all (once per browser session, via a cookie; ?intro forces it).
 */
import type { Constellation } from "./constellation";

const FLASH_MS = 300;
const HOLD_MS = 450;
const SHRINK_MS = 1100;
// The title alone is on screen at least this long (from page start)...
const TITLE_MIN_MS = 1600;
// ...and no flash waits for its image past this point (from page start).
// Whatever hasn't arrived and decoded by then is skipped.
const LOAD_BUDGET_MS = 4500;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const easeInOut = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
// "Ready" means downloaded *and* decoded: a phone can take longer to decode a
// large JPEG than a flash lasts, which would show a blank frame instead.
const decoded = new WeakSet<HTMLImageElement>();
const isReady = (img: HTMLImageElement) => decoded.has(img);
const whenReady = (img: HTMLImageElement) =>
  img.decode().then(
    () => void decoded.add(img),
    () => {}, // failed: never ready, so it's skipped
  );

/** Very slow or data-saving connections skip the flashes entirely. */
function slowConnection() {
  const c = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  return (
    !!c &&
    (c.saveData === true ||
      c.effectiveType === "slow-2g" ||
      c.effectiveType === "2g")
  );
}

export async function playIntro(root: HTMLElement, engine: Constellation) {
  const intro = root.querySelector<HTMLElement>("[data-intro]")!;
  const frame = intro.querySelector<HTMLElement>(".intro-frame")!;
  const images = [...frame.querySelectorAll<HTMLImageElement>("img")];
  const heroImg = images[images.length - 1];
  const flashImgs = slowConnection() ? [] : images.slice(0, -1);
  // Session cookie: the server skips the intro (and its downloads) next time.
  document.cookie = "bts_intro=1; path=/; max-age=43200; SameSite=Lax";

  let skipped = false;
  let resolveSkip!: () => void;
  const skip = new Promise<void>((r) => (resolveSkip = r));
  const onSkip = () => {
    if (skipped) return;
    skipped = true;
    resolveSkip();
  };
  intro.addEventListener("pointerdown", onSkip);
  window.addEventListener("keydown", onSkip);
  // Waits, but returns early when skipped.
  const step = (ms: number) => Promise.race([wait(ms), skip]);

  // Cluster images download once the intro's own images have settled (or the
  // budget runs out), so the two never compete for a slow connection.
  const untilDeadline = () =>
    wait(Math.max(0, LOAD_BUDGET_MS - performance.now()));
  const ready = images.map(whenReady);
  const settled = Promise.race([Promise.all(ready), untilDeadline(), skip]);
  settled.then(() => engine.startLoading());

  const hero = engine.tiles[0];

  // 1. Title (animated by CSS from first paint) while the images download.
  // Timed from page start, so a slow-loading script doesn't add to it. The
  // first flash can start as soon as its own image is ready.
  await Promise.race([
    Promise.all([
      Promise.race([ready[0], untilDeadline()]),
      wait(TITLE_MIN_MS - performance.now()),
    ]),
    skip,
  ]);

  // 2. Flash whatever has arrived; skip the rest.
  frame.hidden = false;
  let shown: HTMLImageElement | null = null;
  const show = (img: HTMLImageElement) => {
    shown?.classList.remove("is-on");
    img.classList.add("is-on");
    shown = img;
  };
  // Each flash waits for its own image (until the deadline), so later images
  // keep downloading while earlier ones are on screen.
  for (const [i, img] of flashImgs.entries()) {
    if (skipped) break;
    if (!isReady(img)) await Promise.race([ready[i], untilDeadline(), skip]);
    if (skipped || !isReady(img)) continue;
    show(img);
    await step(FLASH_MS);
  }
  // The hero shows even if it's still loading: its blurred preview is the
  // frame's background and it sharpens in place when it arrives.
  show(heroImg);
  if (!skipped) await step(HOLD_MS);

  // 3. Shrink the hero into its card.
  if (!skipped && hero) {
    intro.classList.add("is-landing");
    engine.setTileHidden(hero, true);
    engine.reveal();
    // The hero lands at full size, not via the fade-in growth the others get.
    hero.appear = hero.appearTarget = 1;
    const start = performance.now();
    await new Promise<void>((resolve) => {
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / SHRINK_MS);
        const e = easeInOut(t);
        // The card keeps floating, so aim at where it is right now.
        const r = hero.rect;
        const W = window.innerWidth;
        const H = window.innerHeight;
        frame.style.transform = `translate(${r.x * e}px, ${r.y * e}px)`;
        frame.style.width = `${W + (r.w - W) * e}px`;
        frame.style.height = `${H + (r.h - H) * e}px`;
        if (t < 1 && !skipped) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
    // If the card's own image isn't in yet, borrow the hero's (already loaded)
    // so the landing doesn't drop back to a blur.
    if (hero.level < 0 && isReady(heroImg)) {
      hero.img.src = heroImg.currentSrc;
      hero.img.classList.add("is-loaded");
      hero.level = 1;
    }
    engine.setTileHidden(hero, false);
  }

  // 4. Hand over to the page.
  if (skipped) {
    if (hero) engine.setTileHidden(hero, false);
    engine.reveal(false);
    engine.startLoading();
  }
  intro.removeEventListener("pointerdown", onSkip);
  window.removeEventListener("keydown", onSkip);
  intro.classList.add("is-done");
  root.classList.remove("is-intro");
  await wait(skipped ? 300 : 200);
  intro.remove();
}
