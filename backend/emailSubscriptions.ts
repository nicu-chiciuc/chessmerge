import * as Convex from "@alchemy.run/convex/Server";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { OWNER_EMAIL, sendEmail } from "./email.ts";
import { EmailSubscribers } from "./tables.ts";

const here = { main: import.meta.url };

const Outcome = Schema.Struct({
  success: Schema.Boolean,
  message: Schema.String,
});

const findSubscriber = (email: string) =>
  EmailSubscribers.query((q) =>
    q.withIndex("by_email", (r) => r.eq("email", email)),
  ).unique;

class SendWelcomeEmail extends Convex.Action<SendWelcomeEmail>()(
  "emailSubscriptions:sendWelcomeEmail",
  {
    args: Schema.Struct({
      email: Schema.String,
      unsubscribeToken: Schema.String,
    }),
    returns: Schema.Null,
    internal: true,
  },
) {}

const SendWelcomeEmailLive = Layer.succeed(
  SendWelcomeEmail,
  Effect.fn(function* ({ email, unsubscribeToken }) {
    const frontendUrl = yield* Config.String("FRONTEND_URL");
    const unsubscribeUrl = `${frontendUrl}/unsubscribe?token=${unsubscribeToken}`;
    yield* sendEmail({
      to: email,
      subject: "Welcome to ChessMerge Updates!",
      text: `Welcome to ChessMerge Updates!\n\nThank you for subscribing.\n\nUnsubscribe: ${unsubscribeUrl}`,
      html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #1a1a1a;">Welcome to ChessMerge!</h2>
            <p style="color: #666; line-height: 1.6;">
              Thank you for subscribing to our updates. You'll be the first to know about:
            </p>
            <ul style="color: #666; line-height: 1.8;">
              <li>New game features and piece combinations</li>
              <li>Tournament announcements</li>
              <li>Strategy tips and guides</li>
              <li>Community highlights</li>
            </ul>
            <p style="color: #666; line-height: 1.6;">
              We're excited to have you in our chess community!
            </p>
            <hr style="border: none; border-top: 1px solid #eee; margin: 30px 0;">
            <p style="font-size: 12px; color: #999; text-align: center;">
              If you no longer wish to receive these emails, you can <a href="${unsubscribeUrl}" style="color: #666;">unsubscribe here</a>.
            </p>
          </div>
        `,
    });
    yield* sendEmail({
      to: OWNER_EMAIL,
      subject: "New user subscribed to ChessMerge",
      text: `New user subscribed: ${email}`,
    });
    return null;
  }, Effect.orDie),
);

class Subscribe extends Convex.Mutation<Subscribe>()(
  "emailSubscriptions:subscribe",
  {
    args: Schema.Struct({ email: Schema.String }),
    returns: Outcome,
    internal: true,
  },
) {}

const SubscribeLive = Layer.succeed(
  Subscribe,
  Effect.fn(function* ({ email }) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { success: false, message: "Please enter a valid email address" };
    }
    if (Option.isSome(yield* findSubscriber(email))) {
      return { success: false, message: "This email is already subscribed" };
    }

    const unsubscribeToken = crypto.randomUUID();
    yield* EmailSubscribers.insert({
      email,
      subscribedAt: yield* Clock.currentTimeMillis,
      // True at once: the welcome email asks for no confirmation.
      confirmed: true,
      confirmationToken: crypto.randomUUID(),
      unsubscribeToken,
    });
    yield* Convex.schedule(SendWelcomeEmail, { email, unsubscribeToken });
    return {
      success: true,
      message: "Successfully subscribed! Check your email for confirmation.",
    };
  }),
);

class GetSubscriptionStatus extends Convex.Query<GetSubscriptionStatus>()(
  "emailSubscriptions:getSubscriptionStatus",
  {
    args: Schema.Struct({ email: Schema.String }),
    returns: Schema.Struct({
      isSubscribed: Schema.Boolean,
      confirmed: Schema.Boolean,
    }),
    internal: true,
  },
) {}

const GetSubscriptionStatusLive = Layer.succeed(
  GetSubscriptionStatus,
  Effect.fn(function* ({ email }) {
    const subscriber = Option.getOrUndefined(yield* findSubscriber(email));
    return {
      isSubscribed: subscriber !== undefined,
      confirmed: subscriber?.confirmed ?? false,
    };
  }),
);

class Unsubscribe extends Convex.Mutation<Unsubscribe>()(
  "emailSubscriptions:unsubscribe",
  { args: Schema.Struct({ token: Schema.String }), returns: Outcome },
) {}

const UnsubscribeLive = Layer.succeed(
  Unsubscribe,
  Effect.fn(function* ({ token }) {
    const subscriber = yield* EmailSubscribers.query((q) =>
      q.withIndex("by_unsubscribe_token", (r) =>
        r.eq("unsubscribeToken", token),
      ),
    ).unique;
    if (Option.isNone(subscriber)) {
      return { success: false, message: "Invalid unsubscribe link" };
    }
    yield* EmailSubscribers.delete(subscriber.value._id);
    return {
      success: true,
      message: "You have been successfully unsubscribed",
    };
  }),
);

export const subscribe = Convex.serve(Subscribe, SubscribeLive, here);
export const getSubscriptionStatus = Convex.serve(
  GetSubscriptionStatus,
  GetSubscriptionStatusLive,
  here,
);
export const unsubscribe = Convex.serve(Unsubscribe, UnsubscribeLive, here);
export const sendWelcomeEmail = Convex.serve(
  SendWelcomeEmail,
  SendWelcomeEmailLive,
  here,
);

export const emailSubscriptionFunctions = [
  subscribe,
  getSubscriptionStatus,
  unsubscribe,
  sendWelcomeEmail,
] as const;
