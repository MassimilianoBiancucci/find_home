#!/usr/bin/env python3
"""A stand-in for `claude -p` in the Chat page tests (FINDHOME_CLAUDE_BIN). It reads the prompt and the session flags
from argv, saves its argv in the run folder (argv.json) and prints a stream-json `system` line and a `result` line
with `structured_output`, as the real CLI does with --json-schema. A prompt containing BAD_OUTPUT returns an output
that does not fit the schema."""
import json
import os
import sys
from pathlib import Path

argv = sys.argv[1:]


def flag(name):
    return argv[argv.index(name) + 1] if name in argv else None


prompt = flag("-p") or ""
session = flag("--resume") or flag("--session-id")
run_dir = os.environ.get("FINDHOME_RUN_DIR")
if run_dir:
    Path(run_dir, "argv.json").write_text(json.dumps(argv))
if "BAD_OUTPUT" in prompt:
    out = {"message": {"body": 5}}
elif "# Task: find what to ask" in prompt:
    out = {"alerts": {"language": "sv", "summary": "Two things to ask.", "alerts": [
        {"kind": "contradiction", "topic": "costs", "text": "Rent in the text differs", "evidence": "hyra 8 500",
         "question": "What is the total monthly cost?"},
        {"kind": "red_flag", "topic": "household", "text": "Prefers companies", "evidence": "gärna företag"},
        {"kind": "answered", "topic": "viewing", "text": "Viewing dates are given", "usual_question_id": "viewing"}]}}
else:
    n = prompt.count("shorter")
    out = {"message": {"language": "sv", "body": "Hej! Jag heter Alex. [age]" + " kort" * n, "translation": None,
                       "translation_language": None, "placeholders": ["[age]"], "asked": ["total monthly cost"]}}
print(json.dumps({"type": "system", "subtype": "init", "session_id": session, "tools": ["StructuredOutput"]}))
print(json.dumps({"type": "result", "subtype": "success", "is_error": False, "num_turns": 2, "total_cost_usd": 0.0125,
                  "session_id": session, "result": "", "structured_output": out}))
