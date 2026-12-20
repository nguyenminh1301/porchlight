# Porchlight: Master Plan

Phases run in order. Each phase gets a detailed plan in `.workspace/plans/phase-NN-<name>_plan.md` when it starts. A phase is done only when every item under "Done when" has been checked, not reported. No fixed dates: the only hard limits are the hackathon window and an internal buffer before the deadline.

## Decisions

| Topic | Decision |
|---|---|
| Hosting | Render web service (one Node process serves API, WebSockets and the built dashboard) with a persistent disk for SQLite. Paid plan needed for always-on and disk; every paid action needs the owner's yes. |
| Local development | A tunnel (cloudflared or ngrok) exposes the local server to Twilio. |
| Weather | Open-Meteo forecast API: free, no key. |
| LLM | `dev` profile: Gemini for everything. `showcase` profile: DeepSeek for conversation and verification, used for the video and the public deployment. |
| Language | Product and repository in English. |

## Phase 0: Prepare (before the window, outside any repo)

- DESIGN.md, MASTER_PLAN.md
- Designs for every dashboard screen and the simulator
- Setup answers for SETUP.md step 2
- Sample data spec
- Video script draft
- Name check, workshop sign-ups, Twilio ConversationRelay enabled

Done when: all of the above are approved by the owner.

## Phase 1: Repository and skeleton

- Create the repository with the agent kit; `main` and `develop`; CI with lint, typecheck, test
- Server skeleton (TypeScript), dashboard skeleton (React + Vite) served by the server
- Health endpoint deployed to Render; tunnel working locally

Done when: CI is green, the health endpoint answers on Render and through the tunnel.

## Phase 2: Voice loop

- ConversationRelay WebSocket handler
- Call session engine with the Open and Close states
- LLM gateway with both providers behind one interface, streaming
- Outbound call triggered by an API call
- Latency logging per turn (end of speech to first token)

Done when: a real call to the owner's phone holds a short conversation; latency for both providers is measured and recorded in the status page.

## Phase 3: Data and memory

- SQLite schema and migrations, settings table seeded from defaults
- Sample data loader
- Tools: get_resident_context, log_checkin, create_need, schedule_callback, end_call
- Full conversation flow (Prepare to Close)
- Post-call summary and verification
- Recall from verified summary fields only

Done when: a second call to the same sample resident correctly follows up on something from the first call, and nothing unverified is mentioned.

## Phase 4: Safety

- Emergency phrase guard before the LLM (whole phrases such as "I fell", "I've fallen", never bare words), fixed script, escalate_urgent, coordinator SMS
- Voicemail handling, retry policy, missed-call marking

Done when: automated tests cover the guard; a live call saying an emergency phrase triggers the script and the alert.

## Phase 5: Web simulator

- Text channel using the same session engine and tools
- Simulator screen in the dashboard

Done when: a full check-in, including a need and an emergency phrase, works in the browser with no phone.

## Phase 6: Needs and matching

- Matching engine with scores and reasons; pairs for home visits
- SMS offer, YES, NO, DONE <hours>; timeout moves to the next candidate

Done when: a need from a call reaches a volunteer phone, YES assigns it, DONE records hours; tests cover scoring and timeouts.

## Phase 7: Care levels and scheduler

- Care level engine with reasons, including the "risk heard on the call" factor (default 6 points)
- Scheduler: regular calls, retries, callbacks, manual call
- Weather trigger from Open-Meteo

Done when: changing the cold threshold below the current forecast reorders the call queue and moves the warmth slot first.

## Phase 8: Dashboard

- Implement each approved design: Overview, Residents, Live call, Needs queue, Volunteers (with hours CSV), Schedule, Simulator, Settings
- Realtime updates over SSE

Done when: every screen matches its design on desktop and mobile, and shows live data during a call.

## Phase 9: Showcase release

- `showcase` profile on the public deployment
- Sample data polished for the story
- README: what it is, how to run, architecture, How AI was used
- Devpost text

Done when: a judge can open the public URL, use the simulator, and read the README without help.

## Phase 10: Video and submission

- Record with the `showcase` profile, following the script
- Edit to 2 to 3 minutes
- Submit on Devpost before the internal buffer

Done when: submission confirmed on Devpost with repository link and video.

## If time runs short

Cut in this order: hours CSV export, weather trigger, volunteer pairs, voicemail handling. Never cut: safety guard, simulator, memory, matching over SMS.
