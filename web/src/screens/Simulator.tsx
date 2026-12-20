import { useCallback, useEffect, useRef, useState } from "react";
import { getJson, postJson, socketUrl, type ResidentCard } from "../api";
import { Avatar } from "../ui/Avatar";
import { Care } from "../ui/Care";
import { Icon } from "../ui/Icon";
import type { IconName } from "../ui/icon-paths";

type ChatItem =
  | { id: number; kind: "agent"; text: string; done: boolean }
  | { id: number; kind: "you"; text: string }
  | { id: number; kind: "event"; icon: IconName; label: string; text: string };

type NewChatItem = ChatItem extends infer Item ? (Item extends ChatItem ? Omit<Item, "id"> : never) : never;

interface NeedMatch {
  volunteer: string | null;
  photoKey: string | null;
  partner: string | null;
  reasons: string[];
}

interface LoggedNeed {
  description: string;
  type: string;
  windowEnd?: string;
  match?: NeedMatch;
}

type CallState = "connecting" | "live" | "ended";

type ServerMessage =
  | { type: "ready"; greeting: string; knew: { coordinatorNotes: number; recentCalls: number; followUp: boolean } }
  | { type: "token"; text: string; last: boolean }
  | { type: "heard"; text: string }
  | { type: "event"; kind: "tool"; tool: string; arguments: Record<string, unknown>; result: string }
  | { type: "event"; kind: "emergency"; phrase: string; source: "words" | "model" }
  | ({ type: "event"; kind: "match"; needId: string } & NeedMatch)
  | { type: "ended"; reason: string }
  | { type: "error"; message: string };

const TOPICS: Array<{ slot: string; label: string }> = [
  { slot: "warmth", label: "Warmth" },
  { slot: "errands", label: "Errands" },
  { slot: "food", label: "Food" },
  { slot: "social", label: "Talking with people" },
  { slot: "mood", label: "Mood" },
];

const MOMENTS: Array<{ label: string; line?: string }> = [
  { label: "Ask for help with groceries", line: "I'm running low on groceries, could a student pick some up?" },
  { label: "Say the heat is off", line: "The heating went off this afternoon and it's cold in here." },
  { label: "Mention a fall", line: "I fell in the kitchen and I can't get up." },
  { label: "Don\u2019t pick up" },
];

const NEED_WORDS: Record<string, string> = {
  groceries: "groceries",
  meal: "a meal",
  snow: "snow and ice",
  repair: "small repair",
  ride: "a ride",
  visit: "home visit",
  errand: "small errand",
  tech: "tech help",
  phone: "phone help",
  warmth: "warmth",
  other: "other help",
};

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "2026-12-18 18:00" (club time) to "By Fri". */
function byDay(windowEnd?: string): string | null {
  if (!windowEnd) return null;
  const [date] = windowEnd.replace("T", " ").split(" ");
  const parts = (date ?? "").split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const day = new Date(Date.UTC(parts[0]!, parts[1]! - 1, parts[2]!));
  return `By ${day.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })}`;
}

function timeOfDay(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Toronto" });
}

export function Simulator() {
  const [residents, setResidents] = useState<ResidentCard[]>([]);
  const [residentId, setResidentId] = useState(() => new URLSearchParams(window.location.search).get("resident") ?? "walt");
  const [run, setRun] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    getJson<{ residents: ResidentCard[] }>("/api/simulator/residents")
      .then((data) => setResidents(data.residents))
      .catch(() => setLoadError("Could not load the sample residents."));
  }, []);

  return (
    <SimulatorCall
      key={`${residentId}-${run}`}
      residents={residents}
      residentId={residentId}
      onPick={setResidentId}
      onRestart={() => setRun((value) => value + 1)}
      loadError={loadError}
    />
  );
}

/** One practice call. Restart or a new resident mounts a fresh one, so all call state starts clean. */
function SimulatorCall({
  residents,
  residentId,
  onPick,
  onRestart,
  loadError,
}: {
  residents: ResidentCard[];
  residentId: string;
  onPick: (id: string) => void;
  onRestart: () => void;
  loadError: string | null;
}) {
  const setResidentId = onPick;
  const [state, setState] = useState<CallState>("connecting");
  const [chat, setChat] = useState<ChatItem[]>([]);
  const [waiting, setWaiting] = useState(false);
  const [topics, setTopics] = useState<Record<string, string>>({});
  const [needs, setNeeds] = useState<LoggedNeed[]>([]);
  const [steps, setSteps] = useState<Array<{ at: number; text: string }>>([]);
  /** What tripped the safety path, if anything: the word guard, the model, or an urgent alert. */
  const [alarm, setAlarm] = useState<{ kind: "words" | "model" | "urgent"; text: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [elapsed, setElapsed] = useState(0);

  const socket = useRef<WebSocket | null>(null);
  const startedAt = useRef(0);
  const nextId = useRef(1);
  const listEnd = useRef<HTMLLIElement | null>(null);

  const resident = residents.find((item) => item.id === residentId);
  const first = resident?.preferredName ?? "them";

  const add = useCallback((item: NewChatItem) => {
    setChat((items) => [...items, { ...item, id: nextId.current++ } as ChatItem]);
  }, []);
  const step = useCallback((text: string) => {
    setSteps((items) => [...items, { at: Math.round((Date.now() - startedAt.current) / 1000), text }]);
  }, []);

  // One WebSocket per call; a new resident or Restart starts a new call.
  useEffect(() => {
    startedAt.current = Date.now();

    const ws = new WebSocket(socketUrl(`/ws/simulator?residentId=${encodeURIComponent(residentId)}`));
    socket.current = ws;
    const name = residentId.charAt(0).toUpperCase() + residentId.slice(1);

    ws.onmessage = (raw) => {
      const message = JSON.parse(String(raw.data)) as ServerMessage;
      switch (message.type) {
        case "ready": {
          setState("live");
          add({ kind: "agent", text: message.greeting, done: true });
          const calls = message.knew.recentCalls;
          step(`Read ${name}\u2019s notes${calls ? ` and last ${calls} call${calls === 1 ? "" : "s"}` : ""}`);
          break;
        }
        case "token":
          setWaiting(false);
          setChat((items) => {
            const last = items[items.length - 1];
            if (last?.kind === "agent" && !last.done) {
              return [...items.slice(0, -1), { ...last, text: last.text + message.text, done: message.last }];
            }
            if (!message.text) return items;
            return [...items, { id: nextId.current++, kind: "agent", text: message.text, done: message.last }];
          });
          break;
        case "event":
          if (message.kind === "emergency") {
            setWaiting(false);
            if (message.source === "words") {
              setAlarm({ kind: "words", text: `Emergency words heard: \u201c${message.phrase}\u201d` });
              add({ kind: "event", icon: "alert", label: "Emergency words heard", text: `\u201c${message.phrase}\u201d` });
            } else {
              setAlarm({ kind: "model", text: `Porchlight heard an emergency: ${message.phrase}` });
              add({ kind: "event", icon: "alert", label: "Emergency heard", text: message.phrase });
            }
            step("Played the fixed 911 script and alerted the coordinator");
            break;
          }
          if (message.kind === "match") {
            const match: NeedMatch = { volunteer: message.volunteer, photoKey: message.photoKey, partner: message.partner, reasons: message.reasons };
            setNeeds((current) => {
              const index = current.findIndex((need) => !need.match);
              return index === -1 ? current : current.map((need, at) => (at === index ? { ...need, match } : need));
            });
            step(match.volunteer ? `Picked ${firstName(match.volunteer)} for it (practice, no text sent)` : "No student is free for it yet");
            break;
          }
          if (message.tool === "log_checkin") {
            const slot = String(message.arguments.slot ?? "");
            const value = String(message.arguments.value ?? "");
            const label = TOPICS.find((topic) => topic.slot === slot)?.label ?? slot;
            setTopics((current) => ({ ...current, [slot]: value }));
            add({ kind: "event", icon: "check", label: "Check-in", text: `${label}: ${value}` });
            step(`Logged the ${label.toLowerCase()} check-in`);
          } else if (message.tool === "create_need") {
            const need = {
              description: String(message.arguments.description ?? ""),
              type: String(message.arguments.type ?? "other"),
              windowEnd: message.arguments.window_end ? String(message.arguments.window_end) : undefined,
            };
            setNeeds((current) => [...current, need]);
            add({ kind: "event", icon: "list-checks", label: "Need logged", text: need.description });
            step("Logged a need for the students");
          } else if (message.tool === "schedule_callback") {
            add({ kind: "event", icon: "calendar", label: "Callback", text: String(message.arguments.when ?? "") });
            step("Booked a callback");
          } else if (message.tool === "escalate_urgent") {
            const reason = String(message.arguments.reason ?? "");
            setAlarm((current) => current ?? { kind: "urgent", text: `Coordinator alerted: ${reason}` });
            add({ kind: "event", icon: "alert", label: "Coordinator alerted", text: reason });
            step("Alerted the coordinator (practice, no text sent)");
          }
          break;
        case "ended":
          setState("ended");
          setWaiting(false);
          break;
        case "error":
          setNotice(message.message);
          break;
        default:
          break;
      }
    };
    ws.onclose = () => {
      setState((current) => (current === "connecting" ? "ended" : current === "live" ? "ended" : current));
      setWaiting(false);
    };
    ws.onerror = () => setNotice("The simulator could not connect. Try Restart.");
    return () => {
      ws.onclose = null;
      ws.close();
    };
  }, [residentId, add, step]);

  useEffect(() => {
    if (state !== "live") return;
    const timer = window.setInterval(() => setElapsed(Math.round((Date.now() - startedAt.current) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [state]);

  // Keep the newest line in view once the conversation has started, but leave the page at the top on load.
  useEffect(() => {
    if (chat.length > 1) listEnd.current?.scrollIntoView({ block: "nearest" });
  }, [chat, waiting]);

  const say = (text: string) => {
    const line = text.trim();
    if (!line || state !== "live" || socket.current?.readyState !== WebSocket.OPEN) return;
    socket.current.send(JSON.stringify({ type: "say", text: line.slice(0, 300) }));
    add({ kind: "you", text: line });
    setWaiting(true);
    setDraft("");
  };

  const endCall = () => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify({ type: "hangup" }));
    setState("ended");
  };

  const dontPickUp = async () => {
    endCall();
    setChat([]);
    try {
      const result = await postJson<{ retry: string | null; alerted: boolean }>("/api/simulator/no-answer", { residentId });
      add({
        kind: "event",
        icon: "phone-off",
        label: "No answer",
        text: result.retry ? `Porchlight will try again at ${timeOfDay(result.retry)}` : "Calls used up, the coordinator was alerted",
      });
      step(result.retry ? "Marked the call unanswered and booked a retry" : "Marked the call unanswered and alerted the coordinator");
    } catch {
      setNotice("Could not record the missed call.");
    }
  };

  const restart = onRestart;
  const doneTopics = TOPICS.filter((topic) => topics[topic.slot]).length;

  return (
    <>
      <div className="head">
        <div>
          <h1>Call simulator</h1>
          <p className="head-sub">Type as if you were the neighbor and Porchlight answers like on a real call. Same call engine, sample data only.</p>
        </div>
        <div className="head-actions desk-only">
          <button className="btn btn--ghost" type="button" onClick={restart}>
            <Icon name="refresh" size={18} />
            Restart
          </button>
          <button className="btn btn--ghost" type="button" onClick={endCall} disabled={state !== "live"}>
            <Icon name="phone-off" size={18} />
            End call
          </button>
        </div>
      </div>

      <div className="notice">
        <Icon name="info" size={18} />
        <span>{notice ?? loadError ?? "Practice mode. No real phone rings and no student gets a text."}</span>
      </div>

      <div className="sim">
        <aside className="col setup desk-only">
          <section className="card">
            <div className="card-head">
              <h3>Play as</h3>
            </div>
            <ul className="pps" role="radiogroup" aria-label="Play as">
              {residents.map((person) => (
                <li key={person.id}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={person.id === residentId}
                    className={`pp${person.id === residentId ? " is-on" : ""}`}
                    onClick={() => setResidentId(person.id)}
                  >
                    <Avatar photoKey={person.photoKey} name={person.name} />
                    <span className="pp-main">
                      <span className="who-name">{person.displayName}</span>
                      <Care level={person.careLevel} />
                    </span>
                    <span className="radio" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section className="card">
            <div className="card-head">
              <h3>Try a moment</h3>
            </div>
            <div className="moments">
              {MOMENTS.map((moment) => (
                <button
                  key={moment.label}
                  className="moment"
                  type="button"
                  disabled={moment.line ? state !== "live" || waiting : false}
                  onClick={() => (moment.line ? say(moment.line) : void dontPickUp())}
                >
                  {moment.label}
                </button>
              ))}
            </div>
            <p className="fine">{"\u201cMention a fall\u201d"} shows the emergency-word guard taking over.</p>
          </section>
        </aside>

        <label className="picker phone-only">
          <Avatar photoKey={resident?.photoKey} name={resident?.name ?? ""} size={32} />
          <span className="picker-t">
            <span className="who-sub">Playing as</span>
            <span className="who-name">{resident?.displayName ?? "\u00a0"}</span>
          </span>
          <Icon name="chevron-down" size={18} />
          <select aria-label="Play as" value={residentId} onChange={(event) => setResidentId(event.target.value)}>
            {residents.map((person) => (
              <option key={person.id} value={person.id}>
                {person.displayName}
              </option>
            ))}
          </select>
        </label>

        <section className="card chat" aria-label="Practice call">
          <div className="chat-head">
            <div className="who">
              <Avatar photoKey={resident?.photoKey} name={resident?.name ?? ""} size={40} />
              <div>
                <div className="who-name">{resident?.displayName ?? "\u00a0"}</div>
                <div className="who-sub">{[resident?.area, resident?.tagline].filter(Boolean).join(" \u00b7 ")}</div>
              </div>
            </div>
            <span className={`sim-chip${state === "ended" ? " sim-chip--ended" : ""}`}>
              <i />
              {state === "connecting" ? "Connecting" : state === "live" ? `Practice call \u00b7 ${clock(elapsed)}` : "Call ended"}
            </span>
          </div>
          <ol className="msgs" aria-live="polite">
            {chat.map((item) =>
              item.kind === "event" ? (
                <li key={item.id} className="evt">
                  <Icon name={item.icon} size={14} />
                  <span>
                    <b>{item.label}</b> {"\u00b7"} {item.text}
                  </span>
                </li>
              ) : item.kind === "you" ? (
                <li key={item.id} className="msg msg--w">
                  <div className="bub">{item.text}</div>
                </li>
              ) : (
                <li key={item.id} className="msg msg--p">
                  <img className="msg-av" src="/img/porchlight-mark.svg" alt="" />
                  <div className="bub">{item.text}</div>
                </li>
              ),
            )}
            {waiting ? (
              <li className="msg msg--p">
                <img className="msg-av" src="/img/porchlight-mark.svg" alt="" />
                <div className="bub typing" aria-label="Porchlight is answering">
                  <i />
                  <i />
                  <i />
                </div>
              </li>
            ) : null}
            {state === "ended" ? (
              <li className="evt">
                <Icon name="phone-off" size={14} />
                <span>
                  <b>Call ended</b> {"\u00b7"} Restart to call again
                </span>
              </li>
            ) : null}
            <li ref={listEnd} aria-hidden="true" className="msgs-end" />
          </ol>
          <form
            className="composer"
            onSubmit={(event) => {
              event.preventDefault();
              say(draft);
            }}
          >
            <input
              value={draft}
              maxLength={300}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={`Type what ${first} would say`}
              aria-label={`What ${first} says`}
              disabled={state !== "live"}
            />
            <button className="send" type="submit" aria-label="Send" disabled={state !== "live" || !draft.trim()}>
              <Icon name="send" size={18} />
            </button>
          </form>
        </section>

        <div className="sim-acts phone-only">
          <button className="btn btn--ghost" type="button" onClick={restart}>
            <Icon name="refresh" size={18} />
            Restart
          </button>
          <button className="btn btn--ghost" type="button" onClick={endCall} disabled={state !== "live"}>
            <Icon name="phone-off" size={18} />
            End call
          </button>
        </div>
        <div className="moments-phone phone-only">
          {MOMENTS.map((moment) => (
            <button
              key={moment.label}
              className="moment"
              type="button"
              disabled={moment.line ? state !== "live" || waiting : false}
              onClick={() => (moment.line ? say(moment.line) : void dontPickUp())}
            >
              {moment.label}
            </button>
          ))}
        </div>

        <aside className="col">
          <section className="card">
            <div className="card-head">
              <h3>What Porchlight logged</h3>
            </div>
            <div className="sub-l">
              Check-in topics {"\u00b7"} {doneTopics} of {TOPICS.length}
            </div>
            <ul className="tps">
              {TOPICS.map((topic) => {
                const value = topics[topic.slot];
                return (
                  <li key={topic.slot} className={`tp tp--${value ? "done" : "todo"}`}>
                    <span className="tp-ic">{value ? <Icon name="check" size={14} /> : null}</span>
                    <span className="tp-n">{topic.label}</span>
                    <span className="tp-v">{value ? capitalize(value) : "Not asked yet"}</span>
                  </li>
                );
              })}
            </ul>
            <div className="sub-l">Need from this call</div>
            {needs.length ? (
              needs.map((need, index) => (
                <div className="need" key={index}>
                  <div className="who-name">{need.description}</div>
                  <div className="who-sub">{[byDay(need.windowEnd), NEED_WORDS[need.type] ?? need.type].filter(Boolean).join(" \u00b7 ")}</div>
                  {need.match ? <MatchLine match={need.match} /> : null}
                </div>
              ))
            ) : (
              <div className="need need--empty">
                <div className="who-sub">Nothing yet</div>
              </div>
            )}
          </section>
          <section className="card">
            <div className="card-head">
              <h3>Behind the scenes</h3>
            </div>
            {alarm ? (
              <div className={`guard ${alarm.kind === "urgent" ? "guard--urgent" : "guard--alert"}`}>
                <Icon name="alert" size={18} />
                <span>{alarm.text}</span>
              </div>
            ) : (
              <div className="guard">
                <Icon name="shield" size={18} />
                <span>No emergency words heard</span>
              </div>
            )}
            <ul className="sps">
              {steps.map((item, index) => (
                <li className="sp" key={index}>
                  <span className="sp-t num">{clock(item.at)}</span>
                  <span>{item.text}</span>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </>
  );
}

function firstName(name: string): string {
  return name.split(/\s+/)[0] ?? name;
}

function MatchLine({ match }: { match: NeedMatch }) {
  if (!match.volunteer) {
    return (
      <div className="need-m">
        <span>No student is free in time. The coordinator will pick someone.</span>
      </div>
    );
  }
  const distance = match.reasons.find((reason) => reason.endsWith("mi away"));
  const who = match.partner ? `${match.volunteer} and ${match.partner}` : match.volunteer;
  return (
    <div className="need-m">
      <Avatar photoKey={match.photoKey} name={match.volunteer} size={24} tone="c" />
      <span>{`Would go to ${who}${distance ? `, ${distance}` : ""}`}</span>
    </div>
  );
}
