import { v, type Infer } from "convex/values";

import { ACCOUNT_DELETION_CONFIRMATION } from "../lib/accountDeletion";
import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  type MutationCtx,
} from "./_generated/server";
import { deleteCodes } from "./authEmails";
import { isDeletedUser, requireActiveUser } from "./authUser";
import {
  createGuestName,
  findUserByName,
  usernameKey,
  validateUsername,
} from "./publicPlayers";

const GAME_BATCH = 48;
const updateNameResult = v.union(
  v.object({ status: v.literal("updated"), name: v.string() }),
  v.object({ status: v.literal("taken") }),
);
type UpdateNameResult = Infer<typeof updateNameResult>;

/** The user of a new guest session. Convex Auth calls it. */
export const createGuest = internalMutation({
  args: {
    method: v.object({ name: v.literal("anonymous"), profile: v.object({}) }),
  },
  returns: v.id("users"),
  handler: async (ctx): Promise<Id<"users">> => {
    const name = createGuestName();
    if ((await findUserByName(ctx, name)) !== null) {
      throw new Error("Username already taken");
    }
    return await ctx.db.insert("users", {
      isAnonymous: true,
      name,
      usernameKey: usernameKey(name),
    });
  },
});

/**
 * The user of a new sign-up. Convex Auth calls it before the email is
 * verified, so it claims no name: `completeSignUp` sets the name and email.
 */
export const createMember = internalMutation({
  args: {
    method: v.object({
      name: v.literal("emailPassword"),
      profile: v.object({}),
    }),
  },
  returns: v.id("users"),
  handler: async (ctx): Promise<Id<"users">> =>
    await ctx.db.insert("users", {}),
});

export const updateName = mutation({
  args: { name: v.string() },
  returns: updateNameResult,
  handler: async (ctx, args): Promise<UpdateNameResult> => {
    const user = await requireActiveUser(ctx);
    const name = validateUsername(args.name);
    const normalizedName = usernameKey(name);
    const matches = await ctx.db
      .query("users")
      .withIndex("username", (query) => query.eq("usernameKey", normalizedName))
      .take(2);

    if (matches.some((match) => match._id !== user._id)) {
      return { status: "taken" };
    }

    await ctx.db.patch(user._id, { name, usernameKey: normalizedName });
    return { status: "updated", name };
  },
});

export const deleteAccount = mutation({
  args: { confirmation: v.literal(ACCOUNT_DELETION_CONFIRMATION) },
  returns: v.null(),
  handler: async (ctx) => {
    const user = await requireActiveUser(ctx);
    const userId = user._id;
    await ctx.runMutation(components.authEmail.verifiedEmails.deleteUser, {
      userId,
    });
    if (!user.isAnonymous) {
      // The password component cannot delete a password. A random one erases
      // the hash of the player's own.
      await ctx.runMutation(
        components.authPassword.public._internal_dangerous_setPassword,
        {
          userId,
          password: `${crypto.randomUUID()}${crypto.randomUUID()}`,
          minimumLength: 10,
        },
      );
    }
    if (user.email) await deleteCodes(ctx, user.email);
    const sessions = await ctx.runQuery(components.auth.public.listSessions, {
      userId,
    });
    await ctx.runMutation(components.auth.public.revokeSessions, {
      sessionIds: sessions.map(({ sessionId }) => sessionId),
    });

    const waitingChallenges = await ctx.db
      .query("challenges")
      .withIndex("by_creatorId_and_status", (query) =>
        query.eq("creatorId", user._id).eq("status", "waiting"),
      )
      .collect();
    for (const challenge of waitingChallenges) {
      await ctx.db.replace(challenge._id, {
        creatorId: challenge.creatorId,
        status: "canceled",
        expiresAt: challenge.expiresAt,
      });
    }

    await ctx.db.replace(user._id, { deletedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.accounts.cleanupDeletedAccount, {
      userId: user._id,
    });
    return null;
  },
});

export const cleanupDeletedAccount = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user || !isDeletedUser(user)) return null;

    if (await settleGameBatch(ctx, args.userId)) {
      await ctx.scheduler.runAfter(
        0,
        internal.accounts.cleanupDeletedAccount,
        args,
      );
    }
    return null;
  },
});

async function settleGameBatch(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<boolean> {
  const [whiteGames, blackGames] = await Promise.all([
    ctx.db
      .query("games")
      .withIndex("by_white_player_and_status", (query) =>
        query.eq("whitePlayerId", userId).eq("status", "active"),
      )
      .take(GAME_BATCH),
    ctx.db
      .query("games")
      .withIndex("by_black_player_and_status", (query) =>
        query.eq("blackPlayerId", userId).eq("status", "active"),
      )
      .take(GAME_BATCH),
  ]);
  const games = new Map<Id<"games">, Doc<"games">>();
  for (const game of [...whiteGames, ...blackGames]) games.set(game._id, game);

  const now = Date.now();
  for (const game of games.values()) {
    if (!game.blackPlayerId || game.whitePlayerId === game.blackPlayerId) {
      await ctx.db.patch(game._id, {
        status: "abandoned",
        winner: undefined,
        gameEndReason: undefined,
        rematchOfferedBy: undefined,
        rematchGameId: undefined,
        lastMoveAt: now,
      });
      continue;
    }

    await ctx.db.patch(game._id, {
      status: "completed",
      winner: game.whitePlayerId === userId ? "b" : "w",
      gameEndReason: "resignation",
      rematchOfferedBy: undefined,
      rematchGameId: undefined,
      lastMoveAt: now,
    });
  }

  return whiteGames.length === GAME_BATCH || blackGames.length === GAME_BATCH;
}
