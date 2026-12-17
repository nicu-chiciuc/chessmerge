// Stage `prod` is the production deployment of the Convex project of this
// repository. Any other stage, such as `pr-42` for a pull request, is a
// preview deployment named after the stage, which `alchemy destroy` deletes.
// `ConvexHosting.withVite` builds the site and uploads it, and
// `Convex.Functions` pushes the code that serves it. Production keeps its
// environment variables, and a new preview gets the default ones of the project.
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
    providers: Layer.mergeAll(GitHub.providers(), Convex.providers()),
    state: withRunRecord(withPreviousDeployments(Cloudflare.state())),
  },
  Effect.gen(function* () {
    const { stage } = yield* Alchemy.Stack;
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
    const backend = yield* Convex.Functions("Backend", {
      deployment,
      rootDir: ".",
    }).pipe(ConvexHosting.withVite({ htmlHandling: "drop-trailing-slash" }));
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
    return { url };
  }),
);
