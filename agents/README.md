# Agent experiment: energy of a local coding agent

How much energy does it take a local coding agent to **fix** a bug, and how much of that comes from the context it carries? This folder measures [mini-swe-agent](https://github.com/SWE-agent/mini-swe-agent) running a local model with [Ollama](https://ollama.com) on a Mac, with the same `powermetrics` meter as the rest of the repo.

## What a run is

1. `project/` is a small, correct Node.js library with tests. Each of the 10 tasks in [`tasks.json`](tasks.json) copies it and injects one bug.
2. The agent gets the bug report as a user would write it, and works in an **offline Docker container** (`node:26-slim`, `--network none`) with the copy mounted at `/testbed`.
3. `powermetrics` samples the SoC power for the whole run: agent start-up, every model call and every command, until the container is removed.
4. After the window closes, the **original tests** are run against the agent's code (any edit to the tests is undone first). A task is solved only if they pass.

Variants: two models (`qwen3:8b`, `qwen3:14b`) × two context strategies:

- `full`: every model call gets the whole history (mini-swe-agent's `FullContext`).
- `truncate`: once the context nears ~3.7k tokens, the oldest turns are dropped down to ~2k (`TruncateContext` with a 4096-token window). The system prompt and the task are always kept.

## Settings, and why

| Setting | Value | Why |
|---|---|---|
| Agent | mini-swe-agent 3.1.0, bash only, no edit tool | Its own classes, with our prompts and limits, and a subclass that records timings. Small models struggle with `sed`, and that is part of the result |
| Actions | Text blocks, not native tool calls | With tool calls, Ollama silently drops a call whose JSON does not parse, and the step comes back empty |
| Thinking | Off (`think: false`) | Shorter, comparable runs. Thinking is a separate variable |
| Ollama context (`num_ctx`) | 16384 for every variant | The full history always fits; only the agent decides what to send |
| Temperature | 0 | As deterministic as the runtime allows |
| Limits | 25 steps, 1024 tokens per step, 180 s per call, 900 s per run | A failed run stops at 25 steps: its energy depends on this limit |
| Model loading | One warm-up per model, kept in memory | No run pays for loading the model |
| Order | Runs of each model shuffled with a fixed seed | Avoids drift and ordering effects |

The task descriptions say what is wrong and which function is involved, and the prompt tells the agent where the code and tests are. They do not say how to fix it.

## Running it

Requirements: macOS on Apple Silicon, Docker running, Ollama, Python 3.10+.

```bash
brew install ollama && ollama serve          # in its own terminal
ollama pull qwen3:8b && ollama pull qwen3:14b
docker pull node:26-slim
python3.13 -m venv agents/.venv && agents/.venv/bin/pip install 'mini-swe-agent==3.1.0'
node agents/check-tasks.mjs                  # every bug must make the tests fail
```

Dry run, no energy and no sudo:

```bash
node agents/run.mjs --no-energy --reps 1 --contexts full
```

Measured series (about 3 h with 3 repetitions):

```bash
node agents/run.mjs --reps 3
```

### powermetrics without a password

A measured series lasts longer than macOS keeps your `sudo` password cached. Instead of caching it, you can allow **only** `powermetrics` to run as root without a password. This changes your system's sudo configuration, so read it before you add it, and remove it when you are done:

```bash
sudo visudo -f /etc/sudoers.d/powermetrics
```

with this single line (your user name instead of `YOUR_USER`):

```
YOUR_USER ALL=(root) NOPASSWD: /usr/bin/powermetrics
```

To remove it: `sudo rm /etc/sudoers.d/powermetrics`.

### Before measuring

Plug in the charger, close other apps, and stop anything else using the CPU, such as other Docker containers. The runner measures idle power at the start and at the end, and subtracts it.

## Output

`results/agents/` gets, per series:

- `raw-<id>.jsonl`: one line per run, with whether it was solved, model calls, tokens, wall time, energy (total and idle-subtracted), and the energy of each step split into model calls and commands;
- `meta-<id>.json`: machine, versions, settings and idle power;
- `trajectories-<id>/`: the full conversation of every run.

## Limitations

- One machine, two models from one family, ten small tasks written for this experiment.
- `powermetrics` measures the chip (CPU + GPU + ANE), not the display or the rest of the board.
- The step limit caps the energy of failed runs. With a higher limit they would cost more.
- Docker on macOS runs inside a Linux VM; its overhead is part of every run, the same for all variants.
