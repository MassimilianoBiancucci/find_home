"""Lifecycle statuses the app treats specially (the full list lives in config/tags.yaml)."""
from __future__ import annotations

# Out of the running by your own decision: no exact routes, no jobs, no "pets to clarify", not in the active rescore.
# rejected: not for you (a dislike); archived: put away.
STOPPED_STATUSES = ("rejected", "archived")
STOPPED_SQL = "(" + ", ".join(f"'{s}'" for s in STOPPED_STATUSES) + ")"
