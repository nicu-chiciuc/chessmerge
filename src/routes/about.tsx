import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/about")({
  head: () => ({
    meta: [
      { title: "About | ChessMerge" },
      {
        name: "description",
        content:
          "What ChessMerge is, the credit for the piece images, and the source code.",
      },
    ],
  }),
  component: AboutPage,
});

function AboutPage() {
  return (
    <div className="mx-auto w-full max-w-5xl px-3 py-6 sm:px-6 sm:py-10">
      <header className="rounded-xl border bg-card p-5 shadow-sm sm:p-8">
        <Button asChild size="sm" variant="outline">
          <Link to="/">
            <ArrowLeft aria-hidden="true" />
            Lobby
          </Link>
        </Button>
        <h1 className="mt-6 font-serif text-[clamp(2.5rem,8vw,4.75rem)] leading-none tracking-tight">
          About ChessMerge
        </h1>
        <p className="mt-4 max-w-3xl text-sm leading-6 text-muted-foreground sm:text-base">
          ChessMerge is chess where two of your own pieces can share a square.
          The pair can move as one with the movement of either piece, or split
          again.
        </p>
      </header>

      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <section className="rounded-xl border bg-card p-5 shadow-sm sm:p-7">
          <h2 className="font-serif text-3xl tracking-tight">Pieces</h2>
          <p className="mt-4 text-sm leading-6 text-muted-foreground sm:text-base">
            Pieces adapted from{" "}
            <a
              href="https://commons.wikimedia.org/wiki/Template:SVG_chess_pieces"
              className="underline"
            >
              Cburnett and contributors
            </a>
            {", "}
            <a
              href="https://creativecommons.org/licenses/by-sa/3.0/"
              rel="license"
              className="underline"
            >
              CC BY-SA 3.0
            </a>
            .
          </p>
        </section>

        <section className="rounded-xl border bg-card p-5 shadow-sm sm:p-7">
          <h2 className="font-serif text-3xl tracking-tight">Source code</h2>
          <p className="mt-4 text-sm leading-6 text-muted-foreground sm:text-base">
            <a
              href="https://github.com/nicu-chiciuc/chessmerge"
              className="underline [overflow-wrap:anywhere]"
            >
              github.com/nicu-chiciuc/chessmerge
            </a>
          </p>
        </section>
      </div>
    </div>
  );
}
