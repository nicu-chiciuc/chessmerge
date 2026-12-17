/** What the browser needs of the backend: references to its functions, and no server code. */
import { api as apiOf } from "@alchemy.run/convex/Api";
import type { GenericId } from "convex/values";
import type { functions } from "./functions.ts";

export const api = apiOf<typeof functions>();

export type Id<Table extends "users" | "games" | "challenges"> =
  GenericId<Table>;
