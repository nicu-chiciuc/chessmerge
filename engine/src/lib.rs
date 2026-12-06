//! The ChessMerge rules and bot. `lib/chessmerge.ts` stays the source of
//! truth: this crate mirrors it, and `engine-check rules` proves the two equal.

pub mod board;
pub mod bot;
pub mod movegen;
pub mod selfplay;
#[cfg(target_arch = "wasm32")]
pub mod wasm;
