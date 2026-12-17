import { sessionIdentity } from "@convex-dev/auth/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, components } from "../convex/_generated/api";
import {
  addVerifiedEmail,
  createBackend,
  type ChessMergeTest,
} from "./backend";

const EMAIL = "new-player@example.com";
const PASSWORD = "quiet-rook-takes-e5";
const NEW_PASSWORD = "brave-pawn-takes-d4";

/** The emails that Cloudflare got, oldest first. */
let sent: { to: string; subject: string; text: string }[];

beforeEach(() => {
  process.env.CLOUDFLARE_EMAIL_ACCOUNT_ID = "test-account-id";
  process.env.CLOUDFLARE_EMAIL_API_TOKEN = "test-email-token";
  sent = [];
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit) => {
      expect(url).toBe(
        "https://api.cloudflare.com/client/v4/accounts/test-account-id/email/sending/send",
      );
      expect(init.headers).toEqual({
        Authorization: "Bearer test-email-token",
        "Content-Type": "application/json",
      });
      const body = JSON.parse(init.body as string) as (typeof sent)[number] & {
        from: unknown;
      };
      expect(body.from).toEqual({
        address: "notifications@chessmerge.com",
        name: "ChessMerge",
      });
      sent.push(body);
      return Promise.resolve(
        Response.json({
          success: true,
          errors: [],
          messages: [],
          result: {
            delivered: [body.to],
            message_id: "<email-test@chessmerge.com>",
            permanent_bounces: [],
            queued: [],
          },
        }),
      );
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("sign-up", () => {
  it("requires the emailed code before a new account gets a session", async () => {
    const t = createBackend();
    const { browserSecret, code } = await startSignUp(t, "  NewPlayer  ");

    await expect(signIn(t, PASSWORD)).resolves.toMatchObject({
      status: "error",
    });
    const tokens = complete(
      await t.mutation(api.authFlows.completeSignUp, {
        email: EMAIL,
        code,
        browserSecret,
        username: "  NewPlayer  ",
      }),
    );

    await expect(
      t.withIdentity(sessionIdentity(tokens)).query(api.auth.loggedInUser, {}),
    ).resolves.toMatchObject({ name: "NewPlayer", isGuest: false });
    await t.run(async (ctx) => {
      expect(await ctx.db.query("users").unique()).toMatchObject({
        name: "NewPlayer",
        usernameKey: "newplayer",
        email: EMAIL,
        emailVerificationTime: expect.any(Number) as number,
      });
    });
    expect((await signIn(t, PASSWORD)).status).toBe("complete");

    await deliverEmails(t);
    expect(sent.map(({ subject }) => subject)).toEqual([
      "Verify your ChessMerge email",
      "New account created on ChessMerge",
    ]);
  });

  it("sends the code without the link of Convex Auth", async () => {
    const t = createBackend();
    await startSignUp(t, "NewPlayer");

    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(EMAIL);
    expect(JSON.stringify(sent[0])).not.toContain("http");
  });

  it("refuses the code in another browser", async () => {
    const t = createBackend();
    const { code } = await startSignUp(t, "NewPlayer");

    await expect(
      t.mutation(api.authFlows.completeSignUp, {
        email: EMAIL,
        code,
        browserSecret: "another-browser",
        username: "NewPlayer",
      }),
    ).resolves.toMatchObject({ status: "error" });
  });

  it("refuses a code after five wrong attempts", async () => {
    const t = createBackend();
    const { browserSecret, code } = await startSignUp(t, "NewPlayer");
    const enter = (entered: string) =>
      t.mutation(api.authFlows.completeSignUp, {
        email: EMAIL,
        code: entered,
        browserSecret,
        username: "NewPlayer",
      });
    const wrong = code === "00000000" ? "00000001" : "00000000";

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(enter(wrong)).resolves.toEqual({
        status: "error",
        error: "INCORRECT_CODE",
      });
    }
    await expect(enter(code)).resolves.toEqual({
      status: "error",
      error: "INCORRECT_CODE",
    });
  });

  it("refuses a code after 15 minutes and deletes it", async () => {
    const t = createBackend();
    const { browserSecret, code } = await startSignUp(t, "NewPlayer");

    vi.setSystemTime(Date.now() + 15 * 60_000);
    await expect(
      t.mutation(api.authFlows.completeSignUp, {
        email: EMAIL,
        code,
        browserSecret,
        username: "NewPlayer",
      }),
    ).resolves.toEqual({ status: "error", error: "INCORRECT_CODE" });

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await t.run(async (ctx) => {
      expect(await ctx.db.query("authEmailCodes").collect()).toEqual([]);
    });
  });

  it("requires four characters in a username after trimming", async () => {
    const t = createBackend();

    await expect(
      t.mutation(api.authFlows.startSignUp, {
        email: EMAIL,
        username: "  abc  ",
        password: PASSWORD,
      }),
    ).rejects.toThrow("Invalid username");
    await t.run(async (ctx) => {
      expect(await ctx.db.query("users").collect()).toEqual([]);
    });
  });

  it("keeps usernames unique regardless of case", async () => {
    const t = createBackend();
    const { browserSecret, code } = await startSignUp(t, "mergefan");
    await t.run((ctx) =>
      ctx.db.insert("users", { name: "MergeFan", usernameKey: "mergefan" }),
    );

    await expect(
      t.mutation(api.authFlows.startSignUp, {
        email: "second@example.com",
        username: "MERGEFAN",
        password: PASSWORD,
      }),
    ).resolves.toEqual({ status: "error", error: "USERNAME_TAKEN" });

    // The name was taken while the code was on its way.
    complete(
      await t.mutation(api.authFlows.completeSignUp, {
        email: EMAIL,
        code,
        browserSecret,
        username: "mergefan",
      }),
    );
    await t.run(async (ctx) => {
      const users = await ctx.db.query("users").collect();
      expect(
        users.flatMap((user) =>
          "deletedAt" in user ? [] : [[user.email, user.name]],
        ),
      ).toEqual(
        expect.arrayContaining([
          [EMAIL, undefined],
          [undefined, "MergeFan"],
        ]),
      );
    });
  });
});

describe("password reset", () => {
  it("changes the password only with the emailed code", async () => {
    const t = createBackend();
    await createMember(t);
    const { browserSecret, code } = await startReset(t);
    const reset = (entered: string, newPassword: string) =>
      t.mutation(api.authFlows.completePasswordReset, {
        email: EMAIL,
        code: entered,
        browserSecret,
        newPassword,
      });

    await expect(
      reset(code === "00000000" ? "00000001" : "00000000", NEW_PASSWORD),
    ).resolves.toEqual({ status: "error", error: "INCORRECT_CODE" });
    await expect(reset(code, "short")).resolves.toEqual({
      status: "error",
      error: "PASSWORD_TOO_SHORT",
    });
    expect((await signIn(t, PASSWORD)).status).toBe("complete");

    // A refused password does not use up the code.
    complete(await reset(code, NEW_PASSWORD));
    expect((await signIn(t, PASSWORD)).status).toBe("error");
    expect((await signIn(t, NEW_PASSWORD)).status).toBe("complete");
    expect((await reset(code, PASSWORD)).status).toBe("error");
  });

  // The upgrade to Convex Auth 2 gave a random password to every account that
  // had not proved its email.
  it("returns an account with a random password to the owner of its email", async () => {
    const t = createBackend();
    const userId = await t.run((ctx) =>
      ctx.db.insert("users", {
        name: "OldPlayer",
        usernameKey: "oldplayer",
        email: EMAIL,
      }),
    );
    await addVerifiedEmail(t, userId, EMAIL);
    await t.mutation(
      components.authPassword.public._internal_dangerous_setPassword,
      { userId, password: crypto.randomUUID(), minimumLength: 10 },
    );

    expect((await signIn(t, PASSWORD)).status).toBe("error");
    const { browserSecret, code } = await startReset(t);
    const tokens = complete(
      await t.mutation(api.authFlows.completePasswordReset, {
        email: EMAIL,
        code,
        browserSecret,
        newPassword: NEW_PASSWORD,
      }),
    );
    expect(tokens.userId).toBe(userId);
  });
});

describe("guests", () => {
  it("assigns a public chess name to a guest", async () => {
    const t = createBackend();
    const result = await t.mutation(api.auth.signInAnonymously, {});
    const tokens = complete(result);

    await expect(
      t.withIdentity(sessionIdentity(tokens)).query(api.auth.loggedInUser, {}),
    ).resolves.toMatchObject({
      isGuest: true,
      name: expect.stringMatching(
        /^(Amber|Brave|Calm|Clever|Quiet|Swift)(Bishop|Knight|Pawn|Queen|Rook)\d{6}$/,
      ) as string,
    });
  });
});

function signIn(t: ChessMergeTest, password: string) {
  return t.mutation(api.auth.signInWithEmailPassword, {
    email: EMAIL,
    password,
  });
}

async function startSignUp(t: ChessMergeTest, username: string) {
  const result = await t.mutation(api.authFlows.startSignUp, {
    email: EMAIL,
    username,
    password: PASSWORD,
  });
  if (result.status === "error") throw new Error(result.error);
  return { browserSecret: result.browserSecret, code: await emailedCode(t) };
}

async function startReset(t: ChessMergeTest) {
  const result = await t.mutation(api.auth.startPasswordRecovery, {
    email: EMAIL,
  });
  if (!result.success) throw new Error(result.userError.error);
  return { browserSecret: result.browserSecret, code: await emailedCode(t) };
}

async function createMember(t: ChessMergeTest) {
  const { browserSecret, code } = await startSignUp(t, "NewPlayer");
  complete(
    await t.mutation(api.authFlows.completeSignUp, {
      email: EMAIL,
      code,
      browserSecret,
      username: "NewPlayer",
    }),
  );
}

async function deliverEmails(t: ChessMergeTest) {
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
}

async function emailedCode(t: ChessMergeTest): Promise<string> {
  await deliverEmails(t);
  const code = sent.at(-1)?.text.match(/\b\d{8}\b/)?.[0];
  if (code === undefined) throw new Error("No code was sent");
  return code;
}

function complete<Tokens>(
  result: { status: "complete"; tokens: Tokens } | { status: "error" },
): Tokens {
  if (result.status === "error") throw new Error(JSON.stringify(result));
  return result.tokens;
}
