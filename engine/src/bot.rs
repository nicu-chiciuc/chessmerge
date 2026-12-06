//! The bot: alpha-beta search with iterative deepening, captures first, and a
//! quiescence search over captures. The first turn uses the exact legal moves,
//! so the bot only plays moves the board accepts. Deeper turns use the moves
//! before the king-safety test and test king safety only for the moves they try.

use crate::board::{
    BISHOP, BLACK, KNIGHT, Move, PAWN, QUEEN, ROOK, State, WHITE, color, first, second,
};
use crate::movegen::{capture_moves, in_check, legal_moves, pseudo_moves};

/// The numbers the bot scores a position with, in hundredths of a pawn.
/// A merged cell scores as the sum of its two pieces plus `merge_bonus`.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Weights {
    pub pawn: f64,
    pub knight: f64,
    pub bishop: f64,
    pub rook: f64,
    pub queen: f64,
    pub pawn_advance: f64,
    pub minor_center: f64,
    pub major_center: f64,
    pub king_shelter: f64,
    pub doubled_pawn: f64,
    pub bishop_pair: f64,
    pub rook_open_file: f64,
    pub merge_bonus: f64,
}

/// The `BotWeights` field names, in the order of `Weights::to_array`.
pub const WEIGHT_NAMES: [&str; 13] = [
    "pawn",
    "knight",
    "bishop",
    "rook",
    "queen",
    "pawnAdvance",
    "minorCenter",
    "majorCenter",
    "kingShelter",
    "doubledPawn",
    "bishopPair",
    "rookOpenFile",
    "mergeBonus",
];

impl Weights {
    pub const DEFAULT: Weights = Weights {
        pawn: 100.0,
        knight: 300.0,
        bishop: 320.0,
        rook: 500.0,
        queen: 900.0,
        pawn_advance: 8.0,
        minor_center: 10.0,
        major_center: 4.0,
        king_shelter: 12.0,
        doubled_pawn: -15.0,
        bishop_pair: 30.0,
        rook_open_file: 15.0,
        merge_bonus: 0.0,
    };

    pub const fn from_array(values: [f64; 13]) -> Weights {
        Weights {
            pawn: values[0],
            knight: values[1],
            bishop: values[2],
            rook: values[3],
            queen: values[4],
            pawn_advance: values[5],
            minor_center: values[6],
            major_center: values[7],
            king_shelter: values[8],
            doubled_pawn: values[9],
            bishop_pair: values[10],
            rook_open_file: values[11],
            merge_bonus: values[12],
        }
    }

    pub const fn to_array(&self) -> [f64; 13] {
        [
            self.pawn,
            self.knight,
            self.bishop,
            self.rook,
            self.queen,
            self.pawn_advance,
            self.minor_center,
            self.major_center,
            self.king_shelter,
            self.doubled_pawn,
            self.bishop_pair,
            self.rook_open_file,
            self.merge_bonus,
        ]
    }

    /// The value of each piece, by piece number. A king counts 0.
    const fn piece_values(&self) -> [f64; 8] {
        [
            0.0,
            self.pawn,
            self.knight,
            self.bishop,
            self.rook,
            self.queen,
            0.0,
            0.0,
        ]
    }
}

pub const MATE_SCORE: f64 = 1_000_000.0;
const MAX_QUIESCENCE_DEPTH: u32 = 4;
/// `Number.MAX_SAFE_INTEGER`, the order of the previous round's best move.
const FIRST_ORDER: f64 = 9_007_199_254_740_991.0;

/// 3 on the four center squares, 0 on the edge.
const CENTER_RING: [f64; 64] = {
    let mut rings = [0.0; 64];
    let mut square = 0;
    while square < 64 {
        let row = square / 8;
        let col = square % 8;
        let row_distance = if row <= 3 { 3 - row } else { row - 4 };
        let col_distance = if col <= 3 { 3 - col } else { col - 4 };
        let distance = if row_distance > col_distance {
            row_distance
        } else {
            col_distance
        };
        rings[square] = (3 - distance) as f64;
        square += 1;
    }
    rings
};

/// The score of the position for the side to move. The sums run in the order
/// of the TypeScript `evaluate`, so weights with fractions give the same bits.
pub fn evaluate(state: &State, weights: &Weights) -> f64 {
    let values = weights.piece_values();
    let cells = &state.cells;
    let mut score = 0.0;
    let mut pawns_on_column = [[0u8; 8]; 2];
    let mut bishops = [0u8; 2];
    // Each rook as color * 8 + column, each king as its square.
    let mut rooks = [0u8; 128];
    let mut rook_count = 0;
    let mut kings = [0u8; 2];
    let mut king_count = 0;

    for (square, &content) in cells.iter().enumerate() {
        if content == 0 {
            continue;
        }
        let side = color(content);
        let sign = if side == state.turn { 1.0 } else { -1.0 };
        let row = square >> 3;
        let col = square & 7;
        if second(content) != 0 {
            score += sign * weights.merge_bonus;
        }

        for piece in [first(content), second(content)] {
            if piece == 0 {
                break;
            }
            score += sign * values[piece as usize];
            match piece {
                PAWN => {
                    pawns_on_column[side as usize][col] += 1;
                    let advance = if side == WHITE {
                        6 - row as i32
                    } else {
                        row as i32 - 1
                    };
                    score += sign * weights.pawn_advance * advance as f64;
                }
                KNIGHT => score += sign * weights.minor_center * CENTER_RING[square],
                BISHOP => {
                    bishops[side as usize] += 1;
                    score += sign * weights.minor_center * CENTER_RING[square];
                }
                ROOK => {
                    rooks[rook_count] = side * 8 + col as u8;
                    rook_count += 1;
                    score += sign * weights.major_center * CENTER_RING[square];
                }
                QUEEN => score += sign * weights.major_center * CENTER_RING[square],
                _ => {
                    kings[king_count] = square as u8;
                    king_count += 1;
                }
            }
        }
    }

    for side in [WHITE, BLACK] {
        let sign = if side == state.turn { 1.0 } else { -1.0 };
        for &count in &pawns_on_column[side as usize] {
            if count > 1 {
                score += sign * weights.doubled_pawn * (count - 1) as f64;
            }
        }
        if bishops[side as usize] >= 2 {
            score += sign * weights.bishop_pair;
        }
    }

    for &rook in &rooks[..rook_count] {
        let side = rook >> 3;
        if pawns_on_column[side as usize][(rook & 7) as usize] == 0 {
            score += (if side == state.turn { 1.0 } else { -1.0 }) * weights.rook_open_file;
        }
    }

    for &square in &kings[..king_count] {
        let square = square as usize;
        let side = color(cells[square]);
        let row = square >> 3;
        let front = if side == WHITE {
            row.wrapping_sub(1)
        } else {
            row + 1
        };
        if front > 7 {
            continue;
        }
        let king_col = square & 7;
        let mut shelter = 0;
        for col in king_col.saturating_sub(1)..=(king_col + 1).min(7) {
            let content = cells[front * 8 + col];
            if content != 0 && color(content) == side {
                shelter += i32::from(first(content) == PAWN) + i32::from(second(content) == PAWN);
            }
        }
        score +=
            (if side == state.turn { 1.0 } else { -1.0 }) * weights.king_shelter * shelter as f64;
    }

    score
}

/// How long and how deep `choose_move` may look.
#[derive(Clone, Copy)]
pub struct Limits {
    pub max_depth: u32,
    /// Milliseconds. `f64::INFINITY` means no time limit.
    pub time_ms: f64,
    /// The clock, in milliseconds. Only read when `time_ms` is finite.
    pub now: fn() -> f64,
}

impl Limits {
    pub fn depth(max_depth: u32) -> Limits {
        Limits {
            max_depth,
            time_ms: f64::INFINITY,
            now: || 0.0,
        }
    }
}

/// Milliseconds since the first call, for `Limits::now` outside the browser.
#[cfg(not(target_arch = "wasm32"))]
pub fn clock_ms() -> f64 {
    static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
    START
        .get_or_init(std::time::Instant::now)
        .elapsed()
        .as_secs_f64()
        * 1000.0
}

#[derive(Clone, Copy, Debug)]
pub struct BotResult {
    pub mv: Move,
    pub depth: u32,
    pub score: f64,
    /// Positions the search visited, quiescence included.
    pub nodes: u64,
}

struct Timeout;

/// The search reads the clock once for this many calls.
const CLOCK_INTERVAL: u32 = 32;

struct Search<'a> {
    weights: &'a Weights,
    values: [f64; 8],
    deadline: f64,
    now: fn() -> f64,
    clock_countdown: u32,
    root_moves: Vec<Move>,
    best_root_key: Option<u32>,
    nodes: u64,
    /// One move list for each turn of the search, reused between positions.
    lists: Vec<Vec<(f64, Move)>>,
    generated: Vec<Move>,
}

/// Sorts by order, highest first, keeping the order of equal moves, as
/// JavaScript's `sort` does.
fn sort_by_order(list: &mut [(f64, Move)]) {
    for index in 1..list.len() {
        let entry = list[index];
        let mut slot = index;
        while slot > 0 && list[slot - 1].0 < entry.0 {
            list[slot] = list[slot - 1];
            slot -= 1;
        }
        list[slot] = entry;
    }
}

impl Search<'_> {
    #[inline]
    fn capture_gain(&self, state: &State, mv: Move) -> f64 {
        let target = state.cells[mv.to as usize];
        if target == 0 || color(target) == state.turn {
            return 0.0;
        }
        let gain = 0.0 + self.values[first(target) as usize];
        if second(target) == 0 {
            gain
        } else {
            gain + self.values[second(target) as usize]
        }
    }

    fn take_list(&mut self, ply: usize) -> Vec<(f64, Move)> {
        while self.lists.len() <= ply {
            self.lists.push(Vec::with_capacity(64));
        }
        let mut list = std::mem::take(&mut self.lists[ply]);
        list.clear();
        list
    }

    fn quiescence(
        &mut self,
        state: &State,
        mut alpha: f64,
        beta: f64,
        depth: u32,
        ply: usize,
    ) -> f64 {
        self.nodes += 1;
        let stand_pat = evaluate(state, self.weights);
        if stand_pat >= beta || depth == 0 {
            return stand_pat;
        }
        if stand_pat > alpha {
            alpha = stand_pat;
        }

        let mut list = self.take_list(ply);
        capture_moves(state, &mut self.generated);
        for index in 0..self.generated.len() {
            let mv = self.generated[index];
            let gain = self.capture_gain(state, mv);
            if gain > 0.0 {
                list.push((gain, mv));
            }
        }
        sort_by_order(&mut list);

        let mut result = None;
        for &(_, mv) in &list {
            let next = state.apply(mv);
            if in_check(&next, state.turn) {
                continue;
            }
            let score = -self.quiescence(&next, -beta, -alpha, depth - 1, ply + 1);
            if score >= beta {
                result = Some(score);
                break;
            }
            if score > alpha {
                alpha = score;
            }
        }
        self.lists[ply] = list;
        result.unwrap_or(alpha)
    }

    fn search(
        &mut self,
        state: &State,
        depth: u32,
        alpha: f64,
        beta: f64,
        ply: usize,
    ) -> Result<f64, Timeout> {
        self.nodes += 1;
        if self.deadline.is_finite() {
            if self.clock_countdown == 0 {
                self.clock_countdown = CLOCK_INTERVAL;
                if (self.now)() > self.deadline {
                    return Err(Timeout);
                }
            }
            self.clock_countdown -= 1;
        }
        // Sandbox positions can leave a king where the other side can take it.
        if !state.has_king(state.turn) {
            return Ok(-MATE_SCORE + ply as f64);
        }
        if depth == 0 {
            // `quiescence` counts this position.
            self.nodes -= 1;
            return Ok(self.quiescence(state, alpha, beta, MAX_QUIESCENCE_DEPTH, ply));
        }

        // The root uses the legal moves. Deeper turns test king safety only
        // for the moves they try.
        let mut list = self.take_list(ply);
        if ply == 0 {
            for index in 0..self.root_moves.len() {
                let mv = self.root_moves[index];
                let order = if Some(mv.key()) == self.best_root_key {
                    FIRST_ORDER
                } else {
                    self.order(state, mv)
                };
                list.push((order, mv));
            }
        } else {
            pseudo_moves(state, &mut self.generated);
            for index in 0..self.generated.len() {
                let mv = self.generated[index];
                list.push((self.order(state, mv), mv));
            }
        }
        sort_by_order(&mut list);

        let result = self.search_moves(state, depth, alpha, beta, ply, &list);
        self.lists[ply] = list;
        result
    }

    #[inline]
    fn order(&self, state: &State, mv: Move) -> f64 {
        self.capture_gain(state, mv)
            + if mv.promotion {
                self.weights.queen
            } else {
                0.0
            }
    }

    fn search_moves(
        &mut self,
        state: &State,
        depth: u32,
        mut alpha: f64,
        beta: f64,
        ply: usize,
        list: &[(f64, Move)],
    ) -> Result<f64, Timeout> {
        let mut best = f64::NEG_INFINITY;
        for &(_, mv) in list {
            let next = state.apply(mv);
            if ply != 0 && in_check(&next, state.turn) {
                continue;
            }
            let score = -self.search(&next, depth - 1, -beta, -alpha, ply + 1)?;
            if score > best {
                best = score;
                if ply == 0 {
                    self.best_root_key = Some(mv.key());
                }
            }
            if score > alpha {
                alpha = score;
            }
            if alpha >= beta {
                break;
            }
        }

        if best == f64::NEG_INFINITY {
            return Ok(if in_check(state, state.turn) {
                -MATE_SCORE + ply as f64
            } else {
                0.0
            });
        }
        Ok(best)
    }
}

/// Looks one more turn ahead each round until the time runs out or
/// `max_depth` is reached, and returns the best move of the last full round.
/// Returns `None` when a king is missing or the side to move has no legal move.
pub fn choose_move(state: &State, weights: &Weights, limits: Limits) -> Option<BotResult> {
    if !state.has_king(WHITE) || !state.has_king(BLACK) {
        return None;
    }
    let mut root_moves = Vec::new();
    legal_moves(state, &mut root_moves);
    let first_move = *root_moves.first()?;

    let mut search = Search {
        weights,
        values: weights.piece_values(),
        deadline: if limits.time_ms.is_finite() {
            (limits.now)() + limits.time_ms
        } else {
            f64::INFINITY
        },
        now: limits.now,
        clock_countdown: 0,
        root_moves,
        best_root_key: None,
        nodes: 0,
        lists: Vec::new(),
        generated: Vec::with_capacity(128),
    };
    let mut result = BotResult {
        mv: first_move,
        depth: 0,
        score: 0.0,
        nodes: 0,
    };

    for depth in 1..=limits.max_depth {
        let Ok(score) = search.search(state, depth, f64::NEG_INFINITY, f64::INFINITY, 0) else {
            break;
        };
        let best = search
            .root_moves
            .iter()
            .find(|mv| Some(mv.key()) == search.best_root_key);
        if let Some(&mv) = best {
            result = BotResult {
                mv,
                depth,
                score,
                nodes: 0,
            };
        }
        if score.abs() > MATE_SCORE - 1000.0 {
            break;
        }
    }
    result.nodes = search.nodes;
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn best_move(femn: &str) -> Option<String> {
        let state = State::from_femn(femn).unwrap();
        choose_move(&state, &Weights::DEFAULT, Limits::depth(3)).map(|result| result.mv.text())
    }

    #[test]
    fn plays_a_mate_in_one() {
        assert_eq!(
            best_move("k7/8/1K6/8/8/8/7Q/8 w - - 0 1").unwrap(),
            "h2h8 q base"
        );
    }

    #[test]
    fn takes_a_queen_that_nothing_defends() {
        assert_eq!(
            best_move("4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1").unwrap(),
            "d1d5 r base"
        );
    }

    #[test]
    fn has_no_move_when_the_side_to_move_has_none() {
        assert_eq!(best_move("k7/2Q5/1K6/8/8/8/8/8 b - - 0 1"), None);
    }
}
