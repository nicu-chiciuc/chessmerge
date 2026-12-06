//! Tunes the bot's scoring numbers by self-play (SPSA, the method Stockfish's
//! fishtest uses). Each step plays a game pair from a random opening between
//! the current numbers moved a little up and the same numbers moved a little
//! down, then moves the numbers toward the side that won.
//!
//!   tune-bot tune <state.json> <hours> [--threads <n>] [--depth <n>]
//!   tune-bot match <state.json> <pairs> [--threads <n>] [--depth <n>]
//!
//! `tune` continues from <state.json> when it exists. `match` plays the
//! averaged tuned numbers against the default numbers one turn deeper than
//! `--depth`. `--depth` is the tuning depth (2 when left out) and `--threads`
//! the number of games played at once (all cores but five when left out).

use std::fmt::Write as _;
use std::process::ExitCode;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use chessmerge_engine::bot::{WEIGHT_NAMES, Weights};
use chessmerge_engine::selfplay::{Random, play_pair};
use serde_json::Value;

/// Every number but `pawn`, which fixes the scale.
const TUNED: std::ops::Range<usize> = 1..13;

/// How far each number moves for a test, in hundredths of a pawn.
fn perturbation(index: usize) -> f64 {
    if index <= 4 { 20.0 } else { 5.0 }
}

fn clamp(index: usize, value: f64) -> f64 {
    if index <= 4 {
        value.clamp(50.0, 2000.0)
    } else {
        value.clamp(-200.0, 200.0)
    }
}

/// The default numbers with every tuned number replaced.
fn map_weights(value: impl Fn(usize) -> f64) -> [f64; 13] {
    let mut result = Weights::DEFAULT.to_array();
    for index in TUNED {
        result[index] = value(index);
    }
    result
}

struct HistoryEntry {
    at: String,
    steps: u64,
    weights: [f64; 13],
}

struct TuningState {
    weights: [f64; 13],
    steps: u64,
    /// Sum of `weights` over the steps after the first 2000.
    average_sum: [f64; 13],
    average_count: u64,
    pairs_for_plus: u64,
    history: Vec<HistoryEntry>,
}

fn read_weights(value: &Value) -> Result<[f64; 13], String> {
    let mut weights = [0.0; 13];
    for (slot, name) in weights.iter_mut().zip(WEIGHT_NAMES) {
        *slot = value[name]
            .as_f64()
            .ok_or_else(|| format!("the state has no number for {name}"))?;
    }
    Ok(weights)
}

fn read_count(value: &Value, name: &str) -> Result<u64, String> {
    value[name]
        .as_u64()
        .ok_or_else(|| format!("the state has no count for {name}"))
}

fn load_state(path: &str) -> Result<TuningState, String> {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(TuningState {
                weights: Weights::DEFAULT.to_array(),
                steps: 0,
                average_sum: map_weights(|_| 0.0),
                average_count: 0,
                pairs_for_plus: 0,
                history: Vec::new(),
            });
        }
        Err(error) => return Err(format!("cannot read {path}: {error}")),
    };
    let parsed: Value =
        serde_json::from_str(&text).map_err(|error| format!("cannot parse {path}: {error}"))?;
    let history = parsed["history"]
        .as_array()
        .ok_or("the state has no history")?
        .iter()
        .map(|entry| {
            Ok(HistoryEntry {
                at: entry["at"]
                    .as_str()
                    .ok_or("a history entry has no time")?
                    .to_owned(),
                steps: read_count(entry, "steps")?,
                weights: read_weights(&entry["weights"])?,
            })
        })
        .collect::<Result<_, String>>()?;
    Ok(TuningState {
        weights: read_weights(&parsed["weights"])?,
        steps: read_count(&parsed, "steps")?,
        average_sum: read_weights(&parsed["averageSum"])?,
        average_count: read_count(&parsed, "averageCount")?,
        pairs_for_plus: read_count(&parsed, "pairsForPlus")?,
        history,
    })
}

/// A number as JSON. Whole numbers print without a fraction, as JavaScript
/// prints them, and every number reads back to the same value.
fn number(value: f64) -> String {
    if value == 0.0 {
        "0".to_owned()
    } else {
        format!("{value}")
    }
}

/// `weights` as a JSON object. `indent` is the indentation of its fields, or
/// `None` for one line.
fn weights_json(weights: &[f64; 13], indent: Option<usize>) -> String {
    let mut text = String::from("{");
    for (index, (name, value)) in WEIGHT_NAMES.iter().zip(weights).enumerate() {
        if index > 0 {
            text.push(',');
        }
        match indent {
            Some(indent) => write!(text, "\n{:indent$}\"{name}\": {}", "", number(*value)),
            None => write!(text, "\"{name}\":{}", number(*value)),
        }
        .unwrap();
    }
    if let Some(indent) = indent {
        write!(text, "\n{:1$}", "", indent - 2).unwrap();
    }
    text.push('}');
    text
}

/// The state as `JSON.stringify(state, null, 2)` lays it out.
fn state_json(state: &TuningState) -> String {
    let mut text = String::new();
    writeln!(text, "{{").unwrap();
    writeln!(
        text,
        "  \"weights\": {},",
        weights_json(&state.weights, Some(4))
    )
    .unwrap();
    writeln!(text, "  \"steps\": {},", state.steps).unwrap();
    writeln!(
        text,
        "  \"averageSum\": {},",
        weights_json(&state.average_sum, Some(4))
    )
    .unwrap();
    writeln!(text, "  \"averageCount\": {},", state.average_count).unwrap();
    writeln!(text, "  \"pairsForPlus\": {},", state.pairs_for_plus).unwrap();
    if state.history.is_empty() {
        writeln!(text, "  \"history\": []").unwrap();
    } else {
        writeln!(text, "  \"history\": [").unwrap();
        for (index, entry) in state.history.iter().enumerate() {
            writeln!(text, "    {{").unwrap();
            writeln!(text, "      \"at\": {},", Value::String(entry.at.clone())).unwrap();
            writeln!(text, "      \"steps\": {},", entry.steps).unwrap();
            writeln!(
                text,
                "      \"weights\": {}",
                weights_json(&entry.weights, Some(8))
            )
            .unwrap();
            let comma = if index + 1 < state.history.len() {
                ","
            } else {
                ""
            };
            writeln!(text, "    }}{comma}").unwrap();
        }
        writeln!(text, "  ]").unwrap();
    }
    writeln!(text, "}}").unwrap();
    text
}

fn averaged_weights(state: &TuningState) -> [f64; 13] {
    if state.average_count == 0 {
        return state.weights;
    }
    // `Math.round`: halves round up.
    map_weights(|index| (state.average_sum[index] / state.average_count as f64 + 0.5).floor())
}

fn epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("the clock is after 1970")
        .as_millis() as u64
}

/// The time as `Date.prototype.toISOString` prints it.
fn iso_time(epoch_ms: u64) -> String {
    let ms = epoch_ms % 1000;
    let seconds = epoch_ms / 1000;
    let (second, minute, hour) = (seconds % 60, seconds / 60 % 60, seconds / 3600 % 24);
    // Days since 1970-01-01 to a date, by Howard Hinnant's `civil_from_days`.
    let days = seconds / 86_400 + 719_468;
    let era = days / 146_097;
    let day_of_era = days % 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    let month = if shifted_month < 10 {
        shifted_month + 3
    } else {
        shifted_month - 9
    };
    let year = year_of_era + era * 400 + u64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{ms:03}Z")
}

fn save(state: &mut TuningState, path: &str) {
    let at = iso_time(epoch_ms());
    let averaged = averaged_weights(state);
    state.history.push(HistoryEntry {
        at: at.clone(),
        steps: state.steps,
        weights: averaged,
    });
    std::fs::write(path, state_json(state)).expect("the state file can be written");
    println!(
        "{at} steps {} averaged {}",
        state.steps,
        weights_json(&averaged, None)
    );
}

struct Tuning {
    state: TuningState,
    random: Random,
}

fn tune(path: &str, hours: f64, threads: usize, depth: u32) -> Result<(), String> {
    let start = Instant::now();
    let deadline = start + Duration::from_secs_f64(hours * 3600.0);
    let tuning = Mutex::new(Tuning {
        state: load_state(path)?,
        random: Random::new(epoch_ms() as u32),
    });
    let first_step = tuning.lock().unwrap().state.steps;

    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| {
                while Instant::now() < deadline {
                    let (signs, plus, minus, seed) = {
                        let mut tuning = tuning.lock().unwrap();
                        let mut signs = [0.0; 13];
                        for index in TUNED {
                            signs[index] = if tuning.random.number() < 0.5 {
                                -1.0
                            } else {
                                1.0
                            };
                        }
                        let weights = &tuning.state.weights;
                        let plus = map_weights(|index| {
                            weights[index] + signs[index] * perturbation(index)
                        });
                        let minus = map_weights(|index| {
                            weights[index] - signs[index] * perturbation(index)
                        });
                        let seed = (tuning.random.number() * 2_147_483_648.0) as u32;
                        (signs, plus, minus, seed)
                    };

                    let points_for_plus = play_pair(
                        &Weights::from_array(plus),
                        &Weights::from_array(minus),
                        seed,
                        depth,
                    );

                    let mut tuning = tuning.lock().unwrap();
                    let state = &mut tuning.state;
                    let outcome = points_for_plus - 1.0; // -1 .. 1
                    // Large steps first, smaller steps as the numbers settle.
                    let learning_rate = 0.02 * (5000.0 / (5000.0 + state.steps as f64)).powf(0.6);
                    if outcome > 0.0 {
                        state.pairs_for_plus += 1;
                    }
                    for index in TUNED {
                        state.weights[index] = clamp(
                            index,
                            state.weights[index]
                                + learning_rate
                                    * outcome
                                    * signs[index]
                                    * perturbation(index)
                                    * 2.0,
                        );
                    }
                    state.steps += 1;
                    // Average only the later part of the run, after the start drifts out.
                    if state.steps > 2000 {
                        state.average_count += 1;
                        for index in TUNED {
                            state.average_sum[index] += state.weights[index];
                        }
                    }
                    if state.steps.is_multiple_of(500) {
                        save(state, path);
                    }
                }
            });
        }
    });

    let mut tuning = tuning.into_inner().unwrap();
    save(&mut tuning.state, path);
    let pairs = tuning.state.steps - first_step;
    let seconds = start.elapsed().as_secs_f64();
    println!(
        "{pairs} game pairs in {seconds:.0} s with {threads} threads at depth {depth}: {:.2} pairs per second",
        pairs as f64 / seconds
    );
    Ok(())
}

fn play_match(path: &str, pairs: u64, threads: usize, depth: u32) -> Result<(), String> {
    let tuned = averaged_weights(&load_state(path)?);
    let next_seed = AtomicU64::new(1);
    // Twice the points, so the sum stays a whole number.
    let double_points = AtomicU64::new(0);
    let played = AtomicU64::new(0);

    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| {
                loop {
                    let seed = next_seed.fetch_add(1, Ordering::Relaxed);
                    if seed > pairs {
                        break;
                    }
                    let points = play_pair(
                        &Weights::from_array(tuned),
                        &Weights::DEFAULT,
                        seed as u32,
                        depth + 1,
                    );
                    double_points.fetch_add((points * 2.0) as u64, Ordering::Relaxed);
                    played.fetch_add(2, Ordering::Relaxed);
                }
            });
        }
    });

    let points = double_points.into_inner() as f64 / 2.0;
    let played = played.into_inner();
    let share = points / played as f64;
    let elo = -400.0 * (1.0 / share - 1.0).log10();
    println!(
        "tuned scored {} of {played} games ({:.1}%, about {elo:.0} Elo) against the default numbers",
        number(points),
        share * 100.0
    );
    println!("{}", weights_json(&tuned, None));
    Ok(())
}

const USAGE: &str = "Usage: tune-bot tune <state.json> <hours> | match <state.json> <pairs>, each with [--threads <n>] [--depth <n>]";

fn run() -> Result<(), String> {
    let mut plain = Vec::new();
    let mut threads = std::thread::available_parallelism()
        .map_or(1, |cores| cores.get().saturating_sub(5).max(1));
    let mut depth = 2;
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--threads" | "--depth" => {
                let value: u32 = args
                    .next()
                    .and_then(|text| text.parse().ok())
                    .filter(|&value| value > 0)
                    .ok_or_else(|| format!("{arg} needs a number above 0"))?;
                if arg == "--threads" {
                    threads = value as usize;
                } else {
                    depth = value;
                }
            }
            _ => plain.push(arg),
        }
    }

    let [command, path, amount] = plain.as_slice() else {
        return Err(USAGE.to_owned());
    };
    match command.as_str() {
        "tune" => {
            let hours = amount
                .parse()
                .map_err(|_| "hours must be a number".to_owned())?;
            tune(path, hours, threads, depth)
        }
        "match" => {
            let pairs = amount
                .parse()
                .map_err(|_| "pairs must be a whole number".to_owned())?;
            play_match(path, pairs, threads, depth)
        }
        _ => Err(USAGE.to_owned()),
    }
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}
