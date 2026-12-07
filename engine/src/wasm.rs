//! The bot for the browser, as plain WebAssembly exports (no wasm-bindgen).
//!
//! The caller writes the FEMN text at `input_ptr()` (up to `INPUT_SIZE`
//! bytes) and the 13 weights, as 64-bit floats in `BotWeights` order, at
//! `weights_ptr()`. `choose_move(femn_length, max_nodes, max_depth)` then
//! writes the move as text at `output_ptr()` and returns its length:
//! `<from><to>,<piece>,<type>,<promotion>`, for example `e7e8,pn,base,q` or
//! `e1g1,k,castle,`. It returns 0 when there is no move to play (no legal
//! move, or a king is missing) and -1 when the engine cannot read the
//! position. `result_depth()` and `result_score()` describe the last move.

use std::cell::UnsafeCell;

use crate::board::{State, push_square};
use crate::bot::{self, Limits, Weights};

pub const INPUT_SIZE: usize = 256;
const OUTPUT_SIZE: usize = 32;

/// Memory the page reads and writes between calls. WebAssembly runs one
/// call at a time, so nothing else touches it during a call.
struct Shared<T>(UnsafeCell<T>);

// SAFETY: this build has one thread.
unsafe impl<T> Sync for Shared<T> {}

static INPUT: Shared<[u8; INPUT_SIZE]> = Shared(UnsafeCell::new([0; INPUT_SIZE]));
static WEIGHTS: Shared<[f64; 13]> = Shared(UnsafeCell::new(Weights::DEFAULT.to_array()));
static OUTPUT: Shared<[u8; OUTPUT_SIZE]> = Shared(UnsafeCell::new([0; OUTPUT_SIZE]));
static RESULT: Shared<(u32, f64)> = Shared(UnsafeCell::new((0, 0.0)));

#[unsafe(no_mangle)]
pub extern "C" fn input_ptr() -> *mut u8 {
    INPUT.0.get().cast()
}

/// Holds the default weights until the page writes others.
#[unsafe(no_mangle)]
pub extern "C" fn weights_ptr() -> *mut f64 {
    WEIGHTS.0.get().cast()
}

#[unsafe(no_mangle)]
pub extern "C" fn output_ptr() -> *const u8 {
    OUTPUT.0.get().cast()
}

/// The depth of the last full round of the last `choose_move`.
#[unsafe(no_mangle)]
pub extern "C" fn result_depth() -> u32 {
    // SAFETY: see `Shared`.
    unsafe { (*RESULT.0.get()).0 }
}

/// The score of the last `choose_move`, for the side that moved.
#[unsafe(no_mangle)]
pub extern "C" fn result_score() -> f64 {
    // SAFETY: see `Shared`.
    unsafe { (*RESULT.0.get()).1 }
}

/// `max_nodes` is the number of positions the search may visit; 0 means no
/// limit, and then `max_depth` must limit the search. `max_depth` of 0 means 64.
#[unsafe(no_mangle)]
pub extern "C" fn choose_move(femn_length: u32, max_nodes: u32, max_depth: u32) -> i32 {
    // SAFETY: see `Shared`.
    let (input, weights, output, result) = unsafe {
        (
            &*INPUT.0.get(),
            &*WEIGHTS.0.get(),
            &mut *OUTPUT.0.get(),
            &mut *RESULT.0.get(),
        )
    };
    let Some(femn) = input
        .get(..femn_length as usize)
        .and_then(|bytes| std::str::from_utf8(bytes).ok())
    else {
        return -1;
    };
    let Ok(state) = State::from_femn(femn) else {
        return -1;
    };

    let limits = Limits {
        max_depth: if max_depth == 0 { 64 } else { max_depth },
        max_nodes: if max_nodes == 0 {
            u64::MAX
        } else {
            u64::from(max_nodes)
        },
    };
    let Some(best) = bot::choose_move(&state, &Weights::from_array(*weights), limits) else {
        return 0;
    };
    *result = (best.depth, best.score);

    let mut text = String::with_capacity(OUTPUT_SIZE);
    push_square(&mut text, best.mv.from);
    push_square(&mut text, best.mv.to);
    text.push(',');
    text.push_str(&best.mv.piece_text());
    text.push(',');
    text.push_str(best.mv.kind_text());
    text.push(',');
    if best.mv.promotion {
        text.push('q');
    }
    output[..text.len()].copy_from_slice(text.as_bytes());
    text.len() as i32
}
