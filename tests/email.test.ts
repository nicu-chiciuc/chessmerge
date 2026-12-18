import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";

import { sendEmail as send } from "../backend/email.ts";

/** Reads the variables anew: Effect's default keeps those of its first read. */
const sendEmail = (email: Parameters<typeof send>[0]) =>
  send(email).pipe(
    Effect.provideService(
      ConfigProvider.ConfigProvider,
      ConfigProvider.fromEnv(),
    ),
    Effect.runPromise,
  );

const sendArgs = {
  to: "player@example.com",
  subject: "Verify your ChessMerge email",
  text: "Verification code: 12345678",
};

function successfulResponse(overrides?: {
  delivered?: string[];
  permanentBounces?: string[];
  queued?: string[];
}) {
  return new Response(
    JSON.stringify({
      success: true,
      errors: [],
      messages: [],
      result: {
        delivered: overrides?.delivered ?? ["player@example.com"],
        message_id: "<message-id@chessmerge.com>",
        permanent_bounces: overrides?.permanentBounces ?? [],
        queued: overrides?.queued ?? [],
      },
    }),
    { status: 200 },
  );
}

beforeEach(() => {
  vi.stubEnv("CLOUDFLARE_EMAIL_ACCOUNT_ID", "account-id");
  vi.stubEnv("CLOUDFLARE_EMAIL_API_TOKEN", "email-token");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Cloudflare email sending", () => {
  it("sends through the account-scoped REST endpoint", async () => {
    const fetch = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        successfulResponse(),
    );
    vi.stubGlobal("fetch", fetch);

    await expect(sendEmail(sendArgs)).resolves.toBeUndefined();

    expect(fetch).toHaveBeenCalledTimes(1);
    const request = new Request(...fetch.mock.calls[0]);
    expect(request.method).toBe("POST");
    expect(request.url).toBe(
      "https://api.cloudflare.com/client/v4/accounts/account-id/email/sending/send",
    );
    expect(request.headers.get("Authorization")).toBe("Bearer email-token");
    expect(request.headers.get("Content-Type")).toBe("application/json");
    await expect(request.json()).resolves.toEqual({
      to: "player@example.com",
      from: {
        address: "notifications@chessmerge.com",
        name: "ChessMerge",
      },
      subject: "Verify your ChessMerge email",
      text: "Verification code: 12345678",
    });
  });

  it("requires both Cloudflare email settings", async () => {
    vi.stubEnv("CLOUDFLARE_EMAIL_API_TOKEN", "");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    await expect(sendEmail(sendArgs)).rejects.toThrow(
      "CLOUDFLARE_EMAIL_ACCOUNT_ID and CLOUDFLARE_EMAIL_API_TOKEN are required",
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reports Cloudflare API errors without exposing the token", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              success: false,
              errors: [
                {
                  code: 10001,
                  message: "email.sending.error.invalid_request_schema",
                },
              ],
              messages: [],
              result: null,
            }),
            { status: 400 },
          ),
      ),
    );

    const result = sendEmail(sendArgs).catch((error: unknown) => error);
    await expect(result).resolves.toBeInstanceOf(Error);
    await expect(result).resolves.toMatchObject({
      message:
        "Cloudflare Email Sending failed (400): 10001: email.sending.error.invalid_request_schema",
    });
    await expect(result).resolves.not.toMatchObject({
      message: expect.stringContaining("email-token"),
    });
  });

  it("fails when Cloudflare reports a permanent bounce", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        successfulResponse({
          delivered: [],
          permanentBounces: ["player@example.com"],
        }),
      ),
    );

    await expect(sendEmail(sendArgs)).rejects.toThrow(
      "Cloudflare Email Sending permanently bounced for 1 recipient(s)",
    );
  });
});
