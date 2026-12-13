// The site under test: the local preview of the build, or the deployed site with E2E_BASE_URL.

/** Where `npm run site:preview` serves the built site for the tests. */
export const PORT = 4180;
export const LOCAL = process.env.E2E_BASE_URL === undefined;
export const BASE_URL = process.env.E2E_BASE_URL ?? `http://localhost:${String(PORT)}/`;
export const SITE_HOST = new URL(BASE_URL).hostname;
