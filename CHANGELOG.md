# Changelog

All notable changes to this project are recorded here.

## Unreleased

### Added

- Agent workflow: rules, workspace, Git policy checks, secret scan and CI.
- Server skeleton with a health endpoint that also serves the built dashboard, and a dashboard skeleton that shows whether the server is up.
- Phone check-in loop: `POST /api/calls` places a Twilio call to the demo number, the `/relay` WebSocket runs the conversation through ConversationRelay with Twilio signature checks, and the model can end the call after a goodbye.
- LLM gateway with Gemini and DeepSeek behind one streaming interface; the `dev` profile uses Gemini only, `showcase` puts DeepSeek first and falls back to Gemini on errors or a slow first token.
- Per-turn latency (end of speech to first token) is recorded by provider and shown at `GET /api/latency`.
- SQLite storage (built-in `node:sqlite`) with migrations, settings seeded from defaults, and fictional demo data in `seed/sample.json` shifted so Day 0 is the current week's Thursday; `POST /api/demo/reset` reloads it.

### Fixed

- Production builds install the build tools even when `NODE_ENV` is `production`, so the Render build no longer fails.
