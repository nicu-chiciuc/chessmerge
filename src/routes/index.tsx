import { createFileRoute } from "@tanstack/react-router";

import { GameLobby } from "../components/GameLobby";
import { liveGamesQuery } from "../components/GameLobby.queries";
import { LocalPracticePage } from "../components/LocalPracticePage";
import { computerLevels } from "../components/computerLevel";
import type { ComputerLevel } from "../components/computerLevel";
import { useIsAuthenticated } from "../lib/auth-state-context";

const HOUR = 60 * 60 * 1_000;

export const Route = createFileRoute("/")({
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    gameState?: string;
    /** Without it, the computer plays Black. */
    computer?: "w" | "b" | "off";
    level?: ComputerLevel;
  } => {
    const level = computerLevels.find((value) => value === search.level);
    return {
      ...(typeof search.gameState === "string"
        ? { gameState: search.gameState }
        : {}),
      ...(search.computer === "w" ||
      search.computer === "b" ||
      search.computer === "off"
        ? { computer: search.computer }
        : {}),
      ...(level ? { level } : {}),
    };
  },
  loader: async ({ context }) => {
    // Rounded to the hour, so preloads and navigations within the hour reuse
    // one query key and one subscription.
    const activeSince = Math.floor(Date.now() / HOUR) * HOUR - 24 * HOUR;
    await context.queryClient.query(liveGamesQuery(activeSince));
    return activeSince;
  },
  component: HomeRoute,
});

function HomeRoute() {
  const isAuthenticated = useIsAuthenticated();
  const activeSince = Route.useLoaderData();

  return (
    <>
      <LocalPracticePage />
      <GameLobby isAuthenticated={isAuthenticated} activeSince={activeSince} />
    </>
  );
}
