import { accountFunctions } from "./accounts.ts";
import { authFunctions } from "./auth.ts";
import { authEmailFunctions } from "./authEmails.ts";
import { authFlowFunctions } from "./authFlows.ts";
import { challengeFunctions } from "./challenges.ts";
import { emailFunctions } from "./emails.ts";
import { emailSubscriptionFunctions } from "./emailSubscriptions.ts";
import { gameFunctions } from "./games.ts";

/** Every function of the backend. Convex serves each under the path of its declaration. */
export const functions = [
  ...gameFunctions,
  ...challengeFunctions,
  ...accountFunctions,
  ...authFunctions,
  ...authFlowFunctions,
  ...authEmailFunctions,
  ...emailFunctions,
  ...emailSubscriptionFunctions,
] as const;
