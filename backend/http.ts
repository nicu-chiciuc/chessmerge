import * as Convex from "@alchemy.run/convex/Server";
import { routeAll } from "@samebase/convex-hosting";
// Types only: the server build that `site` imports.
import type {} from "@samebase/convex-hosting-tanstack-start/server-build";
import { httpRouter } from "convex/server";
import { Hosting } from "./components.ts";

const router = httpRouter();

// Every method and path, as a Cloudflare Worker with static assets: the
// uploaded file, else the page that TanStack Start renders, signed out, because
// Convex Auth keeps the session in the browser. The deploy builds both imports
// after it has loaded this file.
routeAll({
  http: router,
  component: Hosting.api,
  site: async () => ({
    assets: (await import("../.convex-hosting/version.js")).assets,
    worker: (await import("../dist/server/server.js")).default,
  }),
});

export const Site = Convex.http({ main: import.meta.url }, router);
