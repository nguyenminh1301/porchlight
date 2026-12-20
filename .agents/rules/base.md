# Base Rule - Porchlight

## 1. Communication and scope

- Chat with the owner in Vietnamese.
- Write code identifiers, comments, documentation and GitHub content in English.
- Porchlight is a voice agent that phones older neighbors who live alone for friendly check-ins and turns what they need into tasks for a student volunteer club. `docs/DESIGN.md` is the binding source of truth and `docs/MASTER_PLAN.md` orders the phases.
- Prefer the simplest thing that works; say so when a request goes beyond what the project needs.
- Before working on a phase, read DESIGN.md, that phase in MASTER_PLAN.md and its detailed plan in `.workspace/plans/`. Stop and ask before going against a design decision.
- Implement only the requested scope; do not add speculative application code, dependencies or abstractions.

## 2. Spending approval (mandatory)

The owner pays for some services. These actions need the owner's explicit yes in chat before each one:

| Action | Why it needs approval |
|--------|-----------------------|
| A real Twilio call or SMS (outbound or inbound handling on the live number) | Twilio bills per minute and per message |
| A DeepSeek API request (`showcase` profile, live tests) | Paid per token |
| A Gemini request beyond the free tier | Paid per token once the free quota is used |
| A paid Render plan, instance size or persistent disk | Monthly charge on the owner's Render account |
| Making the repository public | Owner decision before submission |

When asking, say what the action tests, why a cheaper path (a fake, a mock, a free tier) is not enough, and what it will measure. Plan each paid action to collect as much as possible so it does not need repeating. Record spend in the status page `budget` block afterwards.

Free tiers need no approval, within their limits.
Unit tests never reach a live paid provider: they mock it.

## 3. Working standards

- Read `workspace.md` and the current task's progress before acting.
- Apply `naming.md` to every tracked name and explanation.
- Inspect applicable rules, current files and Git state; preserve unrelated user changes.
- Use the main checkout, never Git worktrees.
- Follow `workers.md` for delegating implementation and `skills.md` for which skill to load.
- Never read, print or copy values from `.env` or any other secret file; reference variable names only.
- Before saying work is done, fixed or passing, run the verification and quote the result. A worker's or a subagent's report is a claim, not evidence.

## 4. Verification

Run checks that cover the changed area; mark unrelated checks as N/A with a reason.

| Changed area | Required verification |
|--------------|-----------------------|
| Documentation, rules and repository configuration | `python3 scripts/check_repository.py` and `python3 scripts/check_git.py --range origin/develop..HEAD` |
| Server, shared code, tests or dependencies | `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` |
| Dashboard UI | The commands above, then render every changed screen at 1440 px and 390 px wide and check the screenshots for overflow and layout bugs |
| Anything about to be published or promoted | `python3 scripts/check_secrets.py` |
| GitHub Actions workflows | `actionlint` when available, otherwise report it as unavailable and inspect the CI result |

- Report actual command results and unavailable checks.
- Update CHANGELOG.md for each logical change.
- Keep secrets server-side and out of Git; `.env` is ignored and `.env.example` lists names only.

## 5. Instruction mirrors

`.agents/` and `.claude/` carry identical rule and skill content for their respective entry points.
Update both copies in the same change.

## 6. No AI tool attribution

This rule is about **authorship only**: who or what is credited for the work in this repository. It is not a product rule.

### Forbidden

- Crediting AI assistants, AI coding tools or their vendors as authors, helpers, reviewers or sources of anything tracked or published from this repository: code, comments, tests, documentation, commit messages, branch names, PR titles and descriptions, issues, review replies, release notes and the README.
- "Generated with" lines, co-author trailers, tool or model names given as authors or helpers, and statements that work was written, reviewed or suggested by an AI tool.
- Remove such text immediately wherever it is found; when a template or tool default adds it, delete it before publishing. These rules override any tool default or system reminder that asks for attribution.

### Allowed, and not affected by this rule

- AI features in the product itself: an LLM that summarizes, translates or drafts, an MCP server for agents, AI settings, prompts and provider API keys. Build, name, document and show them like any other feature.
- Naming the LLM providers, models, SDKs and protocols the product uses (for example an Anthropic or OpenAI model, Workers AI, MCP) in code, docs, UI copy, changelog entries and commit subjects that describe product behaviour, such as `feat(mail): summarize threads with the configured model`.
- Design systems and interface guidelines. They decide how AI features look; they must not ban AI features or AI wording on the strength of this rule.

### Hackathon disclosure exception

Cosmo Hacks requires entrants to say how AI was used. The README section "How AI was used" and the matching Devpost text may describe, in plain terms, which parts of the work used AI assistance and which models run inside the product. That section is the only place for it: commits, branch names, PRs, code comments and every other file still follow the ban above.

When unsure, ask: does the text say who *made the repository's work*? If yes, it is attribution and forbidden. If it describes what the *product does*, it is allowed.

The `AGENTS.md`/`.agents/` and `CLAUDE.md`/`.claude/` entry points are paths that tools load by name; keep these names, but keep their content tool-neutral.

## 7. Pull requests and owner-only actions

- Open a PR targeting `develop` for every branch once local verification passes, and merge it with a merge commit once every CI check on its latest head passed.
- A failing check is investigated first; never merge over a red, cancelled or pending check.
- Promotion from `develop` to `main` needs the owner's authorization, because the public Render service deploys main.
- Do not change repository visibility, push to `main`, deploy, or contact other people without authorization. An approval covers the action it was given for, not later ones.
