import { ConvexQueryClient } from "@convex-dev/react-query";
import { QueryClient } from "@tanstack/react-query";
import { createRouter, defaultStringifySearch } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";

import { routeTree } from "./routeTree.gen";

/** A position in the address keeps its `/` and `:`, which a query allows. */
function stringifySearch(search: Record<string, unknown>) {
  return defaultStringifySearch(search)
    .replaceAll("%2F", "/")
    .replaceAll("%3A", ":");
}

export function getRouter() {
  const convexUrl = import.meta.env["VITE_CONVEX_URL"];
  if (!convexUrl) {
    throw new Error("Set VITE_CONVEX_URL in .env.local to connect ChessMerge.");
  }
  // Start calls this for each server request, so clients are never shared.
  const convexQueryClient = new ConvexQueryClient(convexUrl);
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        queryKeyHashFn: convexQueryClient.hashFn(),
        queryFn: convexQueryClient.queryFn(),
      },
    },
  });
  convexQueryClient.connect(queryClient);
  const router = createRouter({
    routeTree,
    context: { queryClient, convexQueryClient },
    stringifySearch,
    defaultPreload: "intent",
    scrollRestoration: true,
  });
  setupRouterSsrQueryIntegration({ router, queryClient });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
