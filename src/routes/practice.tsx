import { createFileRoute } from "@tanstack/react-router";

import { LocalPracticePage } from "../components/LocalPracticePage";

export const Route = createFileRoute("/practice")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { gameState?: string; computer?: "w" | "b" } => ({
    ...(typeof search.gameState === "string"
      ? { gameState: search.gameState }
      : {}),
    ...(search.computer === "w" || search.computer === "b"
      ? { computer: search.computer }
      : {}),
  }),
  component: LocalPracticePage,
});
