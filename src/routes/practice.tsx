import { createFileRoute } from "@tanstack/react-router";

import { LocalPracticePage } from "../components/LocalPracticePage";
import { computerLevels } from "../components/computerLevel";
import type { ComputerLevel } from "../components/computerLevel";

export const Route = createFileRoute("/practice")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { gameState?: string; computer?: "w" | "b"; level?: ComputerLevel } => {
    const level = computerLevels.find((value) => value === search.level);
    return {
      ...(typeof search.gameState === "string"
        ? { gameState: search.gameState }
        : {}),
      ...(search.computer === "w" || search.computer === "b"
        ? { computer: search.computer }
        : {}),
      ...(level ? { level } : {}),
    };
  },
  component: LocalPracticePage,
});
