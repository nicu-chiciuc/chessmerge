// Stage `prod` is the production deployment of the Convex project of this
// repository. Any other stage, such as `pr-42` for a pull request, is a
// preview deployment named after the stage, which `alchemy destroy` deletes.
// The backend is the Effect code in backend/: there is no convex/ folder and
// no generated code. `Convex.Functions` pushes it, and `ConvexHosting.withVite`
// builds the site and uploads it. Production keeps its environment variables,
// and a new preview gets the default ones of the project.
//
// The stack is named after the repository, `owner/name`, and its Convex
// project after `name`. The state of every stage is in the Cloudflare
// account's state store (`alchemy-state-store`), read with
// CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID. Every run also needs the team
// token CONVEX_ACCESS_TOKEN; it mints the deploy keys itself. On a laptop,
// `alchemy login` can replace all three.
import { execFileSync } from "node:child_process";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Convex from "@alchemy.run/convex";
import * as GitHub from "@alchemy.run/github";
import { withRunRecord } from "@samebase/alchemy-kit/run-record";
import * as ConvexHosting from "@samebase/convex-hosting/alchemy";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { components } from "./backend/components.ts";
import { functions } from "./backend/functions.ts";
import { Site } from "./backend/http.ts";
import { schema } from "./backend/tables.ts";
import { withPreviousDeployments } from "./scripts/previous-state.ts";

/** The GitHub repository, `owner/name`: GITHUB_REPOSITORY in Actions, else the origin remote. */
const repository =
  process.env["GITHUB_REPOSITORY"] ??
  /[:/]([^/:]+\/[^/]+?)(?:\.git)?$/.exec(
    execFileSync("git", ["remote", "get-url", "origin"], {
      encoding: "utf8",
    }).trim(),
  )?.[1];
if (repository === undefined) {
  throw new Error(
    "Set GITHUB_REPOSITORY to owner/name: the origin remote names no repository.",
  );
}

export default Alchemy.Stack(
  repository,
  {
    providers: Layer.mergeAll(
      GitHub.providers(),
      Convex.providers(),
      ConvexHosting.providers(),
    ),
    state: withRunRecord(withPreviousDeployments(Cloudflare.state())),
  },
  Effect.gen(function* () {
    const { stage } = yield* Alchemy.Stack;
    const { dev } = yield* Alchemy.AlchemyContext;
    if (dev && stage === "prod") {
      // The push of `alchemy dev` has no site, so it would take chessmerge.com down.
      return yield* Effect.die(
        new Error(
          "`alchemy dev` does not run on the stage prod. Leave the stage out, or run `alchemy deploy --stage prod`.",
        ),
      );
    }
    // The stage `prod` owns the project, which holds the production data of chessmerge.com. It
    // keeps the default removal policy, retain: `alchemy destroy --stage prod` forgets the project,
    // and Convex keeps it. A preview stage reads the project from the state of `prod`.
    const project =
      stage === "prod"
        ? yield* Convex.Project("Project", {
            name: repository.slice(repository.indexOf("/") + 1),
          })
        : yield* Convex.Project.ref("Project", { stage: "prod" });
    const deployment = yield* Convex.Deployment("Deployment", {
      project,
      type: stage === "prod" ? "prod" : "preview",
    }).pipe(RemovalPolicy.retain(stage === "prod"));
    const app = {
      deployment,
      functions,
      schema,
      components,
      // The tokens of Convex Auth, which its `auth` component signs.
      auth: {
        providers: [
          {
            type: "customJwt",
            applicationID: "convex-auth",
            issuer: Output.interpolate`${deployment.url}/components/auth`,
            jwks: Output.interpolate`${deployment.url}/.well-known/jwks.json`,
            algorithm: "ES256",
          },
        ],
      },
    } satisfies Parameters<typeof Convex.Functions>[1];
    // `alchemy dev` pushes the functions at each save, and Vite serves the
    // site. A deploy also builds the site, uploads it and serves it from Convex.
    const backend = dev
      ? yield* Convex.Functions("Backend", app)
      : yield* Convex.Functions("Backend", { ...app, http: Site }).pipe(
          ConvexHosting.withVite({ htmlHandling: "drop-trailing-slash" }),
        );
    // The address is ready once the push is done.
    const url = Output.all(backend.url, deployment.siteUrl).pipe(
      Output.map(([, siteUrl]) => siteUrl),
    );

    const github = yield* GitHub.GitHubEnv;
    if (github?.pr) {
      // Retained: a closed pull request keeps the comment, as a record of what was deployed; the
      // preview's URL stops answering when the stage is destroyed.
      yield* GitHub.Comment("PreviewComment", {
        owner: github.owner,
        repository: github.repository,
        issueNumber: github.pr,
        body: Output.interpolate`Preview \`${stage}\`: ${url}`,
      }).pipe(RemovalPolicy.retain());
    }
    // `convexUrl` is VITE_CONVEX_URL of a local Vite.
    return { url, convexUrl: deployment.url };
  }),
);
