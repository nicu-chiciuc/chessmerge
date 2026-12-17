import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  isValidPublicName,
  PUBLIC_NAME_MIN_LENGTH,
  publicNameKey,
  trimPublicName,
} from "../lib/publicName.ts";
import { refuse } from "./errors.ts";
import { type User, Users } from "./tables.ts";

/** What everybody can see of a player. */
export const PublicPlayer = Schema.Struct({
  name: Schema.String,
  isGuest: Schema.Boolean,
});
export type PublicPlayer = typeof PublicPlayer.Type;

type DeletedUser = Extract<User, { deletedAt: number }>;
export type ActiveUser = Exclude<User, DeletedUser>;

export const isDeletedUser = (user: User): user is DeletedUser =>
  "deletedAt" in user;

export const usernameKey = publicNameKey;

export const validateUsername = Effect.fn(function* (value: string) {
  const username = trimPublicName(value);
  return isValidPublicName(username)
    ? username
    : yield* refuse("Invalid username");
});

/** The users with this name, at most two: enough to see whether it is free. */
export const usersNamed = (name: string) =>
  Users.query((q) =>
    q.withIndex("username", (r) => r.eq("usernameKey", usernameKey(name))),
  ).take(2);

export const createGuestName = Effect.sync(() => {
  const adjectives = ["Amber", "Brave", "Calm", "Clever", "Quiet", "Swift"];
  const pieces = ["Bishop", "Knight", "Pawn", "Queen", "Rook"];
  const random = new Uint32Array(3);
  crypto.getRandomValues(random);

  return `${adjectives[random[0] % adjectives.length]}${
    pieces[random[1] % pieces.length]
  }${String(random[2] % 1_000_000).padStart(6, "0")}`;
});

export function publicPlayer(user: User | undefined): PublicPlayer {
  if (!user) return { name: "Player0000", isGuest: false };
  if (isDeletedUser(user)) return { name: "Deleted player", isGuest: false };

  const isGuest = user.isAnonymous === true;
  const name = user.name?.trim();
  if (name && name.length >= PUBLIC_NAME_MIN_LENGTH) return { name, isGuest };
  return {
    name: `${isGuest ? "Guest" : "Player"}${stableNumber(user._id)}`,
    isGuest,
  };
}

function stableNumber(value: string): string {
  let hash = 0;
  for (const character of value) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return String(hash % 10_000).padStart(4, "0");
}
