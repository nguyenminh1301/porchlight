# .workspace

Per-developer working directory for agent tasks. Working content is not tracked by Git; only this guide, the ignore policy and the five baseline directory placeholders are tracked.
Each developer maintains their own copy.

## Folder guide

| Folder | Purpose |
|--------|---------|
| `plans/` | Upcoming work not yet started: detailed phase plans, task breakdowns |
| `progress/` | Active session state: the project status page and progress files for ongoing tasks |
| `reports/` | Completed outputs: research, measurements, PR descriptions, summaries |
| `scripts/` | One-off scripts for the current task; reusable project tooling belongs in tracked root `scripts/` |
| `tmp/` | Scratch space, including worker prompts and logs under `tmp/workers/`; do not rely on these persisting |

## First-time guidance for an agent arriving with no context

1. Read this file.
2. Read `progress/project_progress.md` for the current phase, then any `*_progress.md` file for the current task.
3. Scan `plans/` for pending work that has not yet started.

## Notes

- Agents may create subfolders freely within any of the five top-level folders.
- Write file names and content as if explaining to a colleague who has no prior session context.
- Prefer descriptive names: `{task-name}_progress.md`, `{task-name}_plan.md`, `{topic}_report.md`.
- `progress/project-status.html` is the owner's status page. Update its data block whenever a task's state changes, a blocker appears, or the owner must act.

## Tracked structure and private content

The root `.gitignore` must not exclude `.workspace/` wholesale.
The nested `.workspace/.gitignore` tracks only this README, its own policy and the five `.gitkeep` placeholders.
A pending plan or another task's progress file is context, not authorization to resume that work.
