import { useEffect, useRef, useState } from "react";
import { getJson, postJson, putJson } from "../api";
import { Care } from "../ui/Care";
import { Icon } from "../ui/Icon";

interface Rules {
  checkinSlots: string[];
  emergencyPhrases: string[];
  chatCapTurns: number;
  retry: { delayMinutes: number; maxRetries: number };
  care: {
    missedCall: number;
    overdueNeed: number;
    noVisitDays: number;
    noVisit: number;
    lowMoodCalls: number;
    lowMood: number;
    cold: number;
    unacknowledgedAlert: number;
    riskHeard: number;
    yellowFrom: number;
    redFrom: number;
  };
  matching: { skill: number; distance: number; availability: number; continuity: number; load: number; offerTimeoutMinutes: number };
  weather: { coldLimitC: number; extraCallMinAge: number };
  coordinatorPhone: string;
}
interface SettingsData {
  settings: Rules;
  topics: Array<{ key: string; label: string }>;
  callWindow: { from: string; to: string } | null;
  savedAt: string | null;
  weatherSource: string;
  ai: { profile: "dev" | "showcase"; models: { conversation: string; summary: string; verification: string }; backupSeconds: number; hasBackup: boolean };
}

const SECTIONS = [
  ["calls", "Calls"],
  ["topics", "Check-in topics"],
  ["care", "Care levels"],
  ["matching", "Matching"],
  ["weather", "Weather"],
  ["safety", "Safety"],
  ["ai", "AI models"],
] as const;

const MATCH_LABELS: Array<[keyof Omit<Rules["matching"], "offerTimeoutMinutes">, string]> = [
  ["skill", "Can do this kind of job"],
  ["distance", "Lives close by"],
  ["availability", "Free at that time"],
  ["continuity", "Has helped this neighbor before"],
  ["load", "Has done fewer jobs lately"],
];

function Num({ value, onChange, width = 72, label, step = 1, min, max }: { value: number; onChange: (value: number) => void; width?: number; label: string; step?: number; min?: number; max?: number }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      className="st-field num"
      style={{ width }}
      inputMode="numeric"
      aria-label={label}
      value={text ?? String(value)}
      step={step}
      min={min}
      max={max}
      onChange={(event) => {
        setText(event.target.value);
        const parsed = Number(event.target.value.replace("\u2212", "-"));
        if (event.target.value.trim() !== "" && Number.isFinite(parsed)) onChange(parsed);
      }}
      onBlur={() => setText(null)}
    />
  );
}

function Toggle({ on, locked, label }: { on: boolean; locked?: boolean; label: string }) {
  return (
    <>
      {locked && (
        <span className="st-locked">
          <Icon name="lock" size={14} />
          Always on
        </span>
      )}
      <span className={`st-tg${on ? " is-on" : ""}${locked ? " is-locked" : ""}`} role="switch" aria-checked={on} aria-disabled={locked} aria-label={label}>
        <i />
      </span>
    </>
  );
}

function Row({ title, help, inline, children }: { title: string; help: string; inline?: boolean; children: React.ReactNode }) {
  return (
    <div className={`st-row${inline ? " st-row--inline" : ""}`}>
      <div className="st-row-l">
        <div className="st-row-t">{title}</div>
        <div className="st-row-h">{help}</div>
      </div>
      <div className="st-row-c">{children}</div>
    </div>
  );
}

function Scale({ value, onChange, label }: { value: number; onChange: (value: number) => void; label: string }) {
  return (
    <span className="st-scale" role="radiogroup" aria-label={label}>
      {[1, 2, 3, 4, 5].map((step) => (
        <button
          key={step}
          type="button"
          role="radio"
          aria-checked={value === step}
          aria-label={`${step} of 5`}
          className={step <= value ? "on" : ""}
          onClick={() => onChange(value === step ? step - 1 : step)}
        />
      ))}
    </span>
  );
}

export function Settings() {
  const [data, setData] = useState<SettingsData | null>(null);
  const [rules, setRules] = useState<Rules | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [section, setSection] = useState<string>("calls");
  const [newPhrase, setNewPhrase] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const dragFrom = useRef<number | null>(null);
  const [latency, setLatency] = useState<Array<{ provider: string; turns: number; p50Ms: number; p90Ms: number }> | null>(null);

  useEffect(() => {
    let alive = true;
    getJson<{ summary: Array<{ provider: string; turns: number; p50Ms: number; p90Ms: number }> }>("/api/latency")
      .then((body) => alive && setLatency(body.summary))
      .catch(() => alive && setLatency([]));
    return () => {
      alive = false;
    };
  }, []);

  const load = (body: SettingsData) => {
    setData(body);
    setRules(body.settings);
  };
  useEffect(() => {
    let alive = true;
    getJson<SettingsData>("/api/settings")
      .then((body) => alive && load(body))
      .catch(() => alive && setError("Settings did not load. Try again in a moment."));
    return () => {
      alive = false;
    };
  }, []);

  if (!data || !rules) return error ? <p className="form-error">{error}</p> : <div aria-busy="true" />;

  const dirty = JSON.stringify(rules) !== JSON.stringify(data.settings);
  const set = <K extends keyof Rules>(key: K, value: Rules[K]) => setRules({ ...rules, [key]: value });
  const setCare = (key: keyof Rules["care"], value: number) => set("care", { ...rules.care, [key]: value });
  const setMatch = (key: keyof Rules["matching"], value: number) => set("matching", { ...rules.matching, [key]: value });
  const topicLabel = (key: string) => data.topics.find((topic) => topic.key === key)?.label ?? key;
  const unused = data.topics.filter((topic) => !rules.checkinSlots.includes(topic.key));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      load(await putJson<SettingsData>("/api/settings", rules));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "That did not save");
    } finally {
      setSaving(false);
    }
  };
  const reset = async () => {
    setConfirmReset(false);
    setError(null);
    try {
      load(await postJson<SettingsData>("/api/settings/reset", {}));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "That did not reset");
    }
  };
  const moveTopic = (from: number, to: number) => {
    if (to < 0 || to >= rules.checkinSlots.length || from === to) return;
    const next = [...rules.checkinSlots];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    set("checkinSlots", next);
  };
  const addPhrase = () => {
    const value = newPhrase?.trim() ?? "";
    if (value.length >= 2 && !rules.emergencyPhrases.some((item) => item.toLowerCase() === value.toLowerCase())) set("emergencyPhrases", [...rules.emergencyPhrases, value]);
    setNewPhrase(null);
  };
  const jump = (id: string) => {
    setSection(id);
    document.getElementById(`st-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const saveButton = (className: string) => (
    <button type="button" className={className} disabled={!dirty || saving} onClick={() => void save()}>
      {saving ? "Saving" : "Save changes"}
    </button>
  );
  const factors: Array<[keyof Rules["care"], string, string]> = [
    ["missedCall", "Missed calls in a row", "points each"],
    ["overdueNeed", "Need still open after its date", "points each"],
    ["noVisit", `More than ${rules.care.noVisitDays} days without a student visit`, "points"],
    ["lowMood", `Low mood on ${rules.care.lowMoodCalls} calls in a row`, "points"],
    ["cold", "Overnight low below the cold limit", "points"],
    ["riskHeard", "Risk heard on the last call", "points"],
    ["unacknowledgedAlert", "Emergency alert not yet seen", "points each"],
  ];

  return (
    <>
      <div className="head">
        <div>
          <h1>Settings</h1>
          <p className="head-sub">Every rule Porchlight follows lives here. Changes apply from the next call.</p>
        </div>
        <div className="head-actions desk-only">
          {confirmReset ? (
            <span className="st-confirm">
              <span>Reset every rule?</span>
              <button type="button" className="btn btn--ghost" onClick={() => setConfirmReset(false)}>
                Keep
              </button>
              <button type="button" className="btn btn--pine" onClick={() => void reset()}>
                Reset
              </button>
            </span>
          ) : (
            <>
              <button type="button" className="btn btn--ghost" onClick={() => setConfirmReset(true)}>
                Reset to defaults
              </button>
              {saveButton("btn btn--pine")}
            </>
          )}
        </div>
      </div>
      {error && <p className="form-error">{error}</p>}

      <div className="st-set">
        <nav className="st-nav" aria-label="Settings sections">
          {SECTIONS.map(([id, label]) => (
            <button key={id} type="button" className={`st-sn${section === id ? " is-on" : ""}`} onClick={() => jump(id)}>
              {label}
            </button>
          ))}
          {data.savedAt && (
            <div className="st-saved">
              <Icon name="check" size={14} />
              Saved {data.savedAt}
            </div>
          )}
        </nav>

        <div className="col">
          <section className="card" id="st-calls">
            <div className="card-head">
              <h3>Calls</h3>
            </div>
            <Row title="Call window" help="Porchlight calls each neighbor at their usual time, set on their page in Residents.">
              <span className="st-field st-field--ro num">{data.callWindow?.from ?? "None"}</span>
              <span className="st-unit">to</span>
              <span className="st-field st-field--ro num">{data.callWindow?.to ?? "None"}</span>
            </Row>
            <Row title="Chat length" help="Porchlight wraps up kindly after this many back-and-forths of small talk." inline>
              <Num value={rules.chatCapTurns} onChange={(value) => set("chatCapTurns", value)} label="Chat length" width={56} />
              <span className="st-unit">turns</span>
            </Row>
            <Row title="No answer" help="Try again later, then mark the call as missed.">
              <span className="st-unit">After</span>
              <Num value={rules.retry.delayMinutes / 60} onChange={(value) => set("retry", { ...rules.retry, delayMinutes: Math.round(value * 60) })} label="Hours before trying again" width={56} />
              <span className="st-unit">hours</span>
              <span className="st-unit">up to</span>
              <Num value={rules.retry.maxRetries} onChange={(value) => set("retry", { ...rules.retry, maxRetries: value })} label="Times to try again" width={56} />
              <span className="st-unit">times</span>
            </Row>
            <Row title="Say it’s an AI assistant" help="At the start of every call, and whenever someone asks." inline>
              <Toggle on locked label="Say it is an AI assistant" />
            </Row>
          </section>

          <section className="card" id="st-topics">
            <div className="card-head">
              <h3>Check-in topics</h3>
              {unused.length > 0 && (
                <span className="st-add">
                  <button type="button" className="btn btn--ghost btn--sm" aria-expanded={adding} onClick={() => setAdding(!adding)}>
                    <Icon name="plus" size={16} />
                    Add topic
                  </button>
                  {adding && (
                    <span className="st-menu" role="menu">
                      {unused.map((topic) => (
                        <button
                          key={topic.key}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            set("checkinSlots", [...rules.checkinSlots, topic.key]);
                            setAdding(false);
                          }}
                        >
                          {topic.label}
                        </button>
                      ))}
                    </span>
                  )}
                </span>
              )}
            </div>
            <p className="st-lead">Porchlight covers these on every call, in this order, and skips any the neighbor already answered. Drag a topic, or use the arrow keys, to change the order.</p>
            <ul className="st-tpks">
              {rules.checkinSlots.map((slot, index) => (
                <li
                  key={slot}
                  className="st-tpk"
                  draggable
                  tabIndex={0}
                  aria-label={`${index + 1}. ${topicLabel(slot)}`}
                  onDragStart={() => {
                    dragFrom.current = index;
                  }}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={() => {
                    if (dragFrom.current !== null) moveTopic(dragFrom.current, index);
                    dragFrom.current = null;
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowLeft" || event.key === "ArrowUp") moveTopic(index, index - 1);
                    if (event.key === "ArrowRight" || event.key === "ArrowDown") moveTopic(index, index + 1);
                  }}
                >
                  <Icon name="grip" size={16} />
                  <span className="st-tpk-n">{index + 1}</span>
                  <span className="st-tpk-t">{topicLabel(slot)}</span>
                  {rules.checkinSlots.length > 1 && (
                    <button type="button" className="st-x" aria-label={`Remove ${topicLabel(slot)}`} onClick={() => set("checkinSlots", rules.checkinSlots.filter((item) => item !== slot))}>
                      <Icon name="x" size={14} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className="card" id="st-care">
            <div className="card-head">
              <h3>Care levels</h3>
            </div>
            <p className="st-lead">Each sign adds points after a call. The total sets the neighbor’s care level, and Residents shows the reasons.</p>
            <table className="st-ft">
              <tbody>
                {factors.map(([key, label, unit]) => (
                  <tr key={key}>
                    <td>{label}</td>
                    <td className="r">
                      <Num value={rules.care[key]} onChange={(value) => setCare(key, value)} label={label} width={52} />
                      <span className="st-unit">{unit}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="st-bands">
              <div className="st-band st-band--g">
                <Care level="green" />
                <span className="st-band-r">0 to {rules.care.yellowFrom - 1} points</span>
              </div>
              <div className="st-band st-band--y">
                <Care level="yellow" />
                <span className="st-band-r">
                  from <Num value={rules.care.yellowFrom} onChange={(value) => setCare("yellowFrom", value)} label="Yellow from" width={48} />
                </span>
              </div>
              <div className="st-band st-band--r">
                <Care level="red" />
                <span className="st-band-r">
                  from <Num value={rules.care.redFrom} onChange={(value) => setCare("redFrom", value)} label="Red from" width={48} />
                </span>
              </div>
            </div>
          </section>

          <div className="st-two">
            <section className="card" id="st-matching">
              <div className="card-head">
                <h3>Matching</h3>
              </div>
              <p className="st-lead">How much each reason counts when Porchlight picks a student for a need.</p>
              <ul className="st-mws">
                {MATCH_LABELS.map(([key, label]) => (
                  <li key={key} className="st-mw">
                    <span>{label}</span>
                    <Scale value={rules.matching[key]} onChange={(value) => setMatch(key, value)} label={label} />
                  </li>
                ))}
              </ul>
              <Row title="Offer wait" help="Then the need goes to the next student." inline>
                <Num value={rules.matching.offerTimeoutMinutes} onChange={(value) => setMatch("offerTimeoutMinutes", value)} label="Offer wait" width={56} />
                <span className="st-unit">min</span>
              </Row>
              <Row title="Home visits" help="Always send two students." inline>
                <Toggle on locked label="Home visits get two students" />
              </Row>
            </section>
            <section className="card" id="st-weather">
              <div className="card-head">
                <h3>Weather</h3>
              </div>
              <Row title="Cold limit" help={data.weatherSource} inline>
                <Num value={rules.weather.coldLimitC} onChange={(value) => set("weather", { ...rules.weather, coldLimitC: value })} label="Cold limit" width={56} />
                <span className="st-unit">°C</span>
              </Row>
              <Row title="Extra call" help="Next day, for neighbors who live alone and are on yellow or red, or at least this age." inline>
                <Num value={rules.weather.extraCallMinAge} onChange={(value) => set("weather", { ...rules.weather, extraCallMinAge: value })} label="Extra call age" width={56} />
                <span className="st-unit">years</span>
              </Row>
            </section>
          </div>

          <section className="card" id="st-safety">
            <div className="card-head">
              <h3>Safety</h3>
            </div>
            <p className="st-lead">If a neighbor says one of these, Porchlight plays a fixed message telling them to call 911, stays on the line and puts an alert on the Overview. The AI can’t change this.</p>
            <div className="st-words">
              {rules.emergencyPhrases.map((item) => (
                <span key={item} className="st-wchip">
                  {item}
                  {rules.emergencyPhrases.length > 3 && (
                    <button type="button" className="st-x" aria-label={`Remove ${item}`} onClick={() => set("emergencyPhrases", rules.emergencyPhrases.filter((phrase) => phrase !== item))}>
                      <Icon name="x" size={12} />
                    </button>
                  )}
                </span>
              ))}
              {newPhrase === null ? (
                <button type="button" className="st-wadd" onClick={() => setNewPhrase("")}>
                  <Icon name="plus" size={14} />
                  Add
                </button>
              ) : (
                <input
                  className="st-wnew"
                  autoFocus
                  maxLength={40}
                  aria-label="New emergency phrase"
                  placeholder="For example: I'm bleeding"
                  value={newPhrase}
                  onChange={(event) => setNewPhrase(event.target.value)}
                  onBlur={addPhrase}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") addPhrase();
                    if (event.key === "Escape") setNewPhrase(null);
                  }}
                />
              )}
            </div>
            <Row title="Coordinator phone" help="Kept on the club record. Alerts show on the Overview.">
              <input className="st-field st-field--phone num" aria-label="Coordinator phone" value={rules.coordinatorPhone} onChange={(event) => set("coordinatorPhone", event.target.value)} />
            </Row>
          </section>

          <section className="card" id="st-ai">
            <div className="card-head">
              <h3>AI models</h3>
              <div className="seg" role="group" aria-label="Model set">
                <button type="button" className={data.ai.profile === "dev" ? "is-on" : ""} disabled>
                  Everyday
                </button>
                <button type="button" className={data.ai.profile === "showcase" ? "is-on" : ""} disabled>
                  Showcase
                </button>
              </div>
            </div>
            <p className="st-lead">Everyday uses one model for every step, for practice and testing. Showcase uses a second model on the call and to check summaries, for the demo. The server picks the set when it starts.</p>
            <div className="st-models">
              <div className="st-model">
                <span className="st-row-h">Talks on the call</span>
                <span className="st-field st-field--ro">{data.ai.models.conversation}</span>
              </div>
              <div className="st-model">
                <span className="st-row-h">Writes the call summary</span>
                <span className="st-field st-field--ro">{data.ai.models.summary}</span>
              </div>
              <div className="st-model">
                <span className="st-row-h">Checks the summary</span>
                <span className="st-field st-field--ro">{data.ai.models.verification}</span>
              </div>
            </div>
            <Row
              title="Time to first word"
              help={
                latency?.length
                  ? latency.map((item) => `${item.provider === "gemini" ? "Gemini" : item.provider === "deepseek" ? "DeepSeek" : item.provider}: ${item.turns} replies since the server started`).join(" \u00b7 ")
                  : "Measured on each reply once calls or practice calls run."
              }
            >
              {latency?.length ? (
                <>
                  <span className="st-unit">Median</span>
                  <span className="st-field st-field--ro num">{(latency[0]!.p50Ms / 1000).toFixed(1)}</span>
                  <span className="st-unit">seconds</span>
                </>
              ) : (
                <span className="st-unit">None yet</span>
              )}
            </Row>
            <Row title="Backup model" help={data.ai.hasBackup ? "Used when a reply takes longer than the limit." : "Only in Showcase, when a reply takes longer than the limit."}>
              <span className="st-unit">After</span>
              <span className="st-field st-field--ro num">{data.ai.backupSeconds}</span>
              <span className="st-unit">seconds</span>
            </Row>
          </section>

          <div className="phone-only st-fab">
            {saveButton("btn btn--pine")}
            <button type="button" className="btn btn--ghost" onClick={() => (confirmReset ? void reset() : setConfirmReset(true))}>
              {confirmReset ? "Tap again to reset every rule" : "Reset to defaults"}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
