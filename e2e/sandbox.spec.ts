import { expect, test, type Page } from "@playwright/test";

import { boardToString, stringToBoard } from "../lib/chessmerge";

const chosenSetup = "4k3/8/8/8/8/8/4P3/4K3 b - - 0 1";
const serializedChosenSetup = "4k3/8/8/8/8/8/4P3/4K3_b_-_-_0_1";
const serializedAfterKingMove = "8/4k3/8/8/8/8/4P3/4K3_w_-_-_1_1";
const serializedAfterWhiteMove =
  "rnbqkbnr/pppppppp/8/8/8/4P3/PPPP1PPP/RNBQKBNR_b_KQkq_-_1_1";
const serializedAfterBlackMove =
  "rnbqkbnr/pppp1ppp/4p3/8/8/4P3/PPPP1PPP/RNBQKBNR_w_KQkq_-_2_1";
const promotionSetup = "k7/4P3/8/8/8/8/8/4K3 w - - 0 1";
const mergedPieceSetup = "4k3/8/8/3R:N4/8/8/8/4K3 w - - 0 1";

test.describe("Sandbox", () => {
  test("opens on the home page with the computer as Black", async ({
    page,
  }) => {
    const browserErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") {
        browserErrors.push(message.text());
      }
    });
    page.on("pageerror", (error) => browserErrors.push(error.message));

    await page.goto("/rules");
    await page.getByRole("link", { name: "ChessMerge", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Play ChessMerge" }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("button[data-square]")).toHaveCount(64);
    await expect(
      page.getByRole("button", { name: "Black", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(browserErrors).toEqual([]);
  });

  test("keeps incomplete editable positions interactive", async ({ page }) => {
    const browserErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") {
        browserErrors.push(message.text());
      }
    });
    page.on("pageerror", (error) => browserErrors.push(error.message));

    await page.goto("/?computer=off");
    await expect(
      page.getByRole("heading", { name: "Play ChessMerge" }),
    ).toBeVisible({
      timeout: 15_000,
    });
    await page.getByText("Advanced", { exact: true }).click();
    await page.getByLabel("FEMN position").fill("q7/8 b - - 0 1");

    await square(page, "a8").click();
    await expect(square(page, "a7")).toHaveAttribute("data-legal-move", "true");
    await square(page, "a7").click();

    await expect(square(page, "a7")).toHaveAttribute(
      "aria-label",
      /black queen/i,
    );
    expect(browserErrors).toEqual([]);
  });

  test("keeps board text and the visual board in sync", async ({ page }) => {
    const editedBoard = [
      ". . . . k . . .",
      ". . . . . . . .",
      ". . . . . . . .",
      ". . . . . . . .",
      "RN . . . . . . .",
      ". . . . . . . .",
      ". . . . . . . .",
      ". . . . K . . .",
    ].join("\n");

    await page.goto("/?computer=off");
    await expect(
      page.getByRole("heading", { name: "Play ChessMerge" }),
    ).toBeVisible({
      timeout: 15_000,
    });
    await page.getByText("Advanced", { exact: true }).click();

    const boardText = page.getByLabel("Board text");

    await square(page, "e2").click();
    await square(page, "e3").click();
    await expect(boardText).toHaveValue(/\.  \.  \.  \.  P  \.  \.  \. /);
    await expect(page.getByLabel("FEMN position")).toHaveValue(
      / b KQkq - 1 1$/,
    );

    await boardText.fill(editedBoard);
    await expect(square(page, "a4")).toHaveAttribute(
      "aria-label",
      /white rook and white knight/i,
    );
    await expect(page.getByText("Black to move")).toBeVisible();
    await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
    await expect(page.getByLabel("FEMN position")).toHaveValue(
      "4k3/8/8/8/R:N7/8/8/4K3 b KQkq - 1 1",
    );

    const invalidBoard = editedBoard.replace("RN", "X");
    await boardText.fill(invalidBoard);
    await expect(page.getByRole("alert")).toHaveText(
      "The board contains an unknown piece. Use ., p, r, n, b, q, or k.",
    );
    await expect(square(page, "a4")).toHaveAttribute(
      "aria-label",
      /white rook and white knight/i,
    );
    await boardText.blur();
    await expect(boardText).toHaveValue(
      boardToString(stringToBoard(editedBoard)),
    );
    await expect(page.getByRole("alert")).toHaveCount(0);

    await square(page, "e8").click();
    await square(page, "e7").click();
    await expect(boardText).toHaveValue(/\.  \.  \.  \.  k  \.  \.  \. /);
    await expect(page.getByRole("alert")).toHaveCount(0);

    await page.setViewportSize({ width: 320, height: 800 });
    await expect
      .poll(() =>
        page.evaluate(() => ({
          innerWidth: window.innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
        })),
      )
      .toEqual({ innerWidth: 320, scrollWidth: 320 });
  });

  test("plays both turns, undoes, and resets with the position in the URL", async ({
    page,
  }) => {
    const browserErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") {
        browserErrors.push(message.text());
      }
    });
    page.on("pageerror", (error) => browserErrors.push(error.message));

    await page.goto("/?computer=off");

    await expect(
      page.getByRole("heading", { name: "Play ChessMerge" }),
    ).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.locator("button[data-square]")).toHaveCount(64);
    await expect(square(page, "e2")).toHaveAttribute(
      "aria-label",
      /e2, white pawn/i,
    );
    await expect(page.getByText("White to move")).toBeVisible();
    expect(gameStateParam(page)).toBeNull();

    await square(page, "e2").click();
    await expect(square(page, "e3")).toHaveAttribute("data-legal-move", "true");
    await square(page, "e3").click();
    await expect(page.getByText("Black to move")).toBeVisible();
    await expect
      .poll(() => gameStateParam(page))
      .toBe(serializedAfterWhiteMove);

    await square(page, "e7").click();
    await square(page, "e6").click();
    await expect(page.getByText("White to move")).toBeVisible();
    await expect
      .poll(() => gameStateParam(page))
      .toBe(serializedAfterBlackMove);
    await expect(square(page, "e7")).toHaveAttribute("data-last-move", "from");
    await expect(square(page, "e6")).toHaveAttribute("data-last-move", "to");

    // A reload keeps the moves, so Undo and Reset stay available.
    await page.reload();
    await expect(square(page, "e6")).toHaveAttribute("data-last-move", "to");

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByText("Black to move")).toBeVisible();
    await expect(square(page, "e2")).toHaveAttribute("data-last-move", "from");
    await expect(square(page, "e3")).toHaveAttribute("data-last-move", "to");
    await expect(square(page, "e7")).toHaveAttribute(
      "aria-label",
      /black pawn/i,
    );
    await expect
      .poll(() => gameStateParam(page))
      .toBe(serializedAfterWhiteMove);

    await page.getByRole("button", { name: "Reset" }).click();
    await expect(page.getByText("White to move")).toBeVisible();
    await expect(square(page, "e2")).toHaveAttribute(
      "aria-label",
      /white pawn/i,
    );
    await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
    await expect.poll(() => gameStateParam(page)).toBeNull();
    await expect(page.locator("[data-last-move]")).toHaveCount(0);
    expect(browserErrors).toEqual([]);
  });

  test("lets the computer answer, and undo returns to your turn", async ({
    page,
  }) => {
    const browserErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") {
        browserErrors.push(message.text());
      }
    });
    page.on("pageerror", (error) => browserErrors.push(error.message));

    await page.goto("/?computer=off");
    await expect(
      page.getByRole("heading", { name: "Play ChessMerge" }),
    ).toBeVisible({
      timeout: 15_000,
    });
    // Repeat the click until the page is ready to handle it.
    await expect(async () => {
      await page.getByRole("button", { name: "Black", exact: true }).click();
      expect(new URL(page.url()).searchParams.get("computer")).toBe("b");
    }).toPass();

    await page.getByRole("button", { name: "5", exact: true }).click();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("level"))
      .toBe("5");

    await square(page, "e2").click();
    await expect(square(page, "e3")).toHaveAttribute("data-legal-move", "true");
    await square(page, "e3").click();
    await expect(page.getByText("White to move")).toBeVisible({
      timeout: 15_000,
    });
    expect(gameStateParam(page)).not.toBe(serializedAfterWhiteMove);

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByText("White to move")).toBeVisible();
    await expect.poll(() => gameStateParam(page)).toBeNull();
    expect(browserErrors).toEqual([]);
  });

  test("copies a link that opens the current position", async ({
    context,
    page,
  }) => {
    await page.goto("/?computer=off");
    await expect(
      page.getByRole("heading", { name: "Play ChessMerge" }),
    ).toBeVisible({
      timeout: 15_000,
    });

    await page.getByText("Advanced", { exact: true }).click();
    const femnPosition = page.getByLabel("FEMN position");
    await femnPosition.fill(chosenSetup);

    await expect(page.getByText("Black to move")).toBeVisible();
    await expect(square(page, "e8")).toHaveAttribute(
      "aria-label",
      /black king/i,
    );
    await expect(page.getByLabel("Board text")).toHaveValue(
      /\.  \.  \.  \.  P  \.  \.  \. /,
    );
    await expect.poll(() => gameStateParam(page)).toBe(serializedChosenSetup);
    await expect(
      page.getByRole("button", { name: "Use current board" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Apply position" }),
    ).toHaveCount(0);

    await femnPosition.fill("not a position");
    await expect(page.getByRole("alert")).toHaveText(
      "Enter a full FEMN position with a board, turn, castling rights, and move counts.",
    );
    await femnPosition.blur();
    await expect(femnPosition).toHaveValue(chosenSetup);
    await expect(page.getByRole("alert")).toHaveCount(0);

    await square(page, "e8").click();
    await square(page, "e7").click();
    await expect(page.getByText("White to move")).toBeVisible();
    await expect.poll(() => gameStateParam(page)).toBe(serializedAfterKingMove);
    // The address shows the position as written, without percent codes.
    expect(page.url()).toContain(`gameState=${serializedAfterKingMove}`);

    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("button", { name: "Copy link" }).click();
    await expect(page.getByText("Link copied.")).toBeVisible();
    const copiedLink = await page.evaluate(() =>
      navigator.clipboard.readText(),
    );
    expect(copiedLink).toBe(page.url());

    const sharedPage = await context.newPage();
    await sharedPage.goto(copiedLink);
    await expect(sharedPage.getByText("White to move")).toBeVisible({
      timeout: 15_000,
    });
    await expect(square(sharedPage, "e7")).toHaveAttribute(
      "aria-label",
      /black king/i,
    );
    await expect(square(sharedPage, "e2")).toHaveAttribute(
      "aria-label",
      /white pawn/i,
    );
    await expect(
      sharedPage.getByRole("button", { name: "Undo" }),
    ).toBeDisabled();

    // Reset gives the standard starting position, also from a shared link.
    await expect(async () => {
      await sharedPage.getByRole("button", { name: "Reset" }).click();
      await expect(square(sharedPage, "e8")).toHaveAttribute(
        "aria-label",
        /black king/i,
        { timeout: 1_000 },
      );
    }).toPass();
    await expect.poll(() => gameStateParam(sharedPage)).toBeNull();
  });

  test("focuses the promotion choice and locks the board", async ({ page }) => {
    await page.goto("/?computer=off");
    await expect(
      page.getByRole("heading", { name: "Play ChessMerge" }),
    ).toBeVisible({
      timeout: 15_000,
    });

    await page.getByText("Advanced", { exact: true }).click();
    await page.getByLabel("FEMN position").fill(promotionSetup);
    await square(page, "e7").click();
    await square(page, "e8").click();

    const queenChoice = page.getByRole("button", { name: "Promote to queen" });
    await expect(queenChoice).toBeFocused();
    await expect(page.locator("button[data-square]:disabled")).toHaveCount(64);

    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("dialog", { name: "Choose a promotion piece" }),
    ).toHaveCount(0);
    await expect(square(page, "e8")).toHaveAttribute(
      "aria-label",
      /white queen/i,
    );
    await expect(square(page, "e8")).toBeFocused();
    await expect(square(page, "a8")).toBeEnabled();
    await expect(page.getByText("Black to move")).toBeVisible();
  });

  test("drags single pieces but requires controls for merged pieces", async ({
    page,
  }) => {
    await page.goto("/?computer=off");
    await expect(
      page.getByRole("heading", { name: "Play ChessMerge" }),
    ).toBeVisible({
      timeout: 15_000,
    });

    await page.getByText("Advanced", { exact: true }).click();
    await page.getByLabel("FEMN position").fill(mergedPieceSetup);

    const whiteKing = square(page, "e1").locator('[draggable="true"]');
    await expect(whiteKing).toHaveCount(1);
    await whiteKing.dragTo(square(page, "e2"));
    await expect(square(page, "e2")).toHaveAttribute(
      "aria-label",
      /white king/i,
    );

    await page.getByRole("button", { name: "Undo" }).click();

    const mergedSquare = square(page, "d5");
    await expect(mergedSquare.locator('[draggable="true"]')).toHaveCount(0);
    await expect(mergedSquare.locator('img[draggable="false"]')).toHaveCount(2);

    await mergedSquare.click();
    await expect(
      page.getByRole("button", { name: "Move only the white rook" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Move only the white knight" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "Move both the white rook and white knight",
      }),
    ).toBeVisible();

    await page
      .getByRole("button", { name: "Move only the white knight" })
      .click();
    await expect(square(page, "f6")).toHaveAttribute("data-legal-move", "true");
    await square(page, "f6").click();
    await expect(square(page, "d5")).toHaveAttribute(
      "aria-label",
      /white rook/i,
    );
    await expect(square(page, "f6")).toHaveAttribute(
      "aria-label",
      /white knight/i,
    );
  });
});

function square(page: Page, name: string) {
  return page.locator(`button[data-square="${name}"]`);
}

function gameStateParam(page: Page) {
  return new URL(page.url()).searchParams.get("gameState");
}
