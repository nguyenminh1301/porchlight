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
- Calls know the resident: the agent follows up on the last verified summary, checks in on warmth, food, errands, contact and mood, records answers, creates requests for students and schedules callbacks; it is nudged to close after the configured number of turns.
- After each call, one model pass summarizes it and a second pass checks the summary against the transcript; unsupported details are dropped, and a summary that could not be checked is never used as memory.
- Emergency guard: every resident sentence is checked for whole emergency phrases (such as "I fell" or "I smell gas", but not "I fell asleep") before the model sees it; a match plays a fixed 911 script that cannot be interrupted, creates an alert, texts the coordinator and ends the call.
- The agent can raise an urgent coordinator alert for problems that are not emergencies.
- Unanswered calls are marked and retried on the configured delay; when the retries are used up the coordinator is alerted. Optional voicemail detection leaves a message with no personal details.
- Texts only go out when `DEMO_SMS_TO` is set, and always to that number, so the fictional sample numbers are never texted.
- Coordinator dashboard: Overview, Residents and each neighbor's page, Live call, Needs queue, Volunteers with service-hours export, Schedule, Call simulator and Settings, at desktop and phone width.
- Coordinator password: when `ADMIN_TOKEN` is set, every change needs it, the dashboard asks for it once per tab, and ten wrong tries from one address pause it for 15 minutes. Reading and the call simulator stay open.
- A resident's page can ring the demo phone as that resident ("Call now", behind the password and a confirmation), and Settings shows the measured time to first word.
- Browser call simulator over the `/simulator` WebSocket: the same session engine, memory, tools and emergency guard as a phone call, with tool events for a "behind the scenes" view; nothing is dialled or texted, and calls are capped per hour. `POST /api/simulator/no-answer` practises a missed call.
- Dashboard frame from the approved designs (sidebar, phone top bar and tab bar, live-call dot and needs badge) and a working Call simulator screen: pick a sample resident, chat as them, try the four moments, and watch check-ins, needs and the emergency guard update beside the chat.

### Changed

- The README status table lists voice calls as tested on real phone calls.
- The live demo and the documentation run on Gemini only; the DeepSeek profile stays in the code but is not used.
- The opening line now matches the designs: "Hi Walt, it's Porchlight, the Elm Street Student Club's AI assistant. Is now a good time for a quick chat?"

### Fixed

- A slow or refused model request is sent once more and the first answer wins, so one stalled request no longer leaves the neighbor in silence or makes them repeat themselves (`LLM_HEDGE_AFTER_MS`, 2 seconds by default).
- When Gemini records an answer and logs a request in one reply, both happen; before, the two tool names were glued together, the request was lost and every later reply was "I'm sorry, I didn't catch that".
- Porchlight sends no text messages, because Twilio can't deliver them from the US number to Vietnam. Alerts now show on the Overview until the coordinator marks them seen, and the coordinator assigns students and marks tasks done on the Needs queue. The SMS reply webhook and `DEMO_SMS_TO` are gone.
- A goodbye from the resident always closes the call, even when the model answers without ending it, so nobody has to say bye twice; after an emergency the goodbye carries the safety line.
- Phone speech recognition heard "I fell" as "I'm fail"; the guard now catches that and "I'm on the floor", and the call asks the recognizer to listen for emergency words.
- After an emergency, Porchlight stays on the line instead of hanging up 10 seconds after the 911 script. If the line goes quiet it repeats what to do, it keeps talking calmly if the resident speaks, and the call ends when they say goodbye or hang up. The only exception is 20 minutes of silence, which ends the call with the safety line. The coordinator is alerted once, however many times the emergency is heard.
- The post-call summary no longer fails when the model sends a list as an object or a single line.
- The demo data's call in progress is marked as a sample on Overview and Live call, with its clock stopped; a real call Porchlight is on is shown first.
- The emergency guard now hears a fall said in other words ("I just fell", "I just fall", "I fell down", "I've had a fall", "I fel"), while "I fell asleep" or "if I fall" still pass through. When the model hears an emergency the words missed, it hands over to the same fixed 911 script, and the simulator shows which of the two caught it.
- The 911 script now says Porchlight cannot make that call for them, and the agent is told never to offer to call anyone.
- After the coordinator has been alerted, every goodbye ends with what to do if the resident is hurt or it gets worse.
- A request logged during a call also ticks off its check-in topic (groceries count as food), and the agent logs requests and topics as soon as they come up.
- Production builds install the build tools even when `NODE_ENV` is `production`, so the Render build no longer fails.
