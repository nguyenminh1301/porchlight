# Changelog

All notable changes to this project are recorded here.

## Unreleased

### Added

- Agent workflow: rules, workspace, Git policy checks, secret scan and CI.
- Server skeleton with a health endpoint that also serves the built dashboard, and a dashboard skeleton that shows whether the server is up.
- LLM gateway with Gemini and DeepSeek behind one streaming interface; the `dev` profile uses Gemini only, `showcase` puts DeepSeek first and falls back to Gemini on errors or a slow first token.

### Fixed

- Production builds install the build tools even when `NODE_ENV` is `production`, so the Render build no longer fails.
