import { defineCliConfig } from "sanity/cli";
import { PROJECT_ID } from "./project";

export default defineCliConfig({
  api: {
    projectId: PROJECT_ID,
    // Dataset for CLI commands (e.g. `sanity dataset export`); the Studio itself has both.
    dataset: process.env.SANITY_STUDIO_DATASET || "production",
  },
  // Hosted Studio: https://dijibts.sanity.studio (deploy with `npm run deploy`).
  // Reached from the site at dijiofficial.com/[iykyk].
  studioHost: "dijibts",
  // Lets `npm run deploy` update the same hosted Studio without asking (not secret).
  deployment: { appId: "uzv3sdle7b5wojarusqf00vu" },
});
