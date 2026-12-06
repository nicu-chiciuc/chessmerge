//! Move generation in the order `getAllMovesForCell` of `lib/chessmerge.ts`
//! lists moves, and attack tests that replace its `isInCheck`.

use crate::board::{
    BASE, BISHOP, CASTLE, KING, KNIGHT, MERGE, Move, PAWN, QUEEN, ROOK, State, WHITE, color, first,
    holds, second,
};

/// Row and column steps: the four rook directions, then the four bishop
/// directions, each in the TypeScript order.
const DIRECTIONS: [(i8, i8); 8] = [
    (0, 1),
    (0, -1),
    (1, 0),
    (-1, 0),
    (1, 1),
    (1, -1),
    (-1, 1),
    (-1, -1),
];

const KNIGHT_STEPS: [(i8, i8); 8] = [
    (-2, -1),
    (-2, 1),
    (-1, -2),
    (-1, 2),
    (1, -2),
    (1, 2),
    (2, -1),
    (2, 1),
];

const KING_STEPS: [(i8, i8); 8] = [
    (-1, -1),
    (-1, 0),
    (-1, 1),
    (0, -1),
    (0, 1),
    (1, -1),
    (1, 0),
    (1, 1),
];

/// For each square, the squares one step list reaches, in list order.
struct Targets {
    count: [u8; 64],
    squares: [[u8; 8]; 64],
}

const fn step_targets(steps: [(i8, i8); 8]) -> Targets {
    let mut targets = Targets {
        count: [0; 64],
        squares: [[0; 8]; 64],
    };
    let mut square = 0;
    while square < 64 {
        let mut index = 0;
        while index < 8 {
            let row = (square / 8) as i8 + steps[index].0;
            let col = (square % 8) as i8 + steps[index].1;
            if row >= 0 && row < 8 && col >= 0 && col < 8 {
                targets.squares[square][targets.count[square] as usize] = (row * 8 + col) as u8;
                targets.count[square] += 1;
            }
            index += 1;
        }
        square += 1;
    }
    targets
}

/// For each square and direction, the number of squares before the edge.
const fn ray_lengths() -> [[u8; 8]; 64] {
    let mut lengths = [[0; 8]; 64];
    let mut square = 0;
    while square < 64 {
        let mut direction = 0;
        while direction < 8 {
            let mut row = (square / 8) as i8 + DIRECTIONS[direction].0;
            let mut col = (square % 8) as i8 + DIRECTIONS[direction].1;
            while row >= 0 && row < 8 && col >= 0 && col < 8 {
                lengths[square][direction] += 1;
                row += DIRECTIONS[direction].0;
                col += DIRECTIONS[direction].1;
            }
            direction += 1;
        }
        square += 1;
    }
    lengths
}

static KNIGHT_TARGETS: Targets = step_targets(KNIGHT_STEPS);
static KING_TARGETS: Targets = step_targets(KING_STEPS);
static RAY_LENGTHS: [[u8; 8]; 64] = ray_lengths();
const RAY_DELTAS: [i8; 8] = [1, -1, 8, -8, 9, 7, -7, -9];

/// True when a piece of color `by` could capture on `square`.
/// It gives the answer of `isInCheck` for a king's square, and the answer of
/// `isCellAttacked` for the empty squares a castling king crosses.
#[inline]
pub fn attacked(cells: &[u8; 64], square: usize, by: u8) -> bool {
    let row = square >> 3;
    let col = square & 7;

    // A white pawn stands one row below the square it attacks.
    let pawn_row = if by == WHITE {
        row + 1
    } else {
        row.wrapping_sub(1)
    };
    if pawn_row < 8 {
        let base = pawn_row * 8;
        if col > 0 {
            let content = cells[base + col - 1];
            if content != 0 && color(content) == by && holds(content, PAWN) {
                return true;
            }
        }
        if col < 7 {
            let content = cells[base + col + 1];
            if content != 0 && color(content) == by && holds(content, PAWN) {
                return true;
            }
        }
    }

    for &target in &KNIGHT_TARGETS.squares[square][..KNIGHT_TARGETS.count[square] as usize] {
        let content = cells[target as usize];
        if content != 0 && color(content) == by && holds(content, KNIGHT) {
            return true;
        }
    }

    for &target in &KING_TARGETS.squares[square][..KING_TARGETS.count[square] as usize] {
        let content = cells[target as usize];
        if content != 0 && color(content) == by && holds(content, KING) {
            return true;
        }
    }

    for direction in 0..8 {
        let slider = if direction < 4 { ROOK } else { BISHOP };
        let delta = RAY_DELTAS[direction] as isize;
        let mut current = square as isize;
        for _ in 0..RAY_LENGTHS[square][direction] {
            current += delta;
            let content = cells[current as usize];
            if content != 0 {
                if color(content) == by && (holds(content, slider) || holds(content, QUEEN)) {
                    return true;
                }
                break;
            }
        }
    }

    false
}

/// False for a side without a king, where `isInCheck` throws.
#[inline]
pub fn in_check(state: &State, side: u8) -> bool {
    state.has_king(side) && attacked(&state.cells, state.king[side as usize] as usize, side ^ 1)
}

/// True when `mv` does not leave the mover's king attacked.
#[inline]
pub fn is_safe(state: &State, mv: Move) -> bool {
    let mover = color(state.cells[mv.from as usize]);
    !in_check(&state.apply(mv), mover)
}

#[inline(always)]
fn can_join(target: u8) -> bool {
    second(target) == 0 && first(target) != KING
}

#[inline(always)]
fn push(out: &mut Vec<Move>, from: usize, to: usize, piece: u8, kind: u8, promotion: bool) {
    out.push(Move {
        from: from as u8,
        to: to as u8,
        piece,
        kind,
        promotion,
    });
}

fn slide<const CAPTURES: bool>(
    state: &State,
    from: usize,
    side: u8,
    piece: u8,
    directions: std::ops::Range<usize>,
    out: &mut Vec<Move>,
) {
    for direction in directions {
        let delta = RAY_DELTAS[direction] as isize;
        let mut current = from as isize;
        for _ in 0..RAY_LENGTHS[from][direction] {
            current += delta;
            let target = state.cells[current as usize];
            if target == 0 {
                if !CAPTURES {
                    push(out, from, current as usize, piece, BASE, false);
                }
                continue;
            }
            if color(target) != side {
                push(out, from, current as usize, piece, BASE, false);
            } else if !CAPTURES && can_join(target) {
                push(out, from, current as usize, piece, MERGE, false);
            }
            break;
        }
    }
}

fn is_castling_rook(content: u8, side: u8) -> bool {
    content != 0 && color(content) == side && holds(content, ROOK)
}

/// The moves of one piece, before any king-safety test. With `CAPTURES`,
/// only the moves onto a cell of the other color, in the same order.
fn piece_moves<const CAPTURES: bool>(
    state: &State,
    piece: u8,
    side: u8,
    from: usize,
    out: &mut Vec<Move>,
) {
    let cells = &state.cells;
    match piece {
        PAWN => {
            let row = from >> 3;
            let col = from & 7;
            let next_row = if side == WHITE {
                row.wrapping_sub(1)
            } else {
                row + 1
            };
            if next_row >= 8 {
                return;
            }
            let promotion = next_row == if side == WHITE { 0 } else { 7 };
            let forward = next_row * 8 + col;
            let target = cells[forward];
            if CAPTURES {
            } else if target == 0 {
                push(out, from, forward, PAWN, BASE, promotion);
            } else if color(target) == side && can_join(target) {
                push(out, from, forward, PAWN, MERGE, promotion);
            }
            if col > 0 {
                let target = cells[forward - 1];
                if target != 0 && color(target) != side {
                    push(out, from, forward - 1, PAWN, BASE, promotion);
                }
            }
            if col < 7 {
                let target = cells[forward + 1];
                if target != 0 && color(target) != side {
                    push(out, from, forward + 1, PAWN, BASE, promotion);
                }
            }
        }
        ROOK => slide::<CAPTURES>(state, from, side, ROOK, 0..4, out),
        BISHOP => slide::<CAPTURES>(state, from, side, BISHOP, 4..8, out),
        QUEEN => slide::<CAPTURES>(state, from, side, QUEEN, 0..8, out),
        KNIGHT => {
            for &to in &KNIGHT_TARGETS.squares[from][..KNIGHT_TARGETS.count[from] as usize] {
                let target = cells[to as usize];
                if target == 0 {
                    if !CAPTURES {
                        push(out, from, to as usize, KNIGHT, BASE, false);
                    }
                } else if color(target) != side {
                    push(out, from, to as usize, KNIGHT, BASE, false);
                } else if !CAPTURES && can_join(target) {
                    push(out, from, to as usize, KNIGHT, MERGE, false);
                }
            }
        }
        KING => {
            for &to in &KING_TARGETS.squares[from][..KING_TARGETS.count[from] as usize] {
                let target = cells[to as usize];
                if (target == 0 && !CAPTURES) || (target != 0 && color(target) != side) {
                    push(out, from, to as usize, KING, BASE, false);
                }
            }

            let home = if side == WHITE { 60 } else { 4 };
            if CAPTURES || from != home {
                return;
            }
            let enemy = side ^ 1;
            let rights = state.castling >> (side * 2);
            if rights & 1 != 0
                && cells[from + 1] == 0
                && cells[from + 2] == 0
                && is_castling_rook(cells[from + 3], side)
                && !attacked(cells, from, enemy)
                && !attacked(cells, from + 1, enemy)
                && !attacked(cells, from + 2, enemy)
            {
                push(out, from, from + 2, KING, CASTLE, false);
            }
            if rights & 2 != 0
                && cells[from - 1] == 0
                && cells[from - 2] == 0
                && cells[from - 3] == 0
                && is_castling_rook(cells[from - 4], side)
                && !attacked(cells, from, enemy)
                && !attacked(cells, from - 1, enemy)
                && !attacked(cells, from - 2, enemy)
            {
                push(out, from, from - 2, KING, CASTLE, false);
            }
        }
        _ => {}
    }
}

/// The moves of one cell before any king-safety test: the first piece alone,
/// the second piece alone, then both together (to squares only the first
/// reaches, squares only the second reaches, squares both reach).
fn cell_moves<const CAPTURES: bool>(state: &State, from: usize, out: &mut Vec<Move>) {
    let content = state.cells[from];
    let side = color(content);

    let first_start = out.len();
    piece_moves::<CAPTURES>(state, first(content), side, from, out);
    if second(content) == 0 {
        return;
    }
    let second_start = out.len();
    piece_moves::<CAPTURES>(state, second(content), side, from, out);
    let end = out.len();

    let reach = |moves: &[Move]| moves.iter().fold(0u64, |mask, mv| mask | (1 << mv.to));
    let first_reach = reach(&out[first_start..second_start]);
    let second_reach = reach(&out[second_start..end]);

    let pair = content & 63;
    let last_row = if side == WHITE { 0 } else { 7 };
    let promotes = holds(pair, PAWN);
    let push_pair = |out: &mut Vec<Move>, single: Move| {
        if single.kind == BASE {
            let promotion = promotes && (single.to >> 3) == last_row;
            push(out, from, single.to as usize, pair, BASE, promotion);
        }
    };

    for index in first_start..second_start {
        let single = out[index];
        if second_reach & (1 << single.to) == 0 {
            push_pair(out, single);
        }
    }
    for index in second_start..end {
        let single = out[index];
        if first_reach & (1 << single.to) == 0 {
            push_pair(out, single);
        }
    }
    for index in first_start..second_start {
        let single = out[index];
        if second_reach & (1 << single.to) != 0 {
            push_pair(out, single);
        }
    }
}

/// Every move of the side to move before the king-safety test, as
/// `getAllMovesForCell(..., { skipKingSafety: true })` lists them cell by cell.
pub fn pseudo_moves(state: &State, out: &mut Vec<Move>) {
    out.clear();
    for from in 0..64 {
        let content = state.cells[from];
        if content != 0 && color(content) == state.turn {
            cell_moves::<false>(state, from, out);
        }
    }
}

/// The moves of `pseudo_moves` that land on a cell of the other color, in the
/// same order. The bot's quiescence search looks only at these.
pub fn capture_moves(state: &State, out: &mut Vec<Move>) {
    out.clear();
    for from in 0..64 {
        let content = state.cells[from];
        if content != 0 && color(content) == state.turn {
            cell_moves::<true>(state, from, out);
        }
    }
}

/// Every legal move of the side to move, in the order the TypeScript rules
/// list them.
pub fn legal_moves(state: &State, out: &mut Vec<Move>) {
    pseudo_moves(state, out);
    out.retain(|&mv| is_safe(state, mv));
}
