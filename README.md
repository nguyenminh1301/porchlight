# Porchlight

Porchlight phones older neighbors who live alone for a short, friendly check-in, remembers what they said last time, and turns anything they need into a task for a student volunteer club. Students accept tasks by text message. A coordinator dashboard shows who needs attention, what is open and who is doing what.

Porchlight is not an emergency service and gives no medical advice. It runs on fictional sample data.

Built for Cosmo Hacks 2026 (College/University division).

## Status

Work in progress. `docs/MASTER_PLAN.md` lists the phases and what "done" means for each.

| Area | State |
|---|---|
| Server and dashboard skeleton | Done |
| Voice calls (Twilio ConversationRelay) | Built, live test pending |
| Memory, needs and safety guard | Done |
| Web call simulator | Done |
| Volunteer matching over SMS | Done |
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
- Real texts go out only when `DEMO_SMS_TO` is set, and always to that number.

To let Twilio reach a local server, expose it with a tunnel, for example `cloudflared tunnel --url http://localhost:3000`, and set `PUBLIC_BASE_URL` to the tunnel's address.

## Architecture

One Node.js process (TypeScript) holds everything:

- a WebSocket endpoint for Twilio ConversationRelay, and one for the browser simulator, both feeding the same call session engine;
- an LLM gateway with two profiles (`dev`: Gemini; `showcase`: DeepSeek for conversation and verification);
- rule-based emergency guard, care levels, volunteer matching and scheduler;
- SQLite for storage;
- a REST API, and the React dashboard built with Vite, which polls it every few seconds.

`docs/DESIGN.md` has the full design.

## How AI was used

The product uses language models at runtime: Gemini for conversation, summaries and checks in the `dev` profile, and DeepSeek for conversation and verification in the `showcase` profile. Emergency detection, care levels and volunteer matching are plain rules, not model output.

AI coding assistants helped write parts of this repository. This section is completed in detail before submission.

## License

MIT. See `LICENSE`.
