import { defineConfig } from "sanity";
import { structureTool } from "sanity/structure";
import { visionTool } from "@sanity/vision";
import { muxInput } from "sanity-plugin-mux-input";
import { orderableDocumentListDeskItem } from "@sanity/orderable-document-list";
import { schemaTypes } from "./schemaTypes";
import { PROJECT_ID } from "./project";

const shared = {
  projectId: PROJECT_ID,
  plugins: [
    structureTool({
      structure: (S, context) =>
        S.list()
          .title("BTS")
          .items([
            // Drag galleries up and down to set their order on the page.
            orderableDocumentListDeskItem({
              type: "btsGallery",
              title: "Galleries",
              S,
              context,
            }),
          ]),
    }),
    muxInput({
      // Kept to Mux's cheapest settings, which suit phone-shot clips: basic
      // quality (free encoding, base storage rate), capped at 1080p, and no
      // MP4 copies (extra storage; the site plays the adaptive stream).
      video_quality: "basic",
      max_resolution_tier: "1080p",
      static_renditions: [],
      // Public playback: these videos are on a public page anyway.
      defaultSigned: false,
      defaultDrm: false,
      disableUploadConfig: true,
    }),
    visionTool(),
  ],
  schema: { types: schemaTypes },
};

/**
 * Two workspaces, switchable from the top-left menu. Each one's URL path
 * matches its dataset name, so the site's /iykyk link opens the right one
 * (dijiofficial.com/[iykyk] → /production, dev site → /development).
 */
export default defineConfig([
  {
    ...shared,
    name: "production",
    title: "Diji BTS — live site",
    subtitle: "dijiofficial.com/bts",
    basePath: "/production",
    dataset: "production",
  },
  {
    ...shared,
    name: "development",
    title: "Diji BTS — TEST site",
    subtitle: "dev site · test content only, safe to experiment",
    basePath: "/development",
    dataset: "development",
  },
]);
