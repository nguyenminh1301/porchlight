"""Check repository structure, agent instruction mirrors, workspace ignore rules and text hygiene."""

from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
WORKSPACE_FOLDERS = ("plans", "progress", "reports", "scripts", "tmp")
# Files the project's own stack needs (for example package.json or pyproject.toml).
STACK_FILES: list[str] = []
REQUIRED = [
    "README.md", "LICENSE", "CHANGELOG.md", "AGENTS.md", "CLAUDE.md", ".gitignore", ".env.example",
    "docs/DESIGN.md", "docs/MASTER_PLAN.md",
    ".github/git-policy.json", ".github/pull_request_template.md", ".github/workflows/pr-lint.yml", ".github/workflows/ci.yml",
    ".workspace/README.md", ".workspace/.gitignore",
    *[f".workspace/{folder}/.gitkeep" for folder in WORKSPACE_FOLDERS],
    *STACK_FILES,
]
BANNED_TEXT = ("co-authored-by", "generated with")
# Files that define the attribution ban quote the banned text on purpose.
BAN_DEFINITIONS = (".agents/", ".claude/", "scripts/check_git.py", "scripts/check_repository.py")
# Setup placeholders look like Porchlight; GitHub expressions (${{ github.ref }}) do not match.
PLACEHOLDER = re.compile(r"\{\{[A-Z][A-Z0-9_]*\}\}")
BINARY = {".png", ".jpg", ".jpeg", ".ico", ".gif", ".webp", ".woff", ".woff2", ".pdf", ".mp4", ".zip"}


def tree(folder):
    base = ROOT / folder
    return {str(p.relative_to(base)): p.read_bytes() for p in base.rglob("*") if p.is_file()}


def main():
    errors = [f"Missing required file: {name}" for name in REQUIRED if not (ROOT / name).is_file()]
    agents, claude = tree(".agents"), tree(".claude")
    if agents.keys() != claude.keys():
        errors.append("Agent rule and skill mirrors must contain the same files")
    errors += [f"Agent instruction mirrors differ: {n}" for n in agents.keys() & claude.keys() if agents[n] != claude[n]]

    scratch = [f".workspace/{folder}/nested/note.md" for folder in WORKSPACE_FOLDERS]
    structure = [name for name in REQUIRED if name.startswith(".workspace/")]
    result = subprocess.run(
        ["git", "check-ignore", "--no-index", "--stdin", "-z"], cwd=ROOT,
        input=("\0".join(scratch + structure) + "\0").encode(), capture_output=True,
    )
    if set(filter(None, result.stdout.decode().split("\0"))) != set(scratch):
        errors.append("Workspace ignore rules must keep structure files and exclude working content")
    if subprocess.run(["git", "check-ignore", "-q", "--no-index", ".env"], cwd=ROOT).returncode != 0:
        errors.append(".env must be ignored")

    listed = subprocess.run(["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
                            cwd=ROOT, capture_output=True, check=True).stdout.decode()
    for name in filter(None, listed.split("\0")):
        path = ROOT / name
        if not path.is_file() or path.suffix.lower() in BINARY:
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        if PLACEHOLDER.search(text):
            errors.append(f"Unfilled setup placeholder: {name}")
        if not name.startswith(BAN_DEFINITIONS) and any(b in text.lower() for b in BANNED_TEXT):
            errors.append(f"Attribution text found: {name}")

    for error in errors:
        print(f"ERROR: {error}", file=sys.stderr)
    if errors:
        return 1
    print("Repository checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
