# Porchlight: Design

This is the binding design. Agents stop and ask the owner before going against it.

Status: draft. Every threshold, weight, list and timing below is a default kept in configuration, not in code.

## 1. Summary

Porchlight helps a student volunteer club look after older neighbors who live alone, especially in cold weather. A voice agent phones each resident on a schedule, has a short friendly check-in, remembers what was said last time, and turns anything the resident needs (groceries, a heating problem, someone to talk to) into a task. The task is matched to a suitable student volunteer, who accepts it by SMS. A coordinator dashboard shows the task queue, residents and how much attention each needs, volunteers, and upcoming visits.

The agent does not replace emergency services, gives no medical advice, and runs on sample data only.

## 2. Problem

- Older people living alone are more isolated and at more risk in winter: cold homes, missed meals, errands they cannot do on icy days.
- Student volunteer clubs want to help, but a handful of coordinators cannot phone every resident every few days, keep notes, and route each request to the right student.
- Requests get lost in group chats, the same few students do all the work, and nobody notices when a resident goes quiet.

## 3. Users

| User | What they need |
|---|---|
| Resident | A warm, patient call; being remembered; help arriving when promised; no app to install. |
| Student volunteer | Clear, small tasks near them, at times they are free; a partner for home visits; a record of service hours. |
| Club coordinator | One view of who needs attention, what is open, who is doing what; alerts when something is urgent. |
| Judge (hackathon) | A way to try the system without a phone: the web call simulator. |

## 4. Goals and non-goals

Goals
- Phone check-ins that feel personal and use memory of earlier calls.
- Needs captured as structured tasks, not free text.
- Explainable, rule-based care levels and volunteer matching.
- Volunteer workflow over plain SMS.
- Weather-aware call scheduling.
- Service hours tracking for students.

Non-goals
- Emergency response, medical triage or medical advice.
- Real resident data, authentication, multi-tenant setup.
- Inbound calls, mobile apps, languages other than English.

## 5. Safety and ethics

- The agent says it is an AI assistant for the club at the start of every call, and answers truthfully if asked.
- Residents are called only with recorded consent (`residents.consent_at`). Demo numbers belong to the builder.
- An emergency phrase guard runs on every resident utterance before the LLM. It matches whole phrases, never single words, so ordinary requests don't trip it. Default phrases (configurable): "I fell", "I've fallen", "I can't get up", "I can't breathe", "chest pain", "there's a fire", "I smell gas", "call an ambulance", "I'm hurt". A match switches to a fixed script: advise calling 911 now, raise an alert, text the coordinator. The LLM cannot override this path.
- The agent never diagnoses, recommends medication, or promises anything a volunteer has not accepted.
- Voicemail messages contain no personal details.
- Home visits always go to a pair of volunteers.
- Transcripts stay in the local database; summaries store only what the care workflow needs.

## 6. Architecture

```
Phone (resident) ──PSTN── Twilio ──ConversationRelay WebSocket──┐
Browser (judge)  ──────── Web simulator WebSocket ──────────────┤
                                                                ▼
                                   Node.js + TypeScript server (single process)
                                   ├─ Call session engine (state machine)
                                   ├─ Emergency guard (rules)
                                   ├─ LLM gateway (profile: dev | showcase)
                                   ├─ Tool handlers
                                   ├─ Post-call pipeline (summary, verification)
                                   ├─ Care level engine (rules)
                                   ├─ Matching engine (rules)
                                   ├─ Scheduler (calls, retries, weather)
                                   ├─ SMS gateway (Twilio Messaging)
                                   └─ REST + SSE API
                                              │
                                   SQLite ◄───┘
                                              │
                                   React (Vite) dashboard ◄── REST + SSE
```

- One process is enough for SQLite, WebSockets and the scheduler.
- The simulator uses the same session engine as phone calls; only the transport differs (text instead of Twilio speech events).
- Realtime dashboard updates use Server-Sent Events.

## 7. LLM gateway

All model calls go through one interface: `chat(stream)`, `extract(json schema)`.

| Profile | Conversation | Summary | Verification | Used for |
|---|---|---|---|---|
| `dev` | Gemini | Gemini | Gemini | Daily development and testing |
| `showcase` | DeepSeek | Gemini | DeepSeek | Recording the demo video, public deployment for judges |

- The profile is chosen by the `LLM_PROFILE` setting; model names live in configuration.
- If a provider errors or exceeds a latency budget, the gateway falls back to the other provider and logs it.
- To verify early: streaming latency of each provider on a voice turn (time from end of speech to first audio).

## 8. Conversation flow

States of the call session engine:

0. **Prepare**: load resident profile, last N summaries, open needs, current weather.
1. **Open**: greet by preferred name, say it is the club's AI assistant, ask whether now is a good time. If not, `schedule_callback` and close.
2. **Recall**: one follow-up taken only from `follow_ups` of the latest summary.
3. **Check-in**: cover the configured slots (default: warmth, food, errands and mobility, social contact, mood). Ask naturally, skip slots already answered, record each with `log_checkin`.
4. **Chat**: free conversation, capped by a configured number of turns or minutes.
5. **Capture needs**: when a need comes up, confirm what, when and how urgent, then `create_need`.
6. **Close**: recap what will happen next, say when the next call is, say goodbye, `end_call`.

Running throughout
- **Emergency guard** on every utterance (Section 5).
- **Hearing and pace**: if the resident asks to repeat or seems not to hear, slow down and rephrase.
- **Off-topic or confused**: steer gently back; never argue.
- **No answer**: retry per the configured policy, then mark missed.
- **Voicemail**: short generic message, no personal details.

### Tools

| Tool | Arguments | Effect |
|---|---|---|
| `get_resident_context` | – | Returns profile, recent summaries, open needs, weather |
| `log_checkin` | slot, value, note | Stores a check-in answer for this call |
| `create_need` | type, description, urgency, window_start, window_end | Creates an open need |
| `escalate_urgent` | reason | Creates an alert, texts the coordinator |
| `schedule_callback` | when | Schedules a new call |
| `end_call` | reason | Ends the session cleanly |

Need types and urgency levels come from configuration.

## 9. Post-call pipeline

1. **Summarize**: the LLM produces JSON: per-slot check-in results, `follow_ups` (things to ask next time), `facts` (stable details worth remembering), needs mentioned, overall mood, urgency.
2. **Verify**: a second LLM pass compares the summary and the created needs with the transcript, flags anything unsupported or missed, and may raise urgency. Only verified fields are used for memory.
3. **Care level**: the rule engine recomputes the resident's level.
4. **Match**: new needs go to the matching engine.
5. **Notify**: dashboard updates over SSE.

Memory rule: the agent may only mention past details that exist in stored, verified summary fields.

## 10. Care level engine

Each factor adds weighted points; the total maps to green, yellow or red. All weights and thresholds are settings.

| Factor | Example signal |
|---|---|
| Missed calls | Consecutive unanswered calls |
| Open needs | Needs open past their window |
| Human contact | Days since last volunteer visit |
| Mood | Low mood in consecutive calls |
| Weather | Forecast minimum below the cold threshold |
| Alerts | Unacknowledged alerts |
| Risk heard on the call | A verified safety risk in the latest call summary (for example icy steps and a resident who uses a cane); default 6 points |

The dashboard shows the factors behind each level.

## 11. Volunteer matching

For each open need, score active volunteers:

| Factor | Meaning |
|---|---|
| Skill fit | Volunteer skills cover the need type |
| Distance | Closer is better |
| Availability | Free during the need's time window |
| Continuity | Has visited this resident before |
| Load balance | Fewer recent tasks is better |

- Home visits require a pair: the top volunteer plus the best available partner.
- Offer by SMS to the top candidate; on decline or timeout, offer to the next.
- Each assignment stores its score and human-readable reasons, shown on the dashboard.

### SMS protocol

- Offer: short description, area (never full address until accepted), time window, reply `YES` or `NO`.
- On `YES`: send details and partner name; status `accepted`.
- After the visit: reply `DONE <hours>`; status `completed`, hours recorded.
- Unknown replies get a short help message.

## 12. Scheduler

- Regular calls from each resident's call frequency and preferred window.
- Retries for missed calls.
- Callbacks requested during a call.
- Weather trigger: when the forecast minimum falls below the cold threshold, move calls earlier for residents above a care level and add the warmth slot first.
- Manual "call now" from the dashboard.

## 13. Dashboard

| Screen | Contents |
|---|---|
| Overview | Counts by care level, open needs, today's calls, active alerts, weather banner |
| Residents | List with care level and reasons; detail with call history, summaries, needs |
| Live call | Transcript as it happens, check-in slots filling in, tools called |
| Needs queue | Open, offered, accepted, done; matching reasons |
| Volunteers | Availability, load, service hours, export CSV |
| Schedule | Upcoming calls and visits |
| Simulator | Pick a sample resident, talk to the agent by text |
| Settings | All configurable values |

## 14. Data model (SQLite)

| Table | Columns |
|---|---|
| `clubs` | id, name, coordinator_phone |
| `residents` | id, name, preferred_name, phone, area_label, lat, lng, consent_at, call_window, call_frequency, care_level, care_reasons (JSON), notes |
| `volunteers` | id, club_id, name, phone, skills (JSON), lat, lng, availability (JSON), max_load, active |
| `calls` | id, resident_id, provider_sid, channel (phone, simulator), trigger (scheduled, manual, weather, callback, retry), status, started_at, ended_at, transcript (JSON) |
| `call_summaries` | id, call_id, resident_id, checkin (JSON), follow_ups (JSON), facts (JSON), mood, urgency, verified, verifier_notes |
| `needs` | id, resident_id, call_id, type, description, urgency, window_start, window_end, status (open, offered, assigned, done, cancelled) |
| `assignments` | id, need_id, volunteer_id, partner_id, status (offered, accepted, declined, expired, completed), score, reasons (JSON), offered_at, responded_at, completed_at, hours |
| `alerts` | id, resident_id, call_id, kind, message, created_at, acknowledged_at |
| `sms_log` | id, volunteer_id, assignment_id, direction, body, created_at |
| `settings` | key, value (JSON) |

## 15. Configuration

Stored in `settings`, editable on the Settings screen, seeded from a defaults file:
check-in slots, need types, urgency levels, emergency phrases, chat cap, retry policy, care weights and thresholds, matching weights, offer timeout, cold threshold, LLM profile and model names, latency budget.

## 16. Sample data

A fictional club, 8 to 12 residents with varied histories, 10 to 15 volunteers with skills and availability, a few past calls and summaries so memory works from the first demo call.

## 17. How AI is used

To be completed during the build. It will state which parts were written with AI assistance and which models run inside the product (Gemini, DeepSeek) and for what.

## 18. Open questions

- Decided: hosting on Render, one Node process (API, WebSockets, dashboard) with a persistent disk for SQLite; public `wss://` URL from Render's default domain.
- Decided: weather from Open-Meteo (free, no key).
- Open: whether DeepSeek streaming latency is acceptable for live conversation; if not, it handles verification only. Test against Twilio's 750 ms upper limit for time to first token (CONVERSATIONRELAY.md).
