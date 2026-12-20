"""Scan every commit in Git history for secret-shaped text and committed env files.

Findings name the commit, file and pattern, never the matched text.
Add project-specific key shapes to SECRET_PATTERNS.
"""

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SECRET_PATTERNS = {
    "AWS access key id": re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    "Google API key": re.compile(r"\bAIza[0-9A-Za-z_-]{35}\b"),
    "GitHub token": re.compile(r"\bgh[pousr]_[A-Za-z0-9]{36,}\b"),
    "Slack token": re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}"),
    "Stripe live key": re.compile(r"\b[rs]k_live_[A-Za-z0-9]{20,}"),
    "Twilio account or API key SID": re.compile(r"\b(?:AC|SK)[0-9a-f]{32}\b"),
    "Secret key starting with sk-": re.compile(r"\bsk-[A-Za-z0-9_-]{20,}"),
    "Private key block": re.compile(r"-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----"),
}
# Files that contain fake key shapes on purpose (this scanner's own patterns, test fixtures).
IGNORED_FILES = {"scripts/check_secrets.py"}


def is_env_file(path):
    name = path.rsplit("/", 1)[-1]
    return (name == ".env" or name.startswith(".env.")) and name != ".env.example"


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True,
                          encoding="utf-8", errors="replace", check=True).stdout


def main():
    if subprocess.run(["git", "rev-parse", "--verify", "-q", "HEAD"], cwd=ROOT, capture_output=True).returncode:
        print("check-secrets: no commits yet.")
        return 0
    hits = set()
    commit = file = ""
    for line in git("log", "--all", "-p", "--no-color", "--format=commit %H").splitlines():
        if line.startswith("commit "):
            commit, file = line[7:47], ""
        elif line.startswith("diff --git "):
            file = line[line.rfind(" b/") + 3:]
        elif line.startswith("+") and not line.startswith("+++") and file not in IGNORED_FILES:
            for name, pattern in SECRET_PATTERNS.items():
                if pattern.search(line):
                    hits.add((commit[:10], file, name))
    commit = ""
    for line in git("log", "--all", "--name-only", "--format=%H").splitlines():
        if re.fullmatch(r"[0-9a-f]{40}", line):
            commit = line
        elif line and is_env_file(line):
            hits.add((commit[:10], line, "Environment file committed"))
    for hit in sorted(hits):
        print(f"SECRET: {hit[0]} {hit[1]}: {hit[2]}", file=sys.stderr)
    if hits:
        return 1
    print("check-secrets: no secrets found in the Git history.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
