import * as Schema from "effect/Schema";

/** The backend refuses the call. The browser gets the reason as a typed error. */
export class Refused extends Schema.TaggedError<Refused>()("Refused", {
  message: Schema.String,
}) {}

export const refuse = (message: string) => new Refused({ message });
