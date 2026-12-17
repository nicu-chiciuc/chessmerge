import authAnonymous from "@convex-dev/auth/components/anonymous/convex.config";
import authEmail from "@convex-dev/auth/components/email/convex.config";
import authPassword from "@convex-dev/auth/components/password/convex.config";
import auth from "@convex-dev/auth/convex.config";
import hosting from "@samebase/convex-hosting/convex.config";
import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    CLOUDFLARE_EMAIL_ACCOUNT_ID: v.optional(v.string()),
    CLOUDFLARE_EMAIL_API_TOKEN: v.optional(v.string()),
  },
});
app.use(auth);
app.use(authAnonymous);
app.use(authEmail);
app.use(authPassword);
app.use(hosting);

export default app;
