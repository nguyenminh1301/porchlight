# Twilio ConversationRelay: What Porchlight Needs

Status: research notes from Twilio's own docs and pages, read on 2026-12-14. No Twilio API was called. Re-check anything marked "check" in the Console on build day.

## 1. Status

- Generally available since May 14, 2025 ([changelog](https://www.twilio.com/en-us/changelog/conversationrelay-is-now-available-in-ga)).
- October 28, 2026: mid-call dynamic configuration, WebSocket application reconnect, echo prompt filtering and ElevenLabs v3/v4 voices also went GA ([changelog](https://www.twilio.com/en-us/changelog/conversation-relay--dynamic-configuration--application-reconnect)).

## 2. Before the first call (one-time, in the Twilio Console)

- **Accept the Predictive and Generative AI/ML Features Addendum.** Console: Communications > Voice > Settings > Privacy & Security, accept, Save (legacy Console: Voice > General). Without it ConversationRelay does not work ([onboarding](https://www.twilio.com/docs/voice/conversationrelay/onboarding)). This is accepting terms, so the owner does it.
- **Public `wss://` URL** for the WebSocket. The TwiML `url` must start with `wss://`. Render gives HTTPS/WSS on its default domain; locally, the tunnel must give `wss://` too.
- **Validate `X-Twilio-Signature`** on the WebSocket handshake with the Auth Token and the request URL; reject anything else ([onboarding](https://www.twilio.com/docs/voice/conversationrelay/onboarding)).
- The docs don't separate trial and upgraded accounts; the owner's account is upgraded, which also removes trial limits on whom you can call.
- **Check:** Voice Geographic Permissions must allow the country of the phone that receives demo calls. If that phone is a Vietnamese number (+84), enable Vietnam.

## 3. TwiML

Outbound call (REST `Calls.create` with inline TwiML or a TwiML URL), answered with:

```xml
<Response>
  <Connect action="https://<host>/twilio/relay-ended">
    <ConversationRelay
      url="wss://<host>/relay"
      welcomeGreeting="Good evening, Maggie. It's Porchlight, the Elm Street Student Club's AI assistant. Is now a good time for a quick chat?"
      language="en-US"
      ttsProvider="ElevenLabs"
      transcriptionProvider="Deepgram"
      interruptible="any"
      hints="Porchlight, Elm Street, Alder Lane, Maggie, Theo">
      <Parameter name="residentId" value="maggie" />
      <Parameter name="callId" value="..." />
    </ConversationRelay>
  </Connect>
</Response>
```

Attributes that matter for Porchlight ([TwiML reference](https://twilio.com/docs/voice/twiml/connect/conversationrelay)), defaults in brackets:

| Attribute | Use |
|---|---|
| `url` (required) | `wss://` WebSocket of the session engine |
| `welcomeGreeting` | Spoken on answer. Put the AI disclosure here so it is said before the LLM runs. Contains the resident's preferred name only, nothing private. |
| `language` [en-US] | English only, fine as default |
| `ttsProvider` [ElevenLabs] | ElevenLabs, Google or Amazon |
| `voice` | ElevenLabs v4 recommended; format `VOICE_ID-v4-STABILITY_SIMILARITY` |
| `transcriptionProvider` [Deepgram] | Deepgram or Google; `speechModel` e.g. `nova-3-general` |
| `interruptible` [any] | Keep `any`: older callers often talk over the agent |
| `interruptSensitivity` [high] | Try `medium` if background TV noise cuts the agent off |
| `speechTimeout` / `turnDetection` [off] | Older callers pause mid-sentence. Start with the default; if the agent jumps in too early, raise `speechTimeout` (600 to 5000 ms) rather than lowering it |
| `echoPromptFiltering` [false] | Turn on for speakerphone calls |
| `hints` | Street names, resident and volunteer names, "Porchlight" |
| `dtmfDetection` [false] | Leave off |
| `applicationReconnect` [false] | Turn on: a Render redeploy mid-call otherwise ends the call as `failed` |
| `<Parameter>` | Arrives as `customParameters` in `setup`; carry `residentId` and `callId` |
| `<Connect action>` | Callback when the session ends; gets `HandoffData` from the `end` message |

An invalid provider/voice pair ends the session with error 64101. Error 39001 means Twilio could not reach the WebSocket server.

## 4. WebSocket messages ([reference](https://www.twilio.com/docs/voice/conversationrelay/websocket-messages))

Twilio to Porchlight:

| Type | Key fields | Porchlight does |
|---|---|---|
| `setup` | `sessionId`, `callSid`, `from`, `to`, `direction`, `customParameters` (+ `connectionType`, `reconnectAttempt` with reconnect) | Load resident context (state 0, Prepare) |
| `prompt` | `voicePrompt`, `lang`, `last` | Run the emergency guard on `voicePrompt` first, then the LLM |
| `interrupt` | `utteranceUntilInterrupt`, `durationUntilInterruptMs` | Cancel the LLM stream; cut the last assistant turn in history to what was actually heard |
| `dtmf` | `digit` | Not used |
| `info` | config updates | Log only |
| `error` | `description` | Log, mark call |

Porchlight to Twilio:

| Type | Key fields | Porchlight does |
|---|---|---|
| `text` | `token`, `last`, `interruptible`, `preemptible` | Stream LLM tokens as they arrive; `last: true` on the final token |
| `play` | `source`, `loop` | Not needed |
| `config` / `language` / `hints` | partial updates | Not needed for English |
| `end` | `handoffData` | `end_call` tool; pass reason (done, callback, emergency) |

Emergency script: send it as a `text` message with `interruptible: false` and `preemptible: true` so it plays in full and replaces anything else, then `end` with `handoffData: {"reason":"emergency"}`.

Malformed messages return error 64107; 10 in a row close the socket (code 1007).

## 5. Latency

- Twilio's own targets (Nov 2025): mouth-to-ear turn gap 1,115 ms target, 1,400 ms upper limit; LLM time to first token 375 ms target, **750 ms upper limit**; ConversationRelay's own median about 0.5 s ([Twilio latency guide](https://www.twilio.com/en-us/blog/developers/best-practices/guide-core-latency-ai-voice-agents)).
- Streaming from the LLM is a hard requirement. Keep HTTP keep-alive connections to Gemini and DeepSeek open. Don't trim or join tokens; send them with their spacing.
- Keep heavy work (summary, verification, matching) after the call, which the design already does.
- Interruption handling: truncate history to `utteranceUntilInterrupt`, or the agent will refer to things the resident never heard ([Twilio guide](https://www.twilio.com/en-us/blog/insights/ai-voice-agent-interruption-handling)).
- Write replies for speech: numbers as words, no abbreviations, short sentences, commas and periods for pauses (ElevenLabs v3/v4 ignore SSML `<break>`) ([voice configuration](https://www.twilio.com/docs/voice/conversationrelay/voice-configuration)).

## 6. Cost (published list prices)

| Item | Price |
|---|---|
| ConversationRelay | $0.07 per minute, pay as you go; voice minutes billed separately ([pricing](https://twilio.com/en-us/products/conversational-ai/pricing)) |
| Outbound call to a Vietnamese mobile | $0.1777 per minute ([Vietnam voice pricing](https://www.twilio.com/en-us/voice/pricing/vn)) |
| Outbound call to a US number | not checked; see [US voice pricing](https://twilio.com/en-us/voice/pricing/us) |

A 10-minute test call to a Vietnamese phone costs about $2.50 ($0.70 relay + $1.78 voice). Budget roughly 30 test calls through the build: about $75. Every call is a paid action that needs the owner's yes under the kit's rules.

## 7. What this changes in the plan

1. **Latency budget**: DESIGN.md has the backup model kick in after 1.5 s. Twilio's upper limit for time to first token is 750 ms. Measure Gemini and DeepSeek time to first token in Phase 2; if DeepSeek is consistently above 750 ms, keep it for verification only (the open question stays open, now with a number to test against).
2. **Turn on `applicationReconnect`** in Phase 2. Render restarts the process on every deploy.
3. **Signature validation** on the WebSocket goes into Phase 2's "done when", not later.
4. **AI disclosure in `welcomeGreeting`**: the safety rule "say it is an AI at the start" is met by Twilio before the LLM speaks, so it can't be skipped.
5. **Emergency guard placement**: runs on every `prompt` before the LLM, as designed. Use `interruptible: false` for the emergency script.
6. **Owner tasks before Phase 2**: accept the AI/ML addendum; enable the demo phone's country in Voice Geographic Permissions.
7. **Cost**: calls to a Vietnamese phone are the main cost. Use the web simulator for almost all testing; save real calls for Phase 2, Phase 4 and the video.
8. **Voicemail**: ConversationRelay docs don't cover answering-machine detection. That is a Voice API feature of the outbound call request (check the `MachineDetection` option on build day). Voicemail stays at the bottom of the cut list.
