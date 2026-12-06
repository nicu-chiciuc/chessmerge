//! Bot against bot games, as `scripts/tune-bot.ts` plays them.

use crate::board::{State, WHITE};
use crate::bot::{Limits, Weights, choose_move};
use crate::movegen::{in_check, legal_moves};

pub const OPENING_PLIES: u32 = 4;
pub const MAX_PLIES: u32 = 200;

/// The random numbers of `random(seed)` in `scripts/tune-bot.ts`.
pub struct Random(u32);

impl Random {
    pub fn new(seed: u32) -> Random {
        Random(seed)
    }

    /// A number from 0 up to, not including, 1.
    pub fn number(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        self.0 as f64 / 4_294_967_296.0
    }
}

/// The initial position after `OPENING_PLIES` random legal moves.
pub fn random_opening(seed: u32) -> State {
    let mut random = Random::new(seed);
    let mut state = State::initial();
    let mut moves = Vec::new();
    for _ in 0..OPENING_PLIES {
        legal_moves(&state, &mut moves);
        state = state.apply(moves[(random.number() * moves.len() as f64) as usize]);
    }
    state
}

/// 1 when white wins, 0 when black wins, 0.5 for a draw or after `MAX_PLIES`.
pub fn play_game(opening: &State, white: &Weights, black: &Weights, depth: u32) -> f64 {
    let mut state = *opening;
    for _ in 0..MAX_PLIES {
        let weights = if state.turn == WHITE { white } else { black };
        let Some(result) = choose_move(&state, weights, Limits::depth(depth)) else {
            // No legal move: the mover is checkmated when in check, else stalemate.
            if !in_check(&state, state.turn) {
                return 0.5;
            }
            return if state.turn == WHITE { 0.0 } else { 1.0 };
        };
        state = state.apply(result.mv);
    }
    0.5
}

/// Points for `a` over two games from one random opening, one with each
/// color: 0, 0.5, ..., 2.
pub fn play_pair(a: &Weights, b: &Weights, seed: u32, depth: u32) -> f64 {
    let opening = random_opening(seed);
    let first = play_game(&opening, a, b, depth);
    let second = 1.0 - play_game(&opening, b, a, depth);
    first + second
}
