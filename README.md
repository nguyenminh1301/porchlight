# Porchlight

Porchlight phones older neighbors who live alone for a short, friendly check-in, remembers what they said last time, and turns anything they need into a task for a student volunteer club. Porchlight suggests the best student for each task, and a coordinator dashboard shows who needs attention, what is open and who is doing what. The coordinator assigns tasks and sees alerts there; Porchlight sends no text messages.

Porchlight is not an emergency service and gives no medical advice. It runs on fictional sample data.

Built for Cosmo Hacks 2026 (College/University division).

## Try it

Open the live demo at https://porchlight-py9g.onrender.com (the free host can take about a minute to wake up).

The demo clock starts at 7:14 PM on a winter Thursday. Porchlight has finished 18 of tonight's 24 calls and is on the phone with Maggie, whose porch steps iced over.

1. **Overview** shows alerts, who needs attention tonight and the call in progress.
2. **Live call** shows Maggie's transcript and the need Porchlight logged from it.
3. **Needs queue** shows that need with Theo suggested, the closest student who can shovel snow. Assign confirms him.
4. **Residents** shows each neighbor's care level and the reasons behind it.
5. **Call simulator** lets you play any neighbor and talk to Porchlight by typing. It runs the same call engine as a phone call, with no phone. Try saying you are out of groceries, or "I fell".
6. **Schedule** and **Settings** show how calls are planned and every rule Porchlight follows.

Looking around needs no account. Saving a change asks for the coordinator password, so the demo stays the same for every visitor.

## Status

`docs/MASTER_PLAN.md` lists the phases and what "done" means for each.

| Area | State |
|---|---|
| Server and dashboard skeleton | Done |
| Voice calls (Twilio ConversationRelay) | Done, tested on real phone calls |
| Memory, needs and safety guard | Done |
| Web call simulator | Done |
| Volunteer matching and alerts on the dashboard | Done |
| Care levels, weather and call scheduler | Done |
| Dashboard screens | Done |

## Run it locally

Requirements: Node.js 22 and npm.

```bash
npm ci
cp .env.example .env   # fill in your own keys
npm run dev            # server on http://localhost:3000, dashboard on http://localhost:5173
```

Production build:

```bash
npm run build
npm start              # serves the API and the built dashboard on one port
```

`GET /api/health` answers `{"status":"ok"}` when the server is up.

Switches worth knowing (all in `.env.example`):

- `DEMO_CLOCK=day0` starts the clock at 7:14 PM on the sample story's Thursday, so the dashboard matches the demo.
- `WEATHER_SOURCE=sample` replays the story's cold snap; `open-meteo` uses the real forecast.
- `AUTO_DIAL=true` lets the scheduler place calls when they fall due. It is off by default because every call rings `DEMO_DIAL_TO` and costs money.
- `ADMIN_TOKEN` is the coordinator password. When it is set, anyone can look around and use the simulator, but saving a change asks for it.

To let Twilio reach a local server, expose it with a tunnel, for example `cloudflared tunnel --url http://localhost:3000`, and set `PUBLIC_BASE_URL` to the tunnel's address.

## Architecture

One Node.js process (TypeScript) holds everything:

- a WebSocket endpoint for Twilio ConversationRelay, and one for the browser simulator, both feeding the same call session engine;
- an LLM gateway that runs every model step on Gemini (Flash-Lite for the call), behind one streaming interface;
- rule-based emergency guard, care levels, volunteer matching and scheduler;
- SQLite for storage;
- a REST API, and the React dashboard built with Vite, which polls it every few seconds.

`docs/DESIGN.md` has the full design.

## How AI was used

**In the product.** Language models do three jobs:

- hold the conversation on a call, with tool calls to record check-in answers, log a need or schedule a callback;
- write a short summary after each call;
- check that summary against the transcript, so a detail the neighbor never said is dropped before it becomes memory.

The live demo uses Gemini for all three (`LLM_PROFILE=dev`). On the first real phone calls, the first word of a reply came about 0.5 to 0.6 seconds after the neighbor stopped speaking. The gateway can also put DeepSeek in front for the conversation and the check (`LLM_PROFILE=showcase`), but the demo does not use it.

Some things are deliberately not left to a model. The emergency guard is a fixed list of whole phrases checked before the model sees a sentence, and it plays a fixed script. Care levels are a points table, and volunteer matching is a scored rule set. The agent always says it is an AI assistant.

**In building it.** I worked with an AI coding assistant (Claude Code) throughout the hackathon. I set the idea, the plan, the design system and the rules for the repository. The assistant wrote most of the code and tests under that direction, and I reviewed each change before it was merged. The screen designs were also drafted with AI help from my own brief and then revised. All sample data is fictional.

## License

MIT. See `LICENSE`.
