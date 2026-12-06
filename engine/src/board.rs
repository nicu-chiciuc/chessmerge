//! The position, its FEMN text form, and `apply`, which mirrors `applyMove`
//! of `lib/chessmerge.ts`.

pub const PAWN: u8 = 1;
pub const KNIGHT: u8 = 2;
pub const BISHOP: u8 = 3;
pub const ROOK: u8 = 4;
pub const QUEEN: u8 = 5;
pub const KING: u8 = 6;

pub const WHITE: u8 = 0;
pub const BLACK: u8 = 1;

pub const BASE: u8 = 0;
pub const MERGE: u8 = 1;
pub const CASTLE: u8 = 2;

const PIECE_LETTERS: [u8; 7] = *b".pnbrqk";
const KIND_NAMES: [&str; 3] = ["base", "merge", "castle"];

/// A cell holds up to two pieces of one color, in order.
/// Bits 0..3 hold the first piece, bits 3..6 the second, bit 6 the color.
#[inline(always)]
pub const fn cell(color: u8, first: u8, second: u8) -> u8 {
    first | (second << 3) | (color << 6)
}

#[inline(always)]
pub const fn first(cell: u8) -> u8 {
    cell & 7
}

#[inline(always)]
pub const fn second(cell: u8) -> u8 {
    (cell >> 3) & 7
}

#[inline(always)]
pub const fn color(cell: u8) -> u8 {
    cell >> 6
}

#[inline(always)]
pub const fn holds(cell: u8, piece: u8) -> bool {
    first(cell) == piece || second(cell) == piece
}

/// `piece` is the moving piece, or both pieces of the cell in cell order
/// (first in bits 0..3, second in bits 3..6).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Move {
    pub from: u8,
    pub to: u8,
    pub piece: u8,
    pub kind: u8,
    pub promotion: bool,
}

impl Move {
    /// Tells moves apart by from, to and piece; the search remembers its best root move by it.
    #[inline(always)]
    pub fn key(self) -> u32 {
        (self.from as u32) | ((self.to as u32) << 8) | ((self.piece as u32) << 16)
    }

    pub fn piece_text(self) -> String {
        let mut text = String::new();
        text.push(PIECE_LETTERS[first(self.piece) as usize] as char);
        if second(self.piece) != 0 {
            text.push(PIECE_LETTERS[second(self.piece) as usize] as char);
        }
        text
    }

    pub fn kind_text(self) -> &'static str {
        KIND_NAMES[self.kind as usize]
    }

    /// The text the fixture script writes for a move, e.g. `e7e8 pn base =q`.
    pub fn text(self) -> String {
        let mut text = String::new();
        push_square(&mut text, self.from);
        push_square(&mut text, self.to);
        text.push(' ');
        text.push_str(&self.piece_text());
        text.push(' ');
        text.push_str(self.kind_text());
        if self.promotion {
            text.push_str(" =q");
        }
        text
    }
}

pub fn push_square(text: &mut String, square: u8) {
    text.push((b'a' + (square & 7)) as char);
    text.push((b'8' - (square >> 3)) as char);
}

/// Squares count from a8 (0) along the row to h8 (7), down to h1 (63),
/// the same order as `board[row][col]` in TypeScript.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct State {
    pub cells: [u8; 64],
    /// The square of each color's king, or `NO_KING`.
    pub king: [u8; 2],
    pub turn: u8,
    /// Bit 0 white short, bit 1 white long, bit 2 black short, bit 3 black long.
    pub castling: u8,
    pub half_move: u32,
    pub full_move: u32,
}

/// Sandbox positions may lack a king, or leave one where it can be taken.
pub const NO_KING: u8 = u8::MAX;

pub const INITIAL_FEMN: &str = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

fn piece_from_letter(letter: u8) -> Result<u8, String> {
    match letter.to_ascii_lowercase() {
        b'p' => Ok(PAWN),
        b'n' => Ok(KNIGHT),
        b'b' => Ok(BISHOP),
        b'r' => Ok(ROOK),
        b'q' => Ok(QUEEN),
        b'k' => Ok(KING),
        other => Err(format!("Invalid piece type: {}", other as char)),
    }
}

fn femn_letter(piece: u8, piece_color: u8) -> char {
    let letter = PIECE_LETTERS[piece as usize];
    if piece_color == WHITE {
        letter.to_ascii_uppercase() as char
    } else {
        letter as char
    }
}

fn clear_corner_right(castling: &mut u8, color: u8, square: usize) {
    let home_row = if color == WHITE { 7 } else { 0 };
    if square >> 3 != home_row {
        return;
    }
    match square & 7 {
        0 => *castling &= !(2 << (color * 2)),
        7 => *castling &= !(1 << (color * 2)),
        _ => {}
    }
}

impl State {
    pub fn initial() -> State {
        match State::from_femn(INITIAL_FEMN) {
            Ok(state) => state,
            Err(_) => unreachable!(),
        }
    }

    /// Reads a FEMN game string. Fields may be joined by spaces or underscores.
    /// The engine takes at most one king of each color, alone on its cell.
    pub fn from_femn(text: &str) -> Result<State, String> {
        let mut fields = text.split([' ', '_']);
        let board = fields.next().unwrap_or("");
        let turn = fields.next().ok_or("FEMN has no turn")?;
        let rights = fields.next().ok_or("FEMN has no castling rights")?;
        let _en_passant = fields.next();
        let half_move = fields.next().ok_or("FEMN has no half-move clock")?;
        let full_move = fields.next().ok_or("FEMN has no full-move clock")?;

        let mut cells = [0u8; 64];
        for (row, row_text) in board.split('/').take(8).enumerate() {
            let bytes = row_text.as_bytes();
            let mut col = 0;
            let mut index = 0;
            while index < bytes.len() {
                let letter = bytes[index];
                if bytes.get(index + 1) == Some(&b':') {
                    let partner = *bytes
                        .get(index + 2)
                        .ok_or("FEMN ends inside a merged cell")?;
                    let cell_color = if letter.is_ascii_lowercase() || partner.is_ascii_lowercase()
                    {
                        BLACK
                    } else {
                        WHITE
                    };
                    let merged = cell(
                        cell_color,
                        piece_from_letter(letter)?,
                        piece_from_letter(partner)?,
                    );
                    if col < 8 {
                        cells[row * 8 + col] = merged;
                    }
                    col += 1;
                    index += 3;
                } else if (b'1'..=b'8').contains(&letter) {
                    col += (letter - b'0') as usize;
                    index += 1;
                } else {
                    let cell_color = if letter.is_ascii_lowercase() {
                        BLACK
                    } else {
                        WHITE
                    };
                    if col < 8 {
                        cells[row * 8 + col] = cell(cell_color, piece_from_letter(letter)?, 0);
                    }
                    col += 1;
                    index += 1;
                }
            }
        }

        let mut king = [NO_KING; 2];
        for (square, &content) in cells.iter().enumerate() {
            if !holds(content, KING) {
                continue;
            }
            let owner = color(content) as usize;
            if second(content) != 0 || king[owner] != NO_KING {
                return Err(
                    "The engine takes at most one king of each color, alone on its cell".into(),
                );
            }
            king[owner] = square as u8;
        }

        let mut castling = 0;
        for (bit, letter) in ['K', 'Q', 'k', 'q'].into_iter().enumerate() {
            if rights.contains(letter) {
                castling |= 1 << bit;
            }
        }

        Ok(State {
            cells,
            king,
            turn: if turn == "w" { WHITE } else { BLACK },
            castling,
            half_move: half_move
                .parse()
                .map_err(|_| "FEMN half-move clock is not a number")?,
            full_move: full_move
                .parse()
                .map_err(|_| "FEMN full-move clock is not a number")?,
        })
    }

    #[inline(always)]
    pub fn has_king(&self, side: u8) -> bool {
        self.king[side as usize] != NO_KING
    }

    pub fn to_femn(&self) -> String {
        let mut text = String::with_capacity(80);
        for row in 0..8 {
            if row > 0 {
                text.push('/');
            }
            let mut empty = 0;
            for col in 0..8 {
                let content = self.cells[row * 8 + col];
                if content == 0 {
                    empty += 1;
                    continue;
                }
                if empty > 0 {
                    text.push((b'0' + empty) as char);
                    empty = 0;
                }
                text.push(femn_letter(first(content), color(content)));
                if second(content) != 0 {
                    text.push(':');
                    text.push(femn_letter(second(content), color(content)));
                }
            }
            if empty > 0 {
                text.push((b'0' + empty) as char);
            }
        }
        text.push(' ');
        text.push(if self.turn == WHITE { 'w' } else { 'b' });
        text.push(' ');
        for (bit, letter) in ['K', 'Q', 'k', 'q'].into_iter().enumerate() {
            if self.castling & (1 << bit) != 0 {
                text.push(letter);
            }
        }
        text.push_str(" - ");
        text.push_str(&self.half_move.to_string());
        text.push(' ');
        text.push_str(&self.full_move.to_string());
        text
    }

    /// The position after `mv`. Like `applyMove`, it does not test king safety,
    /// leaves the full-move clock alone, and leaves the half-move clock alone
    /// when castling.
    #[inline]
    pub fn apply(&self, mv: Move) -> State {
        let mut next = *self;
        next.turn = self.turn ^ 1;

        let from = mv.from as usize;
        let to = mv.to as usize;
        let source = self.cells[from];
        let target = self.cells[to];
        let mover = color(source);

        if holds(mv.piece, KING) {
            next.castling &= !(3 << (mover * 2));
        } else if holds(mv.piece, ROOK) {
            clear_corner_right(&mut next.castling, mover, from);
        }
        if target != 0 && color(target) != mover {
            if holds(target, ROOK) {
                clear_corner_right(&mut next.castling, color(target), to);
            }
            if holds(target, KING) {
                next.king[color(target) as usize] = NO_KING;
            }
        }

        if mv.kind == CASTLE {
            next.cells[to] = cell(mover, first(source), 0);
            if to == from + 2 {
                next.cells[to - 1] = self.cells[to + 1];
                next.cells[to + 1] = 0;
            } else {
                next.cells[to + 1] = self.cells[to - 2];
                next.cells[to - 2] = 0;
            }
            next.cells[from] = 0;
            next.king[mover as usize] = mv.to;
            return next;
        }

        if second(mv.piece) == 0 {
            // One piece moves. From a merged cell the other piece stays.
            let mut moving = first(source);
            if second(source) == 0 {
                next.cells[from] = 0;
            } else if first(source) == mv.piece {
                next.cells[from] = cell(mover, second(source), 0);
            } else {
                next.cells[from] = cell(mover, first(source), 0);
                moving = second(source);
            }
            if mv.promotion {
                moving = QUEEN;
            }
            if moving == KING {
                next.king[mover as usize] = mv.to;
            }

            if target == 0 {
                next.cells[to] = cell(mover, moving, 0);
                next.half_move = self.half_move + 1;
            } else if color(target) != mover {
                next.cells[to] = cell(mover, moving, 0);
                next.half_move = 0;
            } else {
                next.cells[to] = cell(mover, first(target), moving);
                next.half_move = self.half_move + 1;
            }
            return next;
        }

        // Both pieces move together. A promotion leaves one queen.
        next.cells[from] = 0;
        next.cells[to] = if mv.promotion {
            cell(mover, QUEEN, 0)
        } else {
            source
        };
        next.half_move = if target == 0 { self.half_move + 1 } else { 0 };
        next
    }
}
