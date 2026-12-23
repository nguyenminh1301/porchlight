import { useEffect, useState } from "react";
import { getJson, postJson } from "../api";
import { usePoll } from "../hooks/usePoll";
import { linkClick } from "../router";
import { Avatar } from "../ui/Avatar";
import { Icon } from "../ui/Icon";
import type { IconName } from "../ui/icon-paths";

type Kind = "call" | "retry" | "task";
interface Item {
  time: string;
  kind: Kind;
  label: string;
  name: string;
  photoKey: string | null;
  residentId: string | null;
  note: string;
  status: { kind: "live" | "next" | "done" | "miss"; text: string } | null;
}
interface ScheduleData {
  days: Array<{ date: string; weekday: string; dayOfMonth: number; counts: string[]; tag: string | null }>;
  selected: {
    date: string;
    title: string;
    finished: null | { span: string; count: number; detail: string; calls: Array<{ time: string; name: string; photoKey: string | null; residentId: string; note: string }> };
    items: Item[];
  };
  following: { title: string; items: Array<{ kind: "task" | "call"; title: string; time: string; line: string }> };
  notice: string | null;
  rules: Array<{ icon: IconName; text: string }>;
}

const KIND_ICON: Record<Kind, IconName> = { call: "phone", retry: "refresh", task: "heart" };
const TONES = ["a", "b", "c"] as const;
const toneFor = (name: string) => TONES[[...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 3];

function KindTag({ kind, label }: { kind: Kind; label: string }) {
  return (
    <span className={`kind kind--${kind}`}>
      <Icon name={KIND_ICON[kind]} size={13} />
      {label}
    </span>
  );
}

function AddCall({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [residents, setResidents] = useState<Array<{ id: string; name: string }> | null>(null);
  const [form, setForm] = useState({ residentId: "", at: "" });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    getJson<{ residents: Array<{ id: string; name: string }> }>("/api/residents")
      .then((body) => alive && setResidents([...body.residents].sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => alive && setResidents([]));
    return () => {
      alive = false;
    };
  }, []);
  const submit = async () => {
    setError(null);
    try {
      await postJson("/api/schedule/calls", form);
      onDone();
    } catch {
      setError("That did not save. Pick a neighbor and a time that has not passed.");
    }
  };
  return (
    <form
      className="card editor"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <span className="editor-l">Add a call</span>
      <div className="form-grid">
        <label>
          <span className="who-sub">Neighbor</span>
          <select className="field" value={form.residentId} required onChange={(event) => setForm({ ...form, residentId: event.target.value })}>
            <option value="">Choose a neighbor</option>
            {(residents ?? []).map((resident) => (
              <option key={resident.id} value={resident.id}>
                {resident.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="who-sub">When</span>
          <input className="field" type="datetime-local" required value={form.at} onChange={(event) => setForm({ ...form, at: event.target.value })} />
        </label>
      </div>
      <p className="who-sub sc-hint">Porchlight places the call at that time when automatic calling is on.</p>
      {error && <p className="form-error">{error}</p>}
      <div className="editor-actions">
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn--pine">
          Save call
        </button>
      </div>
    </form>
  );
}

export function Schedule() {
  const [day, setDay] = useState<string | null>(null);
  const { data, reload } = usePoll<ScheduleData>(day ? `/api/schedule?day=${day}` : "/api/schedule", 15_000);
  const [showDone, setShowDone] = useState(false);
  const [adding, setAdding] = useState(false);

  if (!data) return <div aria-busy="true" />;
  const selected = data.selected;
  const addButton = (className: string) => (
    <button type="button" className={className} onClick={() => setAdding(true)}>
      <Icon name="plus" size={18} />
      Add a call
    </button>
  );

  return (
    <>
      <div className="head">
        <div>
          <h1>Schedule</h1>
          <p className="head-sub">Porchlight plans each call from the neighbor’s own routine. A need shows here once a student takes it.</p>
        </div>
        <div className="head-actions desk-only">
          <a className="btn btn--ghost" href="/simulator" onClick={linkClick("/simulator")}>
            <Icon name="phone" size={18} />
            Call someone now
          </a>
          {addButton("btn btn--pine")}
        </div>
      </div>

      {adding && (
        <AddCall
          onCancel={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            reload();
          }}
        />
      )}

      {data.notice && (
        <div className="notice">
          <Icon name="snowflake" size={18} />
          <span>{data.notice}</span>
        </div>
      )}

      <div className="sc-days" role="tablist" aria-label="Pick a day">
        {data.days.map((item) => {
          const on = item.date === selected.date;
          const snow = item.tag === "Cold snap";
          return (
            <button
              key={item.date}
              type="button"
              role="tab"
              aria-selected={on}
              className={`sc-day${on ? " is-on" : ""}`}
              onClick={() => {
                setDay(item.date);
                setShowDone(false);
              }}
            >
              <span className="sc-day-d">{item.weekday}</span>
              <span className="sc-day-n">{item.dayOfMonth}</span>
              <span className="sc-day-c">
                {item.counts.map((count, index) => (
                  <span key={count}>
                    {index > 0 && <span className="dot-sep"> · </span>}
                    {count}
                  </span>
                ))}
              </span>
              {item.tag && (
                <span className={`sc-tag${snow ? " sc-tag--snow" : ""}`} title={item.tag}>
                  {snow && <Icon name="snowflake" size={12} />}
                  <span className="sc-tag-l">{item.tag}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="grid sc-grid">
        <section className="card">
          <div className="card-head">
            <h3>{selected.title}</h3>
            <span className="sc-legend desk-only">
              <KindTag kind="call" label="Call" />
              <KindTag kind="retry" label="Second try" />
              <KindTag kind="task" label="Need" />
            </span>
          </div>
          {selected.items.length === 0 && !selected.finished ? (
            <p className="who-sub">Nothing planned for this day.</p>
          ) : (
            <ol className="sc-tl">
              {selected.finished && (
                <li className="sc-ev sc-ev--sum">
                  <span className="sc-ev-t num">{selected.finished.span}</span>
                  <span className="sc-ev-dot" />
                  <div className="sc-ev-main">
                    <div className="who-name">
                      {selected.finished.count} call{selected.finished.count === 1 ? "" : "s"} finished
                    </div>
                    <div className="who-sub">{selected.finished.detail}</div>
                  </div>
                  <button type="button" className="link link-btn" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
                    {showDone ? "Hide" : "Show"}
                    <span className={`sc-chev${showDone ? " is-open" : ""}`}>
                      <Icon name="chevron-down" size={16} />
                    </span>
                  </button>
                </li>
              )}
              {showDone &&
                selected.finished?.calls.map((call) => (
                  <li key={`${call.residentId}-${call.time}`} className="sc-ev sc-ev--past">
                    <span className="sc-ev-t num">{call.time}</span>
                    <span className="sc-ev-dot" />
                    <a className="sc-ev-card" href={`/residents/${call.residentId}`} onClick={linkClick(`/residents/${call.residentId}`)}>
                      <Avatar photoKey={call.photoKey} name={call.name} size={32} tone={toneFor(call.name)} />
                      <div className="sc-ev-main">
                        <div className="who-name">{call.name}</div>
                        <div className="who-sub">{call.note}</div>
                      </div>
                    </a>
                  </li>
                ))}
              {selected.items.map((item) => {
                const body = (
                  <>
                    <Avatar photoKey={item.photoKey} name={item.name.split(" \u2192 ")[0]!} size={36} tone={toneFor(item.name)} />
                    <div className="sc-ev-main">
                      <div className="who-name">{item.name}</div>
                      <div className="who-sub">
                        <KindTag kind={item.kind} label={item.label} />
                        <span>{item.note}</span>
                      </div>
                    </div>
                    {item.status && <span className={`pill pill--${item.status.kind}`}>{item.status.text}</span>}
                  </>
                );
                const target = item.status?.kind === "live" ? "/live" : item.residentId ? `/residents/${item.residentId}` : null;
                return (
                  <li key={`${item.kind}-${item.name}-${item.time}`} className={`sc-ev sc-ev--${item.kind}`}>
                    <span className="sc-ev-t num">{item.time}</span>
                    <span className="sc-ev-dot" />
                    {target ? (
                      <a className="sc-ev-card" href={target} onClick={linkClick(target)}>
                        {body}
                      </a>
                    ) : (
                      <div className="sc-ev-card">{body}</div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        <div className="col">
          <section className="card">
            <div className="card-head">
              <h3>{data.following.title}</h3>
            </div>
            {data.following.items.length === 0 ? (
              <p className="who-sub">Nothing planned yet.</p>
            ) : (
              <ul className="sc-frs">
                {data.following.items.map((item) => (
                  <li key={`${item.kind}-${item.title}-${item.time}`} className="sc-fr">
                    <span className={`sc-fr-ic sc-fr-ic--${item.kind}`}>
                      <Icon name={item.kind === "task" ? "heart" : "phone"} size={16} />
                    </span>
                    <div className="sc-fr-main">
                      <div className="sc-fr-top">
                        <span className="who-name">{item.title}</span>
                        <span className="sc-fr-t num">{item.time}</span>
                      </div>
                      <div className="who-sub">{item.line}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="card sc-rules">
            <div className="card-head">
              <h3>How calls are planned</h3>
            </div>
            <ul>
              {data.rules.map((rule) => (
                <li key={rule.icon} className="sc-rule">
                  <Icon name={rule.icon} size={18} />
                  <span>{rule.text}</span>
                </li>
              ))}
            </ul>
            <a className="link" href="/settings" onClick={linkClick("/settings")}>
              Change in Settings
              <Icon name="arrow-right" size={16} />
            </a>
          </section>
        </div>
      </div>
      {addButton("btn btn--pine phone-only sc-fab")}
    </>
  );
}
