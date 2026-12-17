import * as Convex from "@alchemy.run/convex/Server";
import type { ComponentApi as AuthApi } from "@convex-dev/auth/_generated/component.js";
import type { ComponentApi as AnonymousApi } from "@convex-dev/auth/components/anonymous/_generated/component.js";
import type { ComponentApi as EmailApi } from "@convex-dev/auth/components/email/_generated/component.js";
import type { ComponentApi as PasswordApi } from "@convex-dev/auth/components/password/_generated/component.js";
import type { ComponentApi as HostingApi } from "@samebase/convex-hosting/_generated/component.js";

const here = { main: import.meta.url };

export const Auth = Convex.Component<AuthApi>("auth", {
  ...here,
  from: "@convex-dev/auth/convex.config",
});
export const AuthAnonymous = Convex.Component<AnonymousApi>("authAnonymous", {
  ...here,
  from: "@convex-dev/auth/components/anonymous/convex.config",
});
export const AuthEmail = Convex.Component<EmailApi>("authEmail", {
  ...here,
  from: "@convex-dev/auth/components/email/convex.config",
});
export const AuthPassword = Convex.Component<PasswordApi>("authPassword", {
  ...here,
  from: "@convex-dev/auth/components/password/convex.config",
});
export const Hosting = Convex.Component<HostingApi>("hosting", {
  ...here,
  from: "@samebase/convex-hosting/convex.config",
});

export const components = [
  Auth,
  AuthAnonymous,
  AuthEmail,
  AuthPassword,
  Hosting,
];
