import {
  useHydrated,
  useNavigate,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import { ChevronDown, Link, RotateCcw, Swords, Undo2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import {
  applyMove,
  boardToString,
  createInitialGameState,
  getAllMovesForCell,
} from "../../lib/chessmerge";
import type {
  GameState,
  Move,
  Piece,
  PieceColor,
  Position,
} from "../../lib/chessmerge";
import { ChessBoard, boardFitClass } from "./ChessBoard";
import {
  computerLevels,
  defaultComputerLevel,
  minimumComputerWaitMs,
} from "./computerLevel";
import type { ComputerLevel, ComputerRequest } from "./computerLevel";
import {
  formatSandboxPosition,
  isDefaultSandboxPosition,
  parseEditableSandboxPosition,
  parseSandboxBoard,
  parseSandboxPosition,
  serializeSandboxPosition,
} from "./sandboxPosition";
import type { SandboxPositionResult } from "./sandboxPosition";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";

type PieceSelectionMode = "both" | "first" | "second";
type TextEditorState =
  | { kind: "synced" }
  | { kind: "editing"; value: string; error: string | null };

interface SandboxSession {
  setup: GameState;
  position: GameState;
  /** Each move played, with the position it was played from. */
  history: { position: GameState; move: Move }[];
}

/**
 * The setup and the moves played from it. The page keeps them in the browser's
 * history entry, so a reload restores Undo and Reset. A link someone else
 * opens has no entry state and starts from the position in its address.
 */
type SavedSandboxSession = { setup: string; moves: Move[] };

declare module "@tanstack/react-router" {
  interface HistoryState {
    sandbox?: SavedSandboxSession;
  }
}

function saveSession(session: SandboxSession): SavedSandboxSession {
  return {
    setup: serializeSandboxPosition(session.setup),
    moves: session.history.map(({ move }) => move),
  };
}

/** Null when the saved moves do not lead to the position in the address. */
function restoreSession(
  saved: SavedSandboxSession | undefined,
  shown: GameState,
): SandboxSession | null {
  if (!saved) {
    return null;
  }

  try {
    const setup = parseSandboxPosition(saved.setup);
    if (setup.kind === "invalid") {
      return null;
    }

    const history: SandboxSession["history"] = [];
    let position = setup.gameState;
    for (const move of saved.moves) {
      history.push({ position, move });
      position = applyMove(position, move);
    }

    return serializeSandboxPosition(position) ===
      serializeSandboxPosition(shown)
      ? { setup: setup.gameState, position, history }
      : null;
  } catch {
    // The entry state came from an older version of the page.
    return null;
  }
}

const defaultPosition = createInitialGameState();
const computerChoices: { color: PieceColor | undefined; label: string }[] = [
  { color: "b", label: "Black" },
  { color: "w", label: "White" },
  { color: undefined, label: "Off" },
];
const syncedTextEditor = { kind: "synced" } satisfies TextEditorState;

export function LocalPracticePage() {
  const serializedPosition = useSearch({
    from: "/",
    select: (search) => search.gameState,
  });
  const computer = useSearch({
    from: "/",
    select: ({ computer = "b" }) => (computer === "off" ? undefined : computer),
  });
  const level = useSearch({
    from: "/",
    select: (search) => search.level ?? defaultComputerLevel,
  });
  // The server renders this page without the browser's history entry. The
  // saved session is read after hydration, and the key then starts the
  // session view again with it.
  const isHydrated = useHydrated();
  const savedSession = useRouterState({
    select: (state) => state.location.state.sandbox,
  });
  const parsedPosition = useMemo<SandboxPositionResult>(
    () =>
      serializedPosition
        ? parseSandboxPosition(serializedPosition)
        : { kind: "valid", gameState: defaultPosition },
    [serializedPosition],
  );
  const setup =
    parsedPosition.kind === "valid"
      ? parsedPosition.gameState
      : defaultPosition;
  const invalidLinkMessage =
    parsedPosition.kind === "invalid"
      ? `This link is invalid. ${parsedPosition.message} The starting board was loaded.`
      : null;

  return (
    <SandboxSessionView
      key={isHydrated ? "browser" : "server"}
      computer={computer}
      level={level}
      initialSetup={setup}
      savedSession={isHydrated ? savedSession : undefined}
      invalidLinkMessage={invalidLinkMessage}
    />
  );
}

function SandboxSessionView({
  computer,
  level,
  initialSetup,
  savedSession,
  invalidLinkMessage,
}: {
  /** The color the computer plays, or undefined when people play both sides. */
  computer: PieceColor | undefined;
  level: ComputerLevel;
  initialSetup: GameState;
  /** Read once, when the page opens. */
  savedSession: SavedSandboxSession | undefined;
  invalidLinkMessage: string | null;
}) {
  const navigate = useNavigate({ from: "/" });
  const [session, setSession] = useState<SandboxSession>(
    () =>
      restoreSession(savedSession, initialSetup) ?? {
        setup: initialSetup,
        position: initialSetup,
        history: [],
      },
  );
  const [selectedSquare, setSelectedSquare] = useState<Position | null>(null);
  const [selectedPieceMode, setSelectedPieceMode] =
    useState<PieceSelectionMode>("both");
  const [needsPromotion, setNeedsPromotion] = useState<Move | null>(null);
  const [positionEditor, setPositionEditor] =
    useState<TextEditorState>(syncedTextEditor);
  const [boardEditor, setBoardEditor] =
    useState<TextEditorState>(syncedTextEditor);
  const [copyMessage, setCopyMessage] = useState<string | null>(null);

  function clearInteraction() {
    setSelectedSquare(null);
    setSelectedPieceMode("both");
    setNeedsPromotion(null);
  }

  function setSelectedSquareWithMode(square: Position | null) {
    setSelectedSquare(square);
    setSelectedPieceMode("both");
  }

  const validMoves = useMemo(() => {
    if (!selectedSquare) {
      return [];
    }

    const selectedCell =
      session.position.board[selectedSquare.row][selectedSquare.col];
    const allMoves = getAllMovesForCell(selectedSquare, session.position, {
      allowMissingKing: true,
    });

    if (selectedCell.length < 2) {
      return allMoves;
    }

    switch (selectedPieceMode) {
      case "both":
        return allMoves.filter((move) => move.piece.length === 2);
      case "first":
        return allMoves.filter(
          (move) =>
            move.piece.length === 1 && move.piece === selectedCell[0].pieceType,
        );
      case "second":
        return allMoves.filter(
          (move) =>
            move.piece.length === 1 && move.piece === selectedCell[1].pieceType,
        );
      default: {
        const _exhaustive: never = selectedPieceMode;
        return _exhaustive;
      }
    }
  }, [selectedPieceMode, selectedSquare, session.position]);

  function showSession(nextSession: SandboxSession) {
    setSession(nextSession);
    // The URL carries the shown position, so the address bar is always a
    // shareable link. Undo history stays local, and the page keeps its scroll.
    void navigate({
      replace: true,
      resetScroll: false,
      search: (previous) => ({
        ...previous,
        gameState: isDefaultSandboxPosition(nextSession.position)
          ? undefined
          : serializeSandboxPosition(nextSession.position),
      }),
      state: (previous) => ({
        ...previous,
        sandbox: saveSession(nextSession),
      }),
    });
  }

  function commitMove(move: Move) {
    showSession({
      ...session,
      position: applyMove(session.position, move),
      history: [...session.history, { position: session.position, move }],
    });
    setBoardEditor(syncedTextEditor);
    setPositionEditor(syncedTextEditor);
    clearInteraction();
  }

  const computerToMove = session.position.options.turn === computer;

  // The search runs in a worker so the page stays responsive while the
  // computer thinks. A new position or color ends the old search.
  useEffect(() => {
    if (!computerToMove) {
      return;
    }

    const worker = new Worker(new URL("./botWorker.ts", import.meta.url), {
      type: "module",
    });
    const startedAt = performance.now();
    let moveTimer: ReturnType<typeof setTimeout> | undefined;
    worker.onmessage = (event: MessageEvent<Move | null>) => {
      const move = event.data;
      if (move) {
        // An instant answer reads as part of the person's own move.
        const elapsed = performance.now() - startedAt;
        moveTimer = setTimeout(
          () => commitMove(move),
          Math.max(0, minimumComputerWaitMs - elapsed),
        );
      }
    };
    worker.postMessage({
      gameState: session.position,
      level,
    } satisfies ComputerRequest);
    return () => {
      worker.terminate();
      clearTimeout(moveTimer);
    };
    // commitMove only reads `session`, so this render's copy is current for as
    // long as this effect runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [computerToMove, level, session]);

  function chooseComputer(color: PieceColor | undefined) {
    clearInteraction();
    void navigate({
      replace: true,
      resetScroll: false,
      search: (previous) => ({ ...previous, computer: color ?? "off" }),
      state: (previous) => previous,
    });
  }

  function chooseLevel(nextLevel: ComputerLevel) {
    void navigate({
      replace: true,
      resetScroll: false,
      search: (previous) => ({
        ...previous,
        level: nextLevel === defaultComputerLevel ? undefined : nextLevel,
      }),
      state: (previous) => previous,
    });
  }

  function handleSquareClick(row: number, col: number) {
    setNeedsPromotion(null);

    if (selectedSquare) {
      const targetMove = validMoves.find(
        (move) => move.to.row === row && move.to.col === col,
      );

      if (targetMove) {
        if (targetMove.isPromotion) {
          setNeedsPromotion(targetMove);
          return;
        }

        commitMove(targetMove);
        return;
      }
    }

    const clickedCell = session.position.board[row][col];

    if (clickedCell[0]?.color === session.position.options.turn) {
      setSelectedSquareWithMode({ row, col });
      return;
    }

    setSelectedSquareWithMode(null);
  }

  function selectPromotion(piece: Piece) {
    if (!needsPromotion) {
      return;
    }

    commitMove({ ...needsPromotion, promotion: piece.pieceType });
  }

  function undo() {
    // Against the computer, undo goes back to the previous position where it
    // is your turn, so the computer does not answer again at once.
    let history = session.history;
    let previous = history[history.length - 1];
    if (previous?.position.options.turn === computer && history.length > 1) {
      history = history.slice(0, -1);
      previous = history[history.length - 1];
    }

    if (!previous) {
      return;
    }

    showSession({
      ...session,
      position: previous.position,
      history: history.slice(0, -1),
    });
    setBoardEditor(syncedTextEditor);
    setPositionEditor(syncedTextEditor);
    clearInteraction();
  }

  /** Starts again from the standard starting position, whatever the page opened with. */
  function reset() {
    showSession({
      setup: defaultPosition,
      position: defaultPosition,
      history: [],
    });
    setBoardEditor(syncedTextEditor);
    setPositionEditor(syncedTextEditor);
    clearInteraction();
  }

  function updateBoardFromText(value: string) {
    const parsedBoard = parseSandboxBoard(value, session.position);

    if (parsedBoard.kind === "invalid") {
      setBoardEditor({
        kind: "editing",
        value,
        error: parsedBoard.message,
      });
      return;
    }

    setBoardEditor({ kind: "editing", value, error: null });
    setPositionEditor(syncedTextEditor);
    showSession({
      setup: parsedBoard.gameState,
      position: parsedBoard.gameState,
      history: [],
    });
    clearInteraction();
  }

  function updatePositionFromText(value: string) {
    const parsedPosition = parseEditableSandboxPosition(value);

    if (parsedPosition.kind === "invalid") {
      setPositionEditor({
        kind: "editing",
        value,
        error: parsedPosition.message,
      });
      return;
    }

    setPositionEditor({ kind: "editing", value, error: null });
    setBoardEditor(syncedTextEditor);
    showSession({
      setup: parsedPosition.gameState,
      position: parsedPosition.gameState,
      history: [],
    });
    clearInteraction();
  }

  function finishBoardEditing() {
    setBoardEditor(syncedTextEditor);
  }

  function finishPositionEditing() {
    setPositionEditor(syncedTextEditor);
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopyMessage("Link copied.");
    } catch {
      setCopyMessage("Copy failed. Use the browser address bar.");
    }
  }

  const turnName = session.position.options.turn === "w" ? "White" : "Black";
  const boardText =
    boardEditor.kind === "editing"
      ? boardEditor.value
      : boardToString(session.position.board);
  const positionText =
    positionEditor.kind === "editing"
      ? positionEditor.value
      : formatSandboxPosition(session.position);
  const isAtStart = isDefaultSandboxPosition(session.position);

  return (
    <section
      aria-labelledby="sandbox-title"
      className="grid items-start gap-5 px-4 py-6 sm:px-6 lg:grid-cols-[minmax(0,1fr)_18rem] lg:grid-rows-[auto_1fr] lg:gap-x-6 lg:py-4"
    >
      <header className="flex flex-wrap items-end justify-between gap-3 lg:col-start-2 lg:row-start-1">
        <div>
          <h1
            id="sandbox-title"
            className="font-serif text-3xl font-semibold tracking-tight"
          >
            Play ChessMerge
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Chess where two of your own pieces can share a square.
          </p>
        </div>

        <div
          aria-live="polite"
          className="flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 font-mono text-sm shadow-xs"
          data-turn={session.position.options.turn}
        >
          <span
            aria-hidden="true"
            className={`size-3 rounded-full border ${
              session.position.options.turn === "w"
                ? "bg-white"
                : "border-slate-800 bg-slate-800"
            }`}
          />
          {turnName} to move
        </div>
      </header>

      <div
        className={`${boardFitClass} lg:col-start-1 lg:row-span-2 lg:row-start-1`}
      >
        <ChessBoard
          gameState={session.position}
          lastMove={session.history[session.history.length - 1]?.move}
          moveNumber={session.history.length}
          selectedSquare={selectedSquare}
          validMoves={validMoves.map((move) => move.to)}
          onSquareClick={handleSquareClick}
          onPieceSelectionChange={setSelectedPieceMode}
          flipped={computer === "w"}
          isMyTurn={!computerToMove}
          needsPromotion={needsPromotion?.to ?? null}
          setSelectedPromotion={selectPromotion}
        />
      </div>

      <div className="min-w-0 space-y-4 lg:col-start-2 lg:row-start-2">
        <aside className="rounded-xl border border-t-4 border-t-primary bg-card p-4 shadow-sm">
          {invalidLinkMessage && (
            <p
              className="mb-4 rounded-md bg-destructive/10 p-3 text-sm text-destructive"
              role="alert"
            >
              {invalidLinkMessage}
            </p>
          )}

          <div
            aria-labelledby="sandbox-computer"
            className="mb-4 grid grid-cols-3 gap-2"
            role="group"
          >
            <p id="sandbox-computer" className="col-span-3 text-sm font-medium">
              Computer plays
            </p>
            {computerChoices.map(({ color, label }) => (
              <Button
                key={label}
                type="button"
                aria-pressed={computer === color}
                variant={computer === color ? "default" : "outline"}
                onClick={() => chooseComputer(color)}
              >
                {label}
              </Button>
            ))}
          </div>

          {computer && (
            <div
              aria-labelledby="sandbox-level"
              className="mb-4 grid grid-cols-5 gap-2"
              role="group"
            >
              <p id="sandbox-level" className="col-span-5 text-sm font-medium">
                Level
              </p>
              {computerLevels.map((value) => (
                <Button
                  key={value}
                  type="button"
                  aria-pressed={level === value}
                  variant={level === value ? "default" : "outline"}
                  onClick={() => chooseLevel(value)}
                >
                  {value}
                </Button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={session.history.length === 0}
              onClick={undo}
            >
              <Undo2 aria-hidden="true" />
              Undo
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={isAtStart && session.history.length === 0}
              onClick={reset}
            >
              <RotateCcw aria-hidden="true" />
              Reset
            </Button>
            <Button
              className="col-span-2"
              type="button"
              variant="secondary"
              onClick={() => void copyLink()}
            >
              <Link aria-hidden="true" />
              Copy link
            </Button>
          </div>

          {copyMessage && (
            <p
              aria-live="polite"
              className="pt-2 text-sm text-muted-foreground"
            >
              {copyMessage}
            </p>
          )}

          <details className="group mt-2 border-t pt-2">
            <summary className="flex min-h-10 list-none items-center justify-between rounded-md px-1 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
              Advanced
              <ChevronDown
                aria-hidden="true"
                className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none"
              />
            </summary>

            <div className="space-y-3 pt-3">
              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor="sandbox-board">
                  Board text
                </label>
                <Textarea
                  id="sandbox-board"
                  aria-describedby="sandbox-board-note"
                  aria-invalid={
                    boardEditor.kind === "editing" && boardEditor.error
                      ? true
                      : undefined
                  }
                  autoCapitalize="off"
                  autoCorrect="off"
                  className="w-[26ch] max-w-full resize-none overflow-hidden whitespace-pre font-mono text-xs leading-relaxed"
                  rows={8}
                  spellCheck={false}
                  value={boardText}
                  wrap="off"
                  onBlur={finishBoardEditing}
                  onChange={(event) => updateBoardFromText(event.target.value)}
                />
                <p
                  id="sandbox-board-note"
                  className="text-xs text-muted-foreground"
                >
                  Use . for empty squares. Uppercase is White; lowercase is
                  Black. Join merged pieces, such as RN.
                </p>
                {boardEditor.kind === "editing" && boardEditor.error && (
                  <p className="text-sm text-destructive" role="alert">
                    {boardEditor.error}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor="sandbox-femn">
                  FEMN position
                </label>
                <Textarea
                  id="sandbox-femn"
                  aria-describedby="sandbox-femn-note"
                  aria-invalid={
                    positionEditor.kind === "editing" && positionEditor.error
                      ? true
                      : undefined
                  }
                  autoCapitalize="off"
                  autoCorrect="off"
                  className="min-h-24 resize-y font-mono text-xs leading-relaxed"
                  spellCheck={false}
                  value={positionText}
                  onBlur={finishPositionEditing}
                  onChange={(event) =>
                    updatePositionFromText(event.target.value)
                  }
                />
                <p
                  id="sandbox-femn-note"
                  className="text-xs text-muted-foreground"
                >
                  Edits update the board immediately. Invalid text resets on
                  blur.
                </p>
                {positionEditor.kind === "editing" && positionEditor.error && (
                  <p className="text-sm text-destructive" role="alert">
                    {positionEditor.error}
                  </p>
                )}
              </div>
            </div>
          </details>
        </aside>

        <div className="rounded-xl border bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium">Play a friend</p>
          <Button
            className="w-full"
            type="button"
            onClick={() => void navigate({ to: "/new" })}
          >
            <Swords aria-hidden="true" />
            Create challenge
          </Button>
        </div>
      </div>
    </section>
  );
}
