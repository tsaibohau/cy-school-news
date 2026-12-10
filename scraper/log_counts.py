"""Count-only log lines for the public GitHub Actions log.

The repository is public, so anyone can read the Actions log. Scripts must not
print announcement titles, URLs, announcement IDs, school codes or exception
messages (requests puts the URL in its message). On failure they only add the
exception class name here, and one summary line is printed at the end, e.g.

    [warn] detail fetch failed: ConnectionError=2, HTTPError=1
"""
from __future__ import annotations

import sys
from collections import Counter

_COUNTS: dict[tuple[str, str], Counter] = {}


def error_kind(error) -> str:
    """The exception class name only; never str(error)."""
    return type(error).__name__


def add(label: str, kind: str, n: int = 1, level: str = "warn") -> None:
    """Count n occurrences of kind under a fixed, school-neutral label."""
    if n <= 0:
        return
    _COUNTS.setdefault((level, label), Counter())[kind] += n


def add_error(label: str, error) -> None:
    add(label, error_kind(error))


def lines() -> list[str]:
    return [f"[{level}] {label}: " + ", ".join(f"{kind}={count}" for kind, count in sorted(counts.items()))
            for (level, label), counts in _COUNTS.items() if counts]


def flush(file=None) -> None:
    """Print one line per label and clear the counts (safe to call twice)."""
    for line in lines():
        print(line, file=file or sys.stderr, flush=True)
    _COUNTS.clear()


def clear() -> None:
    _COUNTS.clear()
