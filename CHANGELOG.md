# Changelog

All notable changes to this project are recorded here.

## Unreleased

### Added

- Agent workflow: rules, workspace, Git policy checks, secret scan and CI.
- Server skeleton with a health endpoint that also serves the built dashboard, and a dashboard skeleton that shows whether the server is up.

### Fixed

- Production builds install the build tools even when `NODE_ENV` is `production`, so the Render build no longer fails.
