# Skills - Porchlight

These skills are installed in the owner's agent tool. Load the matching skill before the work it covers; if a skill is missing, say so once and continue with the rule text below.

| Skill | Load it when | What it changes |
|-------|--------------|-----------------|
| `superpowers:brainstorming` | Before designing a new feature or changing behaviour | Clarify intent and options with the owner before writing code |
| `superpowers:writing-plans` | Writing a phase plan in `.workspace/plans/` | Small tasks with exact files, interfaces and tests, so a worker can execute them |
| `superpowers:systematic-debugging` | Any bug, failing test or unexpected behaviour | Find the root cause before proposing a fix |
| `superpowers:test-driven-development` | Implementing a feature or bugfix | Failing test first |
| `superpowers:verification-before-completion` | Before saying done, fixed or passing, and before committing | Run the checks and quote the output |
| `superpowers:requesting-code-review` | Before merging a large or security-sensitive change | An independent review pass |
| `graphify` | Any question about the codebase's structure, callers or impact | Query the graph in `graphify-out/` before raw file searches; rebuild it with `/graphify . --update` after large changes |
| `humanizer` | Writing English prose others will read: README, docs, PR descriptions, CHANGELOG, issues, release notes | Plain, specific sentences without filler or inflated claims |

## Notes

- Skills set the process; these rules still win where they disagree (for example, a skill that suggests a worktree or a commit body is overridden by `git_workflow.md`).
- `graphify-out/` is generated and ignored by Git.
- Never let a skill's template add AI attribution to anything tracked or published (`base.md` §6).
