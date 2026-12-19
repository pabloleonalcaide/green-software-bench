"""Runs mini-swe-agent once on one task, with a local model served by Ollama.

The agent's shell commands run in an offline Docker container with the task's
workspace mounted at /testbed. Prints one JSON line with the outcome; the
per-step timings (for matching against powermetrics) go to --out.

Usage:
  agents/.venv/bin/python agents/agent.py --workspace DIR --issue TEXT \
      --model qwen3:8b --context full|truncate --out FILE.json
"""

import argparse
import json
import subprocess
import time
from pathlib import Path

from minisweagent.agents.default import DefaultAgent
from minisweagent.environments.docker import DockerEnvironment
from minisweagent.models.litellm_textbased_model import LitellmTextbasedModel

OLLAMA_URL = "http://localhost:11434"
IMAGE = "node:26-slim"
NUM_CTX = 16384
"""Context window Ollama allocates. The same for every variant, so the full history always fits."""
TRUNCATE_WINDOW = 4096
"""Window the 'truncate' variant manages: past ~90% of it, older turns are dropped down to ~50%."""
STEP_LIMIT = 25
MAX_TOKENS_PER_STEP = 1024
REQUEST_TIMEOUT_S = 180
WALL_TIME_LIMIT_S = 900

# Actions go in a fenced block in plain text, not as native tool calls: with
# tool calls, Ollama silently drops a call whose JSON arguments do not parse
# (common with sed commands full of quotes), and the step comes back empty.
SYSTEM_TEMPLATE = """You are a careful software engineer working in a Linux shell.
Every response must contain a short explanation and exactly ONE bash command in this format:

```mswea_bash_command
your_command_here
```"""

INSTANCE_TEMPLATE = """Fix this bug in the JavaScript project in /testbed:

{{task}}

Work step by step: find the relevant code, make the smallest fix, and check it.
The project uses Node.js with no dependencies: source files are ES modules (`.mjs`) in src/, tests are in test/,
and `node --test` runs them. There is no network access.
Every command runs in a new shell, from /testbed. Edit files with tools such as `sed -i` or `cat <<'EOF' > file`.

When the fix is done, run exactly `echo COMPLETE_TASK_AND_SUBMIT_FINAL_OUTPUT` on its own.
After that command you cannot continue."""


class TimedAgent(DefaultAgent):
    """DefaultAgent that records when each model call and each command batch starts and ends."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.timings: list[dict] = []

    def query(self) -> dict:
        start = time.time()
        message = None
        try:
            message = super().query()
            return message
        finally:
            usage = ((message or {}).get("extra", {}).get("response") or {}).get("usage") or {}
            self.timings.append(
                {
                    "kind": "model",
                    "start": start,
                    "end": time.time(),
                    "prompt_tokens": usage.get("prompt_tokens"),
                    "completion_tokens": usage.get("completion_tokens"),
                }
            )

    def execute_actions(self, message: dict) -> list[dict]:
        start = time.time()
        try:
            return super().execute_actions(message)
        finally:
            self.timings.append({"kind": "tools", "start": start, "end": time.time()})


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--workspace", required=True)
    parser.add_argument("--issue", required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--context", choices=["full", "truncate"], required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    model = LitellmTextbasedModel(
        model_name=f"ollama_chat/{args.model}",
        model_kwargs={
            "api_base": OLLAMA_URL,
            "temperature": 0,
            "num_ctx": NUM_CTX,
            "think": False,
            # Without a cap, a model stuck in a repetition loop never returns,
            # and the wall-time limit is only checked between steps.
            "max_tokens": MAX_TOKENS_PER_STEP,
            "timeout": REQUEST_TIMEOUT_S,
        },
        cost_tracking="ignore_errors",
        context_window=TRUNCATE_WINDOW,
    )
    context = {"context_class": "full"} if args.context == "full" else {"context_class": "truncate"}

    env = DockerEnvironment(
        image=IMAGE,
        cwd="/testbed",
        run_args=["--rm", "--network", "none", "-v", f"{Path(args.workspace).resolve()}:/testbed"],
        timeout=60,
        interpreter=["bash", "-c"],
        env={"PAGER": "cat", "MANPAGER": "cat", "NO_COLOR": "1"},
    )

    agent = TimedAgent(
        model,
        env,
        system_template=SYSTEM_TEMPLATE,
        instance_template=INSTANCE_TEMPLATE,
        step_limit=STEP_LIMIT,
        wall_time_limit_seconds=WALL_TIME_LIMIT_S,
        cost_limit=0,
        output_path=Path(args.out + ".partial"),
        context=context,
    )
    started = time.time()
    try:
        result = agent.run(args.issue)
    finally:
        # The library stops the container in the background; remove it now so
        # nothing keeps running after the measurement window.
        if env.container_id:
            subprocess.run(["docker", "rm", "-f", env.container_id], capture_output=True)
    ended = time.time()

    trajectory = agent.serialize()
    model_steps = [t for t in agent.timings if t["kind"] == "model"]
    summary = {
        "exit_status": result.get("exit_status", ""),
        "model_calls": agent.n_calls,
        "prompt_tokens": sum(t["prompt_tokens"] or 0 for t in model_steps),
        "completion_tokens": sum(t["completion_tokens"] or 0 for t in model_steps),
        "max_prompt_tokens": max((t["prompt_tokens"] or 0 for t in model_steps), default=0),
        "truncations": trajectory.get("info", {}).get("context", {}).get("n_truncations", 0),
        "start": started,
        "end": ended,
    }
    Path(args.out).write_text(json.dumps({"summary": summary, "timings": agent.timings, "trajectory": trajectory}, indent=1, default=str))
    print(json.dumps(summary))


if __name__ == "__main__":
    main()
