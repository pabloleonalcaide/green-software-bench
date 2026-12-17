# green-software-bench

A friendly green software benchmark for Node projects.

It measures how much **energy** common Node.js choices really use, not only how fast they are, and turns the result into a **Software Carbon Intensity (SCI)** score as defined by the [Green Software Foundation](https://sci.greensoftware.foundation/) (ISO/IEC 21031:2024).

> Optimising without measuring is faith. This repo is the measuring part.

## Cases

Each case compares variants of the same job. The first variant is the baseline.

| Case | Job | Variants |
|---|---|---|
| `streams` | Sum a column of a 450 MB CSV | `read-file` (whole file in memory) · `stream-readline` |
| `logging` | Write 1M log events to a file | `console-object` · `console-json` · `pino-sync` · `pino-async` |
| `build` | Compile a generated 20,000-module TypeScript project | `tsc` · `tsc-nocheck` · `esbuild` · `swc` |

Notes on fairness:
- `console-json` writes the same JSON lines as pino, to separate the cost of the format from the cost of the library.
- Log events are handled in batches of 1,000 with a pause to the event loop between them, like a server handling requests. Otherwise an asynchronous logger never gets to write.
- `tsc` type-checks; the other compilers only transpile. `tsc-nocheck` (`--noCheck`) is the like-for-like comparison. TypeScript 7 is the native (Go) compiler.

## Requirements

- macOS on Apple Silicon (energy is read with `powermetrics`, which ships with macOS and needs `sudo`).
- Node.js 26 or newer.
- ~2 GB of free disk for the fixtures and up to ~7 GB of free RAM for the `build` case.

On other platforms you can still compare time, CPU and memory with `--no-energy`.

## Usage

```bash
npm install
npm run setup          # generates the fixtures (deterministic, ~30 s)
sudo -v                # caches your sudo credentials for powermetrics
npm run bench          # ~15-20 min with the defaults
npm run summary        # median table + SCI
```

Options for `npm run bench -- <options>`:

| Option | Default | Meaning |
|---|---|---|
| `--cases` | all | Comma-separated list, e.g. `--cases logging,build` |
| `--runs` | 10 | Measured runs per variant |
| `--warmup` | 1 | Unmeasured runs per variant before starting |
| `--cooldown` | 5 | Seconds of rest before each run |
| `--idle` | 30 | Seconds to measure idle power, before and after |
| `--interval` | 100 | powermetrics sampling interval (ms) |
| `--no-energy` | off | Skip powermetrics (no sudo needed) |

`npm run bench:dry` does a quick two-run check without energy, to make sure everything works.

Options for `npm run summary -- [raw.csv] <options>`: `--intensity` (gCO2eq/kWh, default 132), `--embodied-kg` (default 175) and `--lifetime-years` (default 4).

Results go to `results/`: `raw-*.csv` (one row per run), `meta-*.json` (machine, versions, parameters, idle power) and `summary-*.md`.

The repo includes two runs on a MacBook Pro 14" (M4 Pro, 24 GB), each with 10 runs per variant:

| Run | Status |
|---|---|
| `2026-12-17T10-28-34-644Z` | **Reference.** The measurement window covers every run. |
| `2026-12-16T10-23-09-665Z` | Kept for the record. The window covered only ~85-95% of each run, so absolute energy is ~1-8% lower. The percentages against each baseline are within 1-3 points of the reference run. |

## Method

1. **Idle baseline.** Measure the machine doing nothing for 30 s, before the benchmark and again after it (to see thermal or background drift).
2. **Warm-up.** One unmeasured run per variant.
3. **Measured runs.** Every round runs all variants in a **random order**, with a cooldown before each run. For each run:
   - `powermetrics --samplers cpu_power -i 100 -b 1` samples SoC power (CPU + GPU + ANE) and the runner integrates it over time → **energy (J)**.
   - **The window always covers the whole run.** The workload starts only after the first sample has ended, and the meter stops only after a sample that ends after the workload. The window is therefore up to one sample longer at each end, and the runner warns if it is ever shorter than the run. (Before 2026-12-17 the window covered only ~85-95% of each run; see the 2026-12-16 run above.)
   - `/usr/bin/time -l` gives **wall time, CPU time (user + sys) and peak memory**.
   - **Net energy** = energy − idle power × sampled time. This is what the variants are compared on.
4. **Summary.** Median and interquartile range (p25–p75) per variant.

### SCI

```
SCI = (E × I + M) per R
```

| Term | Value used | Source |
|---|---|---|
| E | Gross energy of one run (kWh). The SCI counts all the energy of the hardware reserved for the software, idle included | measured |
| I | 132 gCO2eq/kWh, Spain's 2025 mean (flow-traced) | [Electricity Maps, Grid in Review 2025](https://www.electricitymaps.com/grid-in-review-2025/spain) |
| M | ~175 kg CO2e (MacBook Pro 14" M4 Pro, life cycle minus use phase) over 4 years, allocated by the run's wall time (≈5 g per hour) | [Apple Product Environmental Report, Oct 2024](https://www.apple.com/environment/pdf/products/notebooks/MacBook_Pro_14-inch_PER_Oct2024.pdf) |
| R | One run of the case | — |

Change `--intensity`, `--embodied-kg` and `--lifetime-years` to match your grid and your machine. Apple's figure already discounts its suppliers' clean-energy programmes, which the SCI does not allow, so the real M is somewhat higher.

## Limitations

- `powermetrics` reports an **estimate** of SoC power. It does not include the display, SSD or the rest of the board, and it is not comparable with Intel/AMD RAPL readings.
- Apple Silicon has performance and efficiency cores; the scheduler's choices add variance. That is why there are many runs and medians.
- Each run is a separate process, so Node's start-up cost is included in every variant equally.
- Results are for one machine. They show the **relative** difference between variants, not universal numbers.

## Adding a case

Create `cases/<name>/case.mjs` (see the comment in [`runner/cases.mjs`](runner/cases.mjs) for its shape) and add it to the list in that file.

## How this was made

This benchmark was built together with AI (Claude Opus 5.5, by Anthropic), which helped plan the cases, write the runner and analyse the results; commits it co-wrote carry a `Co-Authored-By` line. The measurements were run on my own machine, and every result and decision was reviewed by me. The carbon footprint of that AI use, estimated with [claude-carbon](https://github.com/gwittebolle/claude-carbon), is reported in the article that goes with this repo.
