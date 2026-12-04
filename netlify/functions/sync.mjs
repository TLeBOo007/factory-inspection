import { getStore } from "@netlify/blobs";
import { makeHandler } from "../lib/sync-core.mjs";

export default makeHandler(() => getStore({ name: "insp-sync", consistency: "strong" }));
export const config = { path: "/api/sync/*" };
