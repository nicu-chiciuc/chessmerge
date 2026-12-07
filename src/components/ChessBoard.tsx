import {
  getAllMovesForCell,
  hasKing,
  isInCheck,
  mapToName,
} from "../../lib/chessmerge";
import type {
  GameState,
  Position,
  Piece,
  PieceType,
} from "../../lib/chessmerge";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { TriangleAlert } from "lucide-react";

// Import all chess piece SVGs
import whiteKingSvg from "../pieces/Chess_klt45.svg";
import whiteQueenSvg from "../pieces/Chess_qlt45.svg";
import whiteRookSvg from "../pieces/Chess_rlt45.svg";
import whiteBishopSvg from "../pieces/Chess_blt45.svg";
import whiteKnightSvg from "../pieces/Chess_nlt45.svg";
import whitePawnSvg from "../pieces/Chess_plt45.svg";
import blackKingSvg from "../pieces/Chess_kdt45.svg";
import blackQueenSvg from "../pieces/Chess_qdt45.svg";
import blackRookSvg from "../pieces/Chess_rdt45.svg";
import blackBishopSvg from "../pieces/Chess_bdt45.svg";
import blackKnightSvg from "../pieces/Chess_ndt45.svg";
import blackPawnSvg from "../pieces/Chess_pdt45.svg";
import { Button } from "./ui/button";

const files = ["a", "b", "c", "d", "e", "f", "g", "h"];
const ranks = ["8", "7", "6", "5", "4", "3", "2", "1"];
const promotionPieceTypes = ["q", "r", "b", "n"] satisfies PieceType[];

/** `piece` has two letters when both pieces of a square moved. */
interface LastMove {
  from: Position;
  to: Position;
  piece: string;
}

const slideDurationMs = 200;

interface ChessBoardProps {
  gameState: GameState;
  lastMove?: LastMove | null;
  /** How many moves the position is from its start. An undo lowers it, and then no piece slides. */
  moveNumber?: number;
  selectedSquare: Position | null;
  validMoves: Position[];
  onSquareClick: (row: number, col: number) => void;
  onPieceSelectionChange?: (mode: "both" | "first" | "second") => void;
  flipped?: boolean;
  isMyTurn?: boolean;
  needsPromotion: Position | null;
  setSelectedPromotion: (piece: Piece) => void;
  readOnly?: boolean;
  checkNotice?: "visible" | "hidden" | "none";
}

const getPieceSvg = (piece: Piece) => {
  const pieceMap = {
    w: {
      k: whiteKingSvg,
      q: whiteQueenSvg,
      r: whiteRookSvg,
      b: whiteBishopSvg,
      n: whiteKnightSvg,
      p: whitePawnSvg,
    },
    b: {
      k: blackKingSvg,
      q: blackQueenSvg,
      r: blackRookSvg,
      b: blackBishopSvg,
      n: blackKnightSvg,
      p: blackPawnSvg,
    },
  };
  return pieceMap[piece.color][piece.pieceType];
};

/**
 * The width of the box that holds a board. On large screens the height of the
 * window limits it: 12rem is the page header, the space above the board, and
 * the rows above and below the squares.
 */
export const boardFitClass =
  "mx-auto w-full min-w-0 max-w-3xl lg:max-w-[min(48rem,max(20rem,calc(100dvh-12rem)))]";

export function ChessBoard({
  gameState,
  lastMove = null,
  moveNumber = 0,
  selectedSquare,
  validMoves,
  onSquareClick,
  onPieceSelectionChange,
  flipped = false,
  isMyTurn = false,
  needsPromotion,
  setSelectedPromotion,
  readOnly = false,
  checkNotice = "visible",
}: ChessBoardProps) {
  const {
    board,
    options: { turn: currentTurn },
  } = gameState;
  const checkNoticeId = useId();
  const checkState = useMemo(() => {
    if (
      !hasKing(gameState, gameState.options.turn) ||
      !isInCheck(gameState, gameState.options.turn)
    )
      return null;

    const canRespond = gameState.board.some((row, rowIndex) =>
      row.some(
        (cell, col) =>
          cell[0]?.color === gameState.options.turn &&
          getAllMovesForCell({ row: rowIndex, col }, gameState).length > 0,
      ),
    );

    return canRespond ? "check" : "checkmate";
  }, [gameState]);
  const canInteract = !readOnly && isMyTurn && checkState !== "checkmate";
  const [draggedFrom, setDraggedFrom] = useState<Position | null>(null);
  const [dragOverSquare, setDragOverSquare] = useState<Position | null>(null);
  const [selectedPieceMode, setSelectedPieceMode] = useState<
    "both" | "first" | "second"
  >("both");
  const boardElementRef = useRef<HTMLDivElement>(null);
  const firstPromotionChoiceRef = useRef<HTMLButtonElement>(null);
  const promotionDestinationRef = useRef<Position | null>(null);
  const shownMoveRef = useRef<{ key: string | null; number: number } | null>(
    null,
  );
  const droppedRef = useRef(false);

  // The piece of a new last move slides from its old square. This also runs
  // when the page opens with a last move.
  useLayoutEffect(() => {
    const key = lastMove
      ? [
          lastMove.from.row,
          lastMove.from.col,
          lastMove.to.row,
          lastMove.to.col,
        ].join()
      : null;
    const shown = shownMoveRef.current;
    shownMoveRef.current = { key, number: moveNumber };

    if (
      !lastMove ||
      (shown && (shown.key === key || moveNumber < shown.number))
    )
      return;

    // A dragged piece is already on its square.
    const dropped = droppedRef.current;
    droppedRef.current = false;
    const boardElement = boardElementRef.current;
    if (
      dropped ||
      !boardElement ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;

    for (const slide of getSlides(board, lastMove)) {
      const squareElement = boardElement.querySelector<HTMLElement>(
        `[data-square="${files[slide.to.col]}${ranks[slide.to.row]}"]`,
      );
      const pieceElement = squareElement?.querySelector<HTMLElement>(
        `[data-piece="${slide.part}"]`,
      );
      if (!squareElement || !pieceElement) continue;

      const squareSize = squareElement.getBoundingClientRect().width;
      const direction = flipped ? -1 : 1;
      const x = (slide.from.col - slide.to.col) * squareSize * direction;
      const y = (slide.from.row - slide.to.row) * squareSize * direction;
      const timing = { duration: slideDurationMs, easing: "ease-out" };
      pieceElement.animate(
        [{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }],
        timing,
      );
      // The piece stays above the squares that it passes.
      squareElement.animate([{ zIndex: 40 }, { zIndex: 40 }], timing);
    }
  }, [board, flipped, lastMove, moveNumber]);

  useEffect(() => {
    if (needsPromotion) {
      firstPromotionChoiceRef.current?.focus();
      return;
    }

    const destination = promotionDestinationRef.current;
    promotionDestinationRef.current = null;

    if (destination) {
      const square = `${files[destination.col]}${ranks[destination.row]}`;
      boardElementRef.current
        ?.querySelector<HTMLButtonElement>(`button[data-square="${square}"]`)
        ?.focus();
    }
  }, [needsPromotion]);

  // Get the selected cell and its pieces
  const selectedCell = selectedSquare
    ? board[selectedSquare.row][selectedSquare.col]
    : null;
  const hasTwoPieces = selectedCell && selectedCell.length === 2;
  const turnName = currentTurn === "w" ? "White" : "Black";
  const checkTitle =
    checkState === "checkmate"
      ? `Checkmate. ${currentTurn === "w" ? "Black" : "White"} wins.`
      : canInteract
        ? "Your king is in check"
        : `${turnName} is in check`;
  let checkGuidance: string | null = null;
  if (
    checkState === "check" &&
    canInteract &&
    selectedCell?.length &&
    validMoves.length === 0
  ) {
    const canSplitToResolveCheck =
      hasTwoPieces &&
      selectedPieceMode === "both" &&
      selectedSquare !== null &&
      getAllMovesForCell(selectedSquare, gameState).length > 0;
    checkGuidance = canSplitToResolveCheck
      ? "These pieces can't move together. Try moving just one."
      : hasTwoPieces && selectedPieceMode === "both"
        ? "These pieces can't resolve check. Choose another piece."
        : "This piece can't resolve check. Choose another piece.";
  }

  // Reset piece selection mode when square changes
  const resetPieceMode = () => {
    setSelectedPieceMode("both");
    onPieceSelectionChange?.("both");
  };

  const handlePieceSelectionChange = (mode: "both" | "first" | "second") => {
    setSelectedPieceMode(mode);
    onPieceSelectionChange?.(mode);
  };

  const handleSquareClick = (row: number, col: number) => {
    if (!canInteract) return;
    droppedRef.current = false;

    // Reset piece mode when selecting a different square
    if (
      !selectedSquare ||
      selectedSquare.row !== row ||
      selectedSquare.col !== col
    ) {
      resetPieceMode();
    }
    onSquareClick(row, col);
  };

  const handleDragStart = (e: React.DragEvent, row: number, col: number) => {
    const piece = board[row][col][0];
    if (!piece || !canInteract || piece.color !== currentTurn) {
      e.preventDefault();
      return;
    }

    setDraggedFrom({ row, col });

    // Create a custom drag image using SVG
    const dragImage = document.createElement("div");
    dragImage.className = "w-8 h-8 flex items-center justify-center";

    const img = document.createElement("img");

    img.src = getPieceSvg(piece);
    img.className = "w-8 h-8 object-contain";
    dragImage.appendChild(img);

    dragImage.style.position = "absolute";
    dragImage.style.top = "-1000px";
    document.body.appendChild(dragImage);

    e.dataTransfer.setDragImage(dragImage, 16, 16);
    e.dataTransfer.effectAllowed = "move";

    // Clean up drag image after a short delay
    setTimeout(() => {
      if (document.body.contains(dragImage)) {
        document.body.removeChild(dragImage);
      }
    }, 0);

    // Auto-select the piece being dragged
    onSquareClick(row, col);
  };

  const handleDragEnd = () => {
    setDraggedFrom(null);
    setDragOverSquare(null);
  };

  const handleDragOver = (e: React.DragEvent, row: number, col: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDragOverSquare({ row, col });
  };

  const handleDragLeave = () => {
    setDragOverSquare(null);
  };

  const handleDrop = (e: React.DragEvent, row: number, col: number) => {
    e.preventDefault();
    setDragOverSquare(null);

    if (draggedFrom) {
      droppedRef.current = true;
      // Trigger the move by clicking on the target square
      onSquareClick(row, col);
    }

    setDraggedFrom(null);
  };

  const renderSquare = (row: number, col: number) => {
    const cell = board[row][col];
    const square = `${files[col]}${ranks[row]}`;

    const isLight = (row + col) % 2 === 0;
    const isSelected =
      selectedSquare?.row === row && selectedSquare?.col === col;
    const isValidMove = validMoves.some(
      (move) => move.row === row && move.col === col,
    );
    const isKingInCheck =
      checkState !== null &&
      cell.some(
        (piece) => piece.pieceType === "k" && piece.color === currentTurn,
      );
    const lastMoveRole =
      lastMove?.from.row === row && lastMove.from.col === col
        ? "from"
        : lastMove?.to.row === row && lastMove.to.col === col
          ? "to"
          : null;
    const coordinateColor = isKingInCheck
      ? "text-red-900"
      : lastMoveRole !== null || isLight
        ? "text-amber-800"
        : "text-amber-100";

    const isDraggedSquare =
      draggedFrom?.row === row && draggedFrom?.col === col;
    const isDragOver =
      dragOverSquare?.row === row && dragOverSquare?.col === col;

    let squareClass = `
      aspect-square min-w-0 flex items-center justify-center cursor-pointer relative border-0 p-0
      ${isKingInCheck ? "bg-red-300" : lastMoveRole ? "bg-yellow-300" : isLight ? "bg-amber-100" : "bg-amber-800"}
      ${isSelected ? "ring-2 sm:ring-4 ring-blue-500 z-20" : ""}
      ${isDraggedSquare ? "opacity-50" : ""}
      ${isDragOver && !isKingInCheck ? "bg-blue-200" : ""}
      hover:brightness-110 transition-[filter,opacity,background-color]
      focus-visible:z-30 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary
      disabled:cursor-not-allowed disabled:hover:brightness-100
      motion-reduce:transition-none
    `;

    // Highlight cells that can be unmerged (have 2 pieces)
    if (
      cell.length === 2 &&
      cell[0].color === currentTurn &&
      canInteract &&
      !isSelected
    ) {
      squareClass += " ring-2 ring-orange-300 z-10";
    }

    const canDragPiece =
      cell.length === 1 &&
      !needsPromotion &&
      cell[0].color === currentTurn &&
      canInteract;

    return (
      <button
        key={`${row}-${col}`}
        type="button"
        disabled={!canInteract || needsPromotion !== null}
        aria-label={getSquareLabel(
          square,
          cell,
          isSelected,
          isValidMove,
          lastMoveRole,
          isKingInCheck,
        )}
        aria-pressed={isSelected}
        data-check={isKingInCheck ? "true" : undefined}
        data-last-move={lastMoveRole ?? undefined}
        data-legal-move={isValidMove ? "true" : undefined}
        data-square={square}
        className={squareClass}
        onClick={() => handleSquareClick(row, col)}
        onContextMenu={(e) => {
          e.preventDefault();
        }}
        onDragOver={(e) => handleDragOver(e, row, col)}
        onDragLeave={handleDragLeave}
        onDrop={(e) => handleDrop(e, row, col)}
      >
        {isKingInCheck && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 border-2 border-red-700 sm:border-4"
          />
        )}
        {cell.length > 0 && (
          <ChessPieceCell
            pieces={cell}
            canDrag={canDragPiece}
            onDragStart={(e) => handleDragStart(e, row, col)}
            onDragEnd={handleDragEnd}
            selectedPieceMode={isSelected ? selectedPieceMode : "both"}
          />
        )}

        {/* Coordinate labels */}
        {col === 0 && (
          <span
            aria-hidden="true"
            className={`absolute left-[5%] top-[5%] text-[0.6em] sm:text-[0.7em] font-bold ${coordinateColor}`}
          >
            {ranks[row]}
          </span>
        )}
        {row === 7 && (
          <span
            aria-hidden="true"
            className={`absolute right-[5%] bottom-[5%] text-[0.6em] sm:text-[0.7em] font-bold ${coordinateColor}`}
          >
            {files[col]}
          </span>
        )}

        {/* Move indicators */}
        {isValidMove && cell.length === 0 && (
          <div
            aria-hidden="true"
            className="absolute inset-[10%] rounded-full border-[0.2em] border-green-500 pointer-events-none"
          />
        )}
        {isValidMove && cell.length > 0 && (
          <div
            aria-hidden="true"
            className="absolute inset-0 rounded border-[0.3em] border-green-500 pointer-events-none"
          />
        )}
      </button>
    );
  };

  return (
    <div className="flex flex-col items-center justify-center w-full ">
      {checkNotice !== "none" && (
        <div
          id={checkNoticeId}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="mb-2 h-14 w-full sm:h-10"
        >
          {checkNotice === "visible" && checkState !== null && (
            <div className="flex h-full items-center gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-900">
              <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
              <p
                className={checkGuidance ? "min-w-0" : "min-w-0 font-semibold"}
              >
                {checkGuidance ?? checkTitle}
              </p>
            </div>
          )}
        </div>
      )}
      <div
        ref={boardElementRef}
        aria-label={readOnly ? "Chess board, read only" : "Chess board"}
        aria-describedby={
          checkNotice === "visible" && checkState !== null
            ? checkNoticeId
            : undefined
        }
        className="chessBoard grid aspect-square grid-cols-8 border-gray-800 w-full relative"
        role="group"
      >
        {needsPromotion && (
          <div
            aria-label="Choose a promotion piece"
            role="dialog"
            className="absolute inset-0 z-100 flex flex-col bg-blue-400 w-1/8 h-4/8 rounded-2xl overflow-hidden cursor-pointer"
            style={{
              marginLeft: `calc(100% / 8 * ${
                flipped ? 7 - needsPromotion.col : needsPromotion.col
              })`,
            }}
          >
            {promotionPieceTypes.map((pieceType, index) => {
              const piece: Piece = { color: currentTurn, pieceType };

              return (
                <button
                  key={pieceType}
                  ref={index === 0 ? firstPromotionChoiceRef : undefined}
                  type="button"
                  aria-label={`Promote to ${mapToName(pieceType).toLowerCase()}`}
                  className="w-full h-1/4 hover:bg-blue-300"
                  onClick={() => {
                    promotionDestinationRef.current = needsPromotion;
                    setSelectedPromotion(piece);
                  }}
                >
                  <ChessPieceCell pieces={[piece]} canDrag={false} />
                </button>
              );
            })}
          </div>
        )}
        {Array.from({ length: 8 }, (_, row) =>
          Array.from({ length: 8 }, (_, col) => {
            const actualRow = flipped ? 7 - row : row;
            const actualCol = flipped ? 7 - col : col;
            return renderSquare(actualRow, actualCol);
          }),
        )}
      </div>

      {/* Piece selection buttons for merged pieces */}
      {hasTwoPieces && selectedCell && canInteract ? (
        <div className="mt-4 flex gap-2 space-between">
          <Button
            aria-label={`Move only the ${getPieceName(selectedCell[0]).toLowerCase()}`}
            disabled={needsPromotion !== null}
            variant={selectedPieceMode === "first" ? "default" : "outline"}
            onClick={() => handlePieceSelectionChange("first")}
          >
            <span className="truncate">Only</span>
            <ChessPieceContent piece={selectedCell[0]} size="large" />
          </Button>

          <Button
            aria-label={`Move only the ${getPieceName(selectedCell[1]).toLowerCase()}`}
            disabled={needsPromotion !== null}
            variant={selectedPieceMode === "second" ? "default" : "outline"}
            onClick={() => handlePieceSelectionChange("second")}
          >
            <span className="truncate">Only</span>
            <ChessPieceContent piece={selectedCell[1]} size="large" />
          </Button>

          <Button
            aria-label={`Move both the ${getPieceName(selectedCell[0]).toLowerCase()} and ${getPieceName(selectedCell[1]).toLowerCase()}`}
            disabled={needsPromotion !== null}
            variant={selectedPieceMode === "both" ? "default" : "outline"}
            onClick={() => handlePieceSelectionChange("both")}
          >
            <span className="truncate">Both </span>
            <div className="flex -space-x-1">
              <ChessPieceContent piece={selectedCell[0]} size="large" />
              <ChessPieceContent piece={selectedCell[1]} size="large" />
            </div>
          </Button>
        </div>
      ) : !readOnly ? (
        <div aria-hidden="true" className="mt-4 h-9" />
      ) : null}
    </div>
  );
}

interface ChessPieceCellProps {
  pieces: Piece[];
  canDrag?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  selectedPieceMode?: "both" | "first" | "second";
}

// Percentage of each piece that's visible (0-100)
const SINGLE_PIECE_VISIBLE_PERCENT = 60;
const MERGED_PIECE_VISIBLE_PERCENT = 55;

function ChessPieceCell({
  pieces,
  canDrag = false,
  onDragStart,
  onDragEnd,
  selectedPieceMode = "both",
}: ChessPieceCellProps) {
  if (pieces.length === 0) return null;

  // Calculate the inner width needed to show the desired percentage
  // e.g., 60% visible means inner container is 100/60 * 100 = 166.67% wide
  const singleInnerWidth = (100 / SINGLE_PIECE_VISIBLE_PERCENT) * 100;
  const mergedInnerWidth = (100 / MERGED_PIECE_VISIBLE_PERCENT) * 100;

  if (pieces.length === 1) {
    const piece = pieces[0];

    if (piece.pieceType === "k") {
      return (
        <div
          data-piece="all"
          className={`${canDrag ? "cursor-grab active:cursor-grabbing" : ""} h-full w-full p-[10%]`}
          draggable={canDrag}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
        >
          <ChessPieceContent piece={piece} size="responsive" />
        </div>
      );
    }

    // Single piece - show left portion (so knight's head is visible)
    return (
      <div
        data-piece="all"
        className={`${canDrag ? "cursor-grab active:cursor-grabbing" : ""} w-full h-full p-[10%]`}
        draggable={canDrag}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
      >
        <div
          className="h-full overflow-hidden relative"
          style={{ width: `${SINGLE_PIECE_VISIBLE_PERCENT}%` }}
        >
          <div
            className="absolute left-0 top-0 h-full flex items-center justify-center"
            style={{ width: `${singleInnerWidth}%` }}
          >
            <ChessPieceContent piece={piece} size="responsive" />
          </div>
        </div>
      </div>
    );
  }

  if (pieces.length === 2) {
    // Two pieces merged - each takes 50% of cell, showing left half of each piece
    // Arrange pieces so that knights are on the left (head visible)
    const knight = pieces.find((piece) => piece.pieceType === "n");
    const otherPiece = pieces.find((piece) => piece !== knight);
    const [leftPiece, rightPiece] =
      knight && otherPiece ? [knight, otherPiece] : pieces;

    // Apply visual highlighting based on selected piece mode
    const getOpacity = (pieceIndex: number) => {
      if (selectedPieceMode === "both") return "";
      if (selectedPieceMode === "first" && pieceIndex === 0) return "";
      if (selectedPieceMode === "second" && pieceIndex === 1) return "";
      return "opacity-30";
    };

    return (
      <div data-piece="all" className="relative w-full h-full flex p-[10%]">
        {/* Left piece - show left side */}
        <div
          data-piece={pieces.indexOf(leftPiece)}
          className={`w-1/2 h-full overflow-hidden relative ${getOpacity(pieces.indexOf(leftPiece))}`}
        >
          <div
            className="absolute left-0 top-0 h-full flex items-center justify-center"
            style={{ width: `${mergedInnerWidth}%` }}
          >
            <ChessPieceContent piece={leftPiece} size="responsive" />
          </div>
        </div>
        {/* Right piece - show right side */}
        <div
          data-piece={pieces.indexOf(rightPiece)}
          className={`w-1/2 h-full overflow-hidden relative ${getOpacity(pieces.indexOf(rightPiece))}`}
        >
          <div
            className="absolute right-0 top-0 h-full flex items-center justify-center"
            style={{ width: `${mergedInnerWidth}%` }}
          >
            <ChessPieceContent piece={rightPiece} size="responsive" />
          </div>
        </div>
      </div>
    );
  }

  // This shouldn't happen in chess, but provide a fallback
  return (
    <div className="w-full h-full bg-red-500 flex items-center justify-center text-white text-[0.5em] font-bold">
      {pieces.length}
    </div>
  );
}

interface ChessPieceContentProps {
  piece: Piece;
  size: "small" | "medium" | "large" | "responsive";
}

function ChessPieceContent({ piece, size }: ChessPieceContentProps) {
  const svgSrc = getPieceSvg(piece);

  const sizeClasses = {
    small: "w-3 h-3 sm:w-4 sm:h-4",
    medium: "w-4 h-4 sm:w-5 sm:h-5 md:w-6 md:h-6",
    large: "w-6 h-6 sm:w-7 sm:h-7 md:w-8 md:h-8",
    responsive: "w-full h-full",
  };

  return (
    <img
      src={svgSrc}
      alt={getPieceName(piece)}
      draggable={false}
      className={`${sizeClasses[size]} object-contain`}
    />
  );
}

/**
 * The pieces that the last move put on their squares. `part` is the whole
 * square, or the place in the square of the one piece that joined a piece
 * that was there.
 */
function getSlides(
  board: GameState["board"],
  move: LastMove,
): { from: Position; to: Position; part: "all" | number }[] {
  const cell = board[move.to.row][move.to.col];
  const slides: ReturnType<typeof getSlides> = [
    {
      from: move.from,
      to: move.to,
      part: move.piece.length === 1 && cell.length === 2 ? 1 : "all",
    },
  ];

  // In a castle, the rook jumps from its corner to the other side of the king.
  const columns = move.to.col - move.from.col;
  if (cell[0]?.pieceType === "k" && Math.abs(columns) === 2) {
    const row = move.to.row;
    slides.push({
      from: { row, col: columns > 0 ? move.to.col + 1 : move.to.col - 2 },
      to: { row, col: columns > 0 ? move.to.col - 1 : move.to.col + 1 },
      part: "all",
    });
  }

  return slides;
}

function getSquareLabel(
  square: string,
  pieces: Piece[],
  isSelected: boolean,
  isValidMove: boolean,
  lastMoveRole: "from" | "to" | null,
  isKingInCheck: boolean,
): string {
  const contents =
    pieces.length === 0
      ? "empty"
      : pieces.map((piece) => getPieceName(piece).toLowerCase()).join(" and ");
  const state = [
    isKingInCheck ? "in check" : null,
    isSelected ? "selected" : null,
    isValidMove ? "legal move" : null,
    lastMoveRole ? `last move ${lastMoveRole}` : null,
  ]
    .filter((value) => value !== null)
    .join(", ");

  return [square, contents, state]
    .filter((value) => value.length > 0)
    .join(", ");
}

function getPieceName(piece: Piece): string {
  const color = piece.color === "w" ? "White" : "Black";
  return `${color} ${mapToName(piece.pieceType).toLowerCase()}`;
}
