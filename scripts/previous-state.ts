import { type PersistedState, State, type StateService } from "alchemy/State";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

// `@samebase/alchemy-convex` saved the Convex deployment name as `name`.
// `@alchemy.run/convex` looks the deployment up by `deploymentName`. Reading
// the old record in the new shape keeps `prod` on its database. The first
// deploy of `prod` saves the new shape; remove this file after it.
function readDeployment(row: PersistedState | undefined) {
  if (row?.kind === "action" || row?.resourceType !== "Convex.Deployment")
    return row;
  const { attr } = row;
  if (!attr || "deploymentName" in attr || typeof attr["name"] !== "string")
    return row;
  return {
    ...row,
    attr: {
      ...attr,
      deploymentName: attr["name"],
      deletionProtection: attr["type"] === "prod",
    },
  };
}

export const withPreviousDeployments = <E, R>(
  store: Layer.Layer<State, E, R>,
) =>
  Layer.effect(
    State,
    Effect.map(State, (open) =>
      Effect.map(
        open,
        (service): StateService => ({
          ...service,
          get: (request) =>
            service.get(request).pipe(Effect.map(readDeployment)),
        }),
      ),
    ),
  ).pipe(Layer.provide(store));
