# Workers - Porchlight

## Roles

- **Orchestrator**: the agent session the owner talks to. It writes the phase plan, splits it into worker tasks, writes each worker prompt, reviews every result, runs verification, commits, opens PRs, asks the owner for spending approval and keeps the status page current. Only the orchestrator commits or pushes.
- **Worker** (a Claude subagent): implements one task from the phase plan. Most implementation work goes to workers, so the orchestrator spends its effort on planning, hard problems and review.
- The orchestrator does a task itself only when it is small (a few lines), needs judgment across the whole design, or a worker failed it twice.

## Worker invocation

Dispatch the worker with the agent tool's subagent (general-purpose type), giving it the full prompt from `.workspace/tmp/workers/<task-name>_prompt.md`. Run long tasks in the background and wait for the completion notice instead of polling. The subagent reads the same rules as the orchestrator.

- Run several workers at once only when their tasks touch disjoint files.
- A worker that has produced nothing after 20 minutes is stopped and reported.

## Worker prompt contents

Every prompt contains, in this order:

1. "Read AGENTS.md and the rules it lists before doing anything."
2. The task: goal, files to create or modify, exact interfaces (names, signatures, types) and the tests that prove it, copied from the phase plan.
3. Constraints: stay inside the listed files; no new dependencies unless the task names them; no live paid or network calls in tests; never read or print `.env`.
4. Forbidden: `git commit`, `git push`, branch changes, paid actions, deploying.
5. Done means: the task's tests and the area's verification pass. End with a short report: files changed, commands run with their results, anything left open.

Save each prompt in `.workspace/tmp/workers/<task-name>_prompt.md` and its output in `<task-name>.log`, so a later session can see what was asked.

## Review gate (orchestrator)

A worker's report is a claim, not evidence.

1. Read the diff (`git diff`, `git status`) and check it stays inside the task's files and matches the plan's interfaces.
2. Run the verification for the changed area yourself.
3. For security-sensitive changes, try to break it (bad input, bypass paths, missing auth) before accepting it.
4. Fix small defects directly; send larger ones back to a worker with a focused prompt; after two failed rounds, take the task over.
5. Commit only at the end of a logical unit (see `git_workflow.md`), never per worker run.
6. Update the task's progress file and the status page.
