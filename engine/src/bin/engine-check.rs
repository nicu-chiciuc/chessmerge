//! Compares the Rust engine with the TypeScript rules and bot.
//!
//!   engine-check rules [--positions <n>] [--generators <n>] [--seed <n>]
//!   engine-check bot [--positions <n>] [--generators <n>] [--seed <n>] [--depths 2,3]
//!   engine-check bot --timed <ms>
//!   engine-check bot --pairs <n> [--generators <n>] [--seed <n>] [--depths 2]
//!   engine-check rules|bot --stdin
//!
//! `rules` starts `node scripts/engine-fixtures.ts` (one process per
//! generator), reads the positions they print until it has seen `--positions`
//! different ones, and compares for each: the FEMN text, the in-check answer,
//! the moves before the king-safety test and their order, which of those are
//! safe, the legal moves and their order, and the position after each legal
//! move.
//!
//! `bot` starts `node scripts/engine-bot-check.ts`, repeats each of its
//! searches with the Rust bot, and compares the move, the score and the depth
//! reached. With `--timed` it gives both bots the same time and prints how
//! deep each one gets. With `--pairs` it replays whole game pairs, as the
//! tuner plays them, and compares the points.
//!
//! Both read the generators through pipes, so nothing is written to disk, and
//! exit with 1 when anything differs.

use std::collections::{BTreeMap, HashSet};
use std::io::{BufRead, BufReader, Read};
use std::process::{Command, ExitCode, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use chessmerge_engine::board::{CASTLE, MERGE, State, color, second};
use chessmerge_engine::bot::{Limits, Weights, choose_move, clock_ms};
use chessmerge_engine::movegen::{capture_moves, in_check, is_safe, legal_moves, pseudo_moves};
use chessmerge_engine::selfplay::{play_pair, random_opening};
use serde_json::Value;

const SCRIPTS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../scripts");

fn option(args: &[String], name: &str) -> Option<String> {
    let index = args.iter().position(|arg| arg == name)?;
    args.get(index + 1).cloned()
}

fn number_option(args: &[String], name: &str, fallback: u64) -> u64 {
    match option(args, name) {
        Some(text) => text
            .parse()
            .unwrap_or_else(|_| panic!("{name} needs a number")),
        None => fallback,
    }
}

/// Calls `handle` for each JSON line until it returns false or the input ends.
fn read_lines(input: impl Read, done: &AtomicBool, handle: &(dyn Fn(Value) -> bool + Sync)) {
    for line in BufReader::with_capacity(1 << 20, input).lines() {
        if done.load(Ordering::Relaxed) {
            return;
        }
        let Ok(line) = line else { return };
        let parsed = serde_json::from_str(&line).expect("the generator prints JSON lines");
        if !handle(parsed) {
            done.store(true, Ordering::Relaxed);
            return;
        }
    }
}

/// Feeds `handle` from standard input, or from `generators` Node processes
/// that run `script` with `script_args` and their own seed.
fn run_lines(
    args: &[String],
    script: &str,
    script_args: &[String],
    handle: &(dyn Fn(Value) -> bool + Sync),
) {
    let done = AtomicBool::new(false);
    if args.iter().any(|arg| arg == "--stdin") {
        read_lines(std::io::stdin().lock(), &done, handle);
        return;
    }

    let generators = number_option(args, "--generators", 1);
    let seed = number_option(args, "--seed", 1);
    let mut children: Vec<_> = (0..generators)
        .map(|index| {
            Command::new("node")
                .arg(format!("{SCRIPTS}/{script}"))
                .args(["--seed", &(seed + index).to_string()])
                .args(script_args)
                .stdout(Stdio::piped())
                .spawn()
                .expect("node must be installed to run the TypeScript side")
        })
        .collect();
    std::thread::scope(|scope| {
        for child in &mut children {
            let output = child.stdout.take().expect("the generator has an output");
            let done = &done;
            scope.spawn(move || read_lines(output, done, handle));
        }
    });
    for child in &mut children {
        // A generator that still runs has lost its reader; end it.
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[derive(Default)]
struct RulesTotals {
    seen: HashSet<String>,
    positions: u64,
    in_check: u64,
    no_legal_move: u64,
    pseudo_moves: u64,
    legal_moves: u64,
    merges: u64,
    pair_moves: u64,
    castles: u64,
    promotions: u64,
    mismatches: u64,
}

fn text(value: &Value) -> Result<String, String> {
    value
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| format!("{value} is not a string"))
}

/// Returns what differs between the fixture line and the Rust engine.
fn compare_position(line: &Value, totals: &mut RulesTotals) -> Result<(), String> {
    let femn = text(&line["femn"])?;
    let state = State::from_femn(&femn)?;
    if state.to_femn() != femn {
        return Err(format!("FEMN reads back as {}", state.to_femn()));
    }

    let expected_check = line["inCheck"].as_bool().ok_or("inCheck is missing")?;
    let check = in_check(&state, state.turn);
    if check != expected_check {
        return Err(format!(
            "in check: Rust {check}, TypeScript {expected_check}"
        ));
    }

    let mut pseudo = Vec::new();
    pseudo_moves(&state, &mut pseudo);
    let pseudo_text: Vec<String> = pseudo.iter().map(|mv| mv.text()).collect();
    let expected_pseudo: Vec<String> = line["pseudo"]
        .as_array()
        .ok_or("pseudo is missing")?
        .iter()
        .map(text)
        .collect::<Result<_, _>>()?;
    if pseudo_text != expected_pseudo {
        return Err(format!(
            "moves before the king-safety test:\n  Rust       {pseudo_text:?}\n  TypeScript {expected_pseudo:?}"
        ));
    }

    let mut captures = Vec::new();
    capture_moves(&state, &mut captures);
    let onto_other_color: Vec<_> = pseudo
        .iter()
        .copied()
        .filter(|mv| {
            let target = state.cells[mv.to as usize];
            target != 0 && color(target) != state.turn
        })
        .collect();
    if captures != onto_other_color {
        return Err("capture_moves differs from the captures of pseudo_moves".into());
    }

    let safe: String = pseudo
        .iter()
        .map(|&mv| if is_safe(&state, mv) { '1' } else { '0' })
        .collect();
    let expected_safe = text(&line["safe"])?;
    if safe != expected_safe {
        return Err(format!(
            "safe moves: Rust {safe}, TypeScript {expected_safe}, moves {pseudo_text:?}"
        ));
    }

    let mut legal = Vec::new();
    legal_moves(&state, &mut legal);
    let expected_legal = line["legal"].as_array().ok_or("legal is missing")?;
    let legal_text: Vec<String> = legal.iter().map(|mv| mv.text()).collect();
    let expected_legal_text: Vec<String> = expected_legal
        .iter()
        .map(|entry| text(&entry[0]))
        .collect::<Result<_, _>>()?;
    if legal_text != expected_legal_text {
        return Err(format!(
            "legal moves:\n  Rust       {legal_text:?}\n  TypeScript {expected_legal_text:?}"
        ));
    }
    for (mv, entry) in legal.iter().zip(expected_legal) {
        let after = state.apply(*mv).to_femn();
        let expected_after = text(&entry[1])?;
        if after != expected_after {
            return Err(format!(
                "after {}: Rust {after}, TypeScript {expected_after}",
                mv.text()
            ));
        }
    }

    totals.positions += 1;
    totals.in_check += u64::from(check);
    totals.no_legal_move += u64::from(legal.is_empty());
    totals.pseudo_moves += pseudo.len() as u64;
    totals.legal_moves += legal.len() as u64;
    for mv in &legal {
        totals.merges += u64::from(mv.kind == MERGE);
        totals.castles += u64::from(mv.kind == CASTLE);
        totals.pair_moves += u64::from(second(mv.piece) != 0);
        totals.promotions += u64::from(mv.promotion);
    }
    Ok(())
}

fn rules(args: &[String]) -> ExitCode {
    let target = number_option(args, "--positions", u64::MAX);
    let totals = Mutex::new(RulesTotals::default());

    run_lines(args, "engine-fixtures.ts", &[], &|line| {
        let mut totals = totals.lock().unwrap();
        if totals.positions >= target {
            return false;
        }
        let femn = line["femn"].as_str().unwrap_or("").to_owned();
        if !totals.seen.insert(femn.clone()) {
            return true;
        }
        if let Err(difference) = compare_position(&line, &mut totals) {
            totals.mismatches += 1;
            if totals.mismatches <= 10 {
                eprintln!("MISMATCH at {femn}\n  {difference}");
            }
        }
        if totals.positions > 0 && totals.positions.is_multiple_of(100_000) {
            eprintln!(
                "{} positions, {} mismatches",
                totals.positions, totals.mismatches
            );
        }
        true
    });

    let totals = totals.into_inner().unwrap();
    println!(
        "{} different positions compared, {} mismatches",
        totals.positions, totals.mismatches
    );
    println!(
        "{} in check, {} without a legal move, {} moves before the king-safety test, {} legal moves",
        totals.in_check, totals.no_legal_move, totals.pseudo_moves, totals.legal_moves
    );
    println!(
        "legal moves by kind: {} merges, {} moves of two pieces, {} castles, {} promotions",
        totals.merges, totals.pair_moves, totals.castles, totals.promotions
    );
    let enough = target == u64::MAX || totals.positions >= target;
    if totals.mismatches == 0 && totals.positions > 0 && enough {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

#[derive(Default)]
struct DepthTotals {
    searches: u64,
    same: u64,
    typescript_ms: f64,
    rust_ms: f64,
    rust_nodes: u64,
}

#[derive(Default)]
struct BotTotals {
    by_depth: BTreeMap<u64, DepthTotals>,
    pairs: u64,
    pairs_same: u64,
    pair_typescript_ms: f64,
    pair_rust_ms: f64,
    mismatches: u64,
}

fn weights_of(line: &Value) -> Result<Weights, String> {
    let values = line["weights"].as_array().ok_or("weights are missing")?;
    let mut array = [0.0; 13];
    if values.len() != array.len() {
        return Err("weights need 13 numbers".into());
    }
    for (slot, value) in array.iter_mut().zip(values) {
        *slot = value.as_f64().ok_or("a weight is not a number")?;
    }
    Ok(Weights::from_array(array))
}

/// Replays one game pair of the TypeScript bot. Returns what differs.
fn compare_pair(line: &Value, seed: u64, totals: &Mutex<BotTotals>) -> Result<(), String> {
    let weights = |name: &str| weights_of(&serde_json::json!({ "weights": line[name] }));
    let depth = line["depth"].as_u64().ok_or("depth is missing")? as u32;
    let expected_points = line["points"].as_f64().ok_or("points are missing")?;
    let opening = random_opening(seed as u32).to_femn();
    if opening != text(&line["opening"])? {
        return Err(format!("pair {seed}: Rust opens with {opening}"));
    }

    let start = Instant::now();
    let points = play_pair(&weights("a")?, &weights("b")?, seed as u32, depth);
    let mut totals = totals.lock().unwrap();
    totals.pairs += 1;
    totals.pair_rust_ms += start.elapsed().as_secs_f64() * 1000.0;
    totals.pair_typescript_ms += line["ms"].as_f64().unwrap_or(0.0);
    if points == expected_points {
        totals.pairs_same += 1;
        Ok(())
    } else {
        Err(format!(
            "pair {seed}: Rust {points} points, TypeScript {expected_points}"
        ))
    }
}

/// Repeats one TypeScript search. Returns what differs, if anything.
fn compare_search(line: &Value, totals: &Mutex<BotTotals>) -> Result<(), String> {
    if let Some(seed) = line["pairSeed"].as_u64() {
        return compare_pair(line, seed, totals);
    }
    let femn = text(&line["femn"])?;
    let state = State::from_femn(&femn)?;
    let weights = weights_of(line)?;
    let typescript_ms = line["ms"].as_f64().ok_or("ms is missing")?;
    let expected_move = line["move"].as_str().map(str::to_owned);
    let expected_reached = line["reached"].as_u64();

    if let Some(time_ms) = line["timeMs"].as_f64() {
        let limits = Limits {
            max_depth: 64,
            time_ms,
            now: clock_ms,
        };
        let start = Instant::now();
        let result = choose_move(&state, &weights, limits);
        let rust_ms = start.elapsed().as_secs_f64() * 1000.0;
        let (reached, nodes) = result.map_or((0, 0), |result| (result.depth, result.nodes));
        println!(
            "{femn}\n  {time_ms} ms: TypeScript reaches depth {}, Rust depth {reached} ({nodes} positions, {:.0} per second)",
            expected_reached.unwrap_or(0),
            nodes as f64 / rust_ms * 1000.0
        );
        return Ok(());
    }

    let depth = line["maxDepth"].as_u64().ok_or("maxDepth is missing")?;
    let start = Instant::now();
    let result = choose_move(&state, &weights, Limits::depth(depth as u32));
    let rust_ms = start.elapsed().as_secs_f64() * 1000.0;

    let mut totals = totals.lock().unwrap();
    let depth_totals = totals.by_depth.entry(depth).or_default();
    depth_totals.searches += 1;
    depth_totals.typescript_ms += typescript_ms;
    depth_totals.rust_ms += rust_ms;
    depth_totals.rust_nodes += result.map_or(0, |result| result.nodes);

    let found = result.map(|result| (result.mv.text(), result.score, u64::from(result.depth)));
    let expected = match (expected_move, line["score"].as_f64(), expected_reached) {
        (Some(mv), Some(score), Some(reached)) => Some((mv, score, reached)),
        _ => None,
    };
    if found == expected {
        depth_totals.same += 1;
        Ok(())
    } else {
        Err(format!(
            "depth {depth}: Rust {found:?}, TypeScript {expected:?}"
        ))
    }
}

fn bot(args: &[String]) -> ExitCode {
    let totals = Mutex::new(BotTotals::default());
    let mut script_args = Vec::new();
    for name in ["--positions", "--depths", "--timed", "--pairs"] {
        if let Some(value) = option(args, name) {
            script_args.extend([name.to_owned(), value]);
        }
    }

    run_lines(args, "engine-bot-check.ts", &script_args, &|line| {
        if let Err(difference) = compare_search(&line, &totals) {
            let mut totals = totals.lock().unwrap();
            totals.mismatches += 1;
            if totals.mismatches <= 10 {
                eprintln!("MISMATCH at {}\n  {difference}", line["femn"]);
            }
        }
        true
    });

    let totals = totals.into_inner().unwrap();
    for (depth, depth_totals) in &totals.by_depth {
        let nodes = depth_totals.rust_nodes as f64;
        println!(
            "depth {depth}: {} searches, {} with the same move, score and depth; {:.0} positions searched; TypeScript {:.0} ms ({:.0} positions per second), Rust {:.1} ms ({:.0} positions per second)",
            depth_totals.searches,
            depth_totals.same,
            nodes,
            depth_totals.typescript_ms,
            nodes / depth_totals.typescript_ms * 1000.0,
            depth_totals.rust_ms,
            nodes / depth_totals.rust_ms * 1000.0,
        );
    }
    if totals.pairs > 0 {
        println!(
            "{} game pairs, {} with the same points; TypeScript {:.1} s, Rust {:.2} s",
            totals.pairs,
            totals.pairs_same,
            totals.pair_typescript_ms / 1000.0,
            totals.pair_rust_ms / 1000.0
        );
    }
    println!("{} mismatches", totals.mismatches);
    if totals.mismatches == 0 {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("rules") => rules(&args[1..]),
        Some("bot") => bot(&args[1..]),
        _ => {
            eprintln!(
                "Usage: engine-check rules|bot [--positions <n>] [--generators <n>] [--seed <n>] [--depths 2,3] [--timed <ms>] [--stdin]"
            );
            ExitCode::FAILURE
        }
    }
}
