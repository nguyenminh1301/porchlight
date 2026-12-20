import { useEffect, useState } from "react";
import { getJson, postJson, putJson, type ShellData } from "../api";
import { mmss, useElapsed, usePoll } from "../hooks/usePoll";
import { linkClick, navigate } from "../router";
import { Avatar } from "../ui/Avatar";
import { Care, type CareLevel } from "../ui/Care";
import { Icon } from "../ui/Icon";
import { NEED_ICON } from "./Overview";

interface Detail {
  id: string;
  name: string;
  preferredName: string;
  photoKey: string | null;
  facts: string[];
  careLevel: CareLevel;
  careChanged: string | null;
  why: string | null;
  needs: Array<{ id: string; type: string; description: string; line: string; assign: { volunteerId: string; firstName: string } | null; findHelp: boolean }>;
  live: { callId: string; startedAt: string; startedLabel: string; now: string } | null;
  stats: { calls: number; since: string | null; typicalMinutes: number | null; needsDone: number; nextCall: string | null };
  pastCalls: Array<{ id: string; day: string; detail: string; summary: string; careLevel: CareLevel; hasTranscript: boolean }>;
  totalCalls: number;
  remembers: Array<{ text: string; source: string }>;
  plan: { regular: string; callDays: string[]; callTime: string; extra: Array<{ label: string; why: string }>; noAnswer: string };
  contacts: {
    phone: string;
    emergency: { name: string; phone: string | null } | null;
    consent: { label: string; by: string | null } | null;
  };
}

const DAYS: Array<[string, string]> = [
  ["mon", "Mon"],
  ["tue", "Tue"],
  ["wed", "Wed"],
  ["thu", "Thu"],
  ["fri", "Fri"],
  ["sat", "Sat"],
  ["sun", "Sun"],
];

const WHY_TITLE: Record<CareLevel, string> = { red: "needs attention", yellow: "needs a check-in soon", green: "is doing well" };

function Transcript({ callId }: { callId: string }) {
  const [turns, setTurns] = useState<Array<{ role: string; text: string }> | null>(null);
  const [open, setOpen] = useState(false);
  const toggle = async () => {
    if (!open && !turns) {
      const body = await getJson<{ turns: Array<{ role: string; text: string }> }>(`/api/calls/${encodeURIComponent(callId)}/transcript`).catch(() => ({ turns: [] }));
      setTurns(body.turns);
    }
    setOpen((value) => !value);
  };
  return (
    <>
      <button className="link link-btn" type="button" aria-expanded={open} onClick={() => void toggle()}>
        Transcript
      </button>
      {open && turns ? (
        <div className="transcript">
          {turns.length ? (
            turns.map((turn, index) => (
              <p key={index}>
                <b>{turn.role === "assistant" ? "Porchlight" : "Neighbor"}:</b> {turn.text}
              </p>
            ))
          ) : (
            <p className="muted">This sample call has a summary but no transcript.</p>
          )}
        </div>
      ) : null}
    </>
  );
}

export function ResidentDetail({ id }: { id: string }) {
  const { data, receivedAt, error, reload } = usePoll<Detail>(`/api/residents/${encodeURIComponent(id)}`, 15_000);
  const elapsed = useElapsed(data?.live?.startedAt, data?.live ? Date.parse(data.live.now) - receivedAt : 0);
  const [note, setNote] = useState<string | null>(null);
  const [plan, setPlan] = useState<{ days: string[]; time: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [phoneReady, setPhoneReady] = useState(false);
  const [calling, setCalling] = useState<"idle" | "confirm" | "busy">("idle");

  useEffect(() => {
    let alive = true;
    getJson<ShellData>("/api/shell")
      .then((shell) => alive && setPhoneReady(shell.phoneReady))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  if (error && !data) return <p className="muted">This neighbor could not be found.</p>;
  if (!data) return <div aria-busy="true" />;

  const save = async (action: () => Promise<unknown>, done: () => void) => {
    setMessage(null);
    try {
      await action();
      done();
      reload();
    } catch {
      setMessage("That did not save. Please try again.");
    }
  };

  const ringPhone = async () => {
    setCalling("busy");
    setMessage(null);
    try {
      await postJson("/api/calls", { residentId: data.id });
      navigate("/live");
    } catch (problem) {
      setCalling("confirm");
      setMessage(problem instanceof Error ? `The call did not start: ${problem.message}.` : "The call did not start.");
    }
  };

  return (
    <>
      <a className="crumb desk-only" href="/residents" onClick={linkClick("/residents")}>
        <Icon name="arrow-left" size={16} />
        Residents
      </a>
      <div className="head rd-head">
        <div className="prof">
          <Avatar photoKey={data.photoKey} name={data.name} size={96} className="prof-av" />
          <div>
            <h1>{data.name}</h1>
            <div className="prof-meta">
              {data.facts.map((fact) => (
                <span key={fact}>{fact}</span>
              ))}
            </div>
            <div className="prof-care">
              <Care level={data.careLevel} chip />
              {data.careChanged ? <span className="who-sub">{data.careChanged}</span> : null}
            </div>
          </div>
        </div>
        <div className="head-actions">
          {phoneReady && !data.live ? (
            <button className="btn btn--ghost" type="button" onClick={() => setCalling("confirm")}>
              <Icon name="phone" size={18} />
              Call now
            </button>
          ) : null}
          <button className="btn btn--ghost" type="button" onClick={() => setPlan({ days: data.plan.callDays, time: data.plan.callTime })}>
            <Icon name="pencil" size={18} />
            Edit
          </button>
          <button className="btn btn--pine" type="button" onClick={() => setNote("")}>
            <Icon name="plus" size={18} />
            Add a note
          </button>
        </div>
      </div>

      {calling !== "idle" ? (
        <div className="card editor">
          <span className="editor-l">Call {data.preferredName} now?</span>
          <p className="who-sub rd-call-note">
            Porchlight rings your demo phone, and you answer as {data.preferredName}. This is a real call, so it costs a little on your Twilio account.
          </p>
          <div className="editor-actions">
            <button type="button" className="btn btn--ghost" onClick={() => setCalling("idle")} disabled={calling === "busy"}>
              Cancel
            </button>
            <button type="button" className="btn btn--pine" onClick={() => void ringPhone()} disabled={calling === "busy"}>
              <Icon name="phone" size={18} />
              {calling === "busy" ? "Ringing" : "Ring my phone"}
            </button>
          </div>
        </div>
      ) : null}

      {note !== null ? (
        <form
          className="card editor"
          onSubmit={(event) => {
            event.preventDefault();
            void save(() => postJson(`/api/residents/${data.id}/notes`, { text: note }), () => setNote(null));
          }}
        >
          <label className="editor-l" htmlFor="note">
            A note Porchlight should know on every call
          </label>
          <input id="note" className="field" maxLength={160} value={note} onChange={(event) => setNote(event.target.value)} placeholder="For example: prefers calls after supper" autoFocus />
          <div className="editor-actions">
            <button className="btn btn--ghost btn--sm" type="button" onClick={() => setNote(null)}>
              Cancel
            </button>
            <button className="btn btn--pine btn--sm" type="submit" disabled={note.trim().length < 3}>
              Save note
            </button>
          </div>
        </form>
      ) : null}

      {plan ? (
        <form
          className="card editor"
          onSubmit={(event) => {
            event.preventDefault();
            void save(() => putJson(`/api/residents/${data.id}/plan`, { callDays: plan.days, callTime: plan.time }), () => setPlan(null));
          }}
        >
          <span className="editor-l">Call plan</span>
          <div className="fchips" role="group" aria-label="Call days">
            {DAYS.map(([key, label]) => {
              const on = plan.days.includes(key);
              return (
                <button
                  key={key}
                  type="button"
                  className={`fchip${on ? " is-on" : ""}`}
                  aria-pressed={on}
                  onClick={() => setPlan({ ...plan, days: on ? plan.days.filter((day) => day !== key) : [...plan.days, key] })}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <label className="editor-row">
            <span>Time</span>
            <input className="field field--time" type="time" value={plan.time} onChange={(event) => setPlan({ ...plan, time: event.target.value })} required />
          </label>
          <div className="editor-actions">
            <button className="btn btn--ghost btn--sm" type="button" onClick={() => setPlan(null)}>
              Cancel
            </button>
            <button className="btn btn--pine btn--sm" type="submit" disabled={plan.days.length === 0}>
              Save plan
            </button>
          </div>
        </form>
      ) : null}
      {message ? <p className="form-error">{message}</p> : null}

      {data.live ? (
        <section className="live-bar">
          <span className="live-ic">
            <Icon name="phone-call" size={20} />
          </span>
          <div className="live-main">
            <div className="who-name">Porchlight is on a call with {data.preferredName}</div>
            <div className="who-sub">
              Started {data.live.startedLabel} · {mmss(elapsed)} so far
            </div>
          </div>
          <a className="btn btn--pine btn--sm" href="/live" onClick={linkClick("/live")}>
            Open live call
          </a>
        </section>
      ) : null}

      <section className="stats" aria-label={`${data.preferredName} in numbers`}>
        <div className="kpi">
          <div className="kpi-n">{data.stats.calls}</div>
          <div className="kpi-l">{data.stats.since ? `Calls since ${data.stats.since}` : "Calls so far"}</div>
        </div>
        <div className="kpi">
          <div className="kpi-n">{data.stats.typicalMinutes ? `${data.stats.typicalMinutes} min` : "\u2014"}</div>
          <div className="kpi-l">Typical call length</div>
        </div>
        <div className="kpi">
          <div className="kpi-n">{data.stats.needsDone}</div>
          <div className="kpi-l">Needs done by students</div>
        </div>
        <div className="kpi">
          <div className="kpi-n">{data.stats.nextCall ?? "\u2014"}</div>
          <div className="kpi-l">Next call</div>
        </div>
      </section>

      <div className="grid">
        <div className="col">
          {data.why || data.needs.length ? (
            <section className="card">
              <div className="card-head">
                <h3>
                  {data.why ? `Why ${data.preferredName} ${WHY_TITLE[data.careLevel]}` : "Open needs"}
                </h3>
              </div>
              {data.why ? <p className="lead">{data.why}</p> : null}
              {data.needs.map((need) => (
                <div className="rd-need" key={need.id}>
                  <span className={`need-icon need-icon--${data.careLevel}`}>
                    <Icon name={NEED_ICON[need.type] ?? "list-checks"} size={20} />
                  </span>
                  <div className="rd-need-main">
                    <div className="who-name">{need.description}</div>
                    <div className="who-sub">{need.line}</div>
                  </div>
                  {need.assign ? (
                    <button
                      className="btn btn--pine btn--sm"
                      type="button"
                      onClick={() => void save(() => postJson(`/api/needs/${need.id}/assign`, { volunteerId: need.assign!.volunteerId }), () => undefined)}
                    >
                      Assign {need.assign.firstName}
                    </button>
                  ) : need.findHelp ? (
                    <a className="btn btn--ghost btn--sm" href="/needs" onClick={linkClick("/needs")}>
                      Find a volunteer
                    </a>
                  ) : null}
                </div>
              ))}
            </section>
          ) : null}

          <section className="card">
            <div className="card-head">
              <h3>Past calls</h3>
              <span className="muted">
                {data.totalCalls} call{data.totalCalls === 1 ? "" : "s"}
              </span>
            </div>
            {data.pastCalls.length ? (
              <ul className="hlist">
                {data.pastCalls.map((call) => (
                  <li className="hrow" key={call.id}>
                    <div className="hwhen">
                      <div className="who-name">{call.day}</div>
                      <div className="who-sub num">{call.detail}</div>
                    </div>
                    <div className="hwhat">
                      <p>{call.summary}</p>
                      <div className="hmeta">
                        <Care level={call.careLevel} />
                        {call.hasTranscript ? <Transcript callId={call.id} /> : null}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No calls yet.</p>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <h3>Call plan</h3>
              <button className="link link-btn" type="button" onClick={() => setPlan({ days: data.plan.callDays, time: data.plan.callTime })}>
                Change
              </button>
            </div>
            <ul className="facts">
              <li>
                <Icon name="repeat" size={18} />
                <div>
                  <div className="who-name">{data.plan.regular}</div>
                  <div className="who-sub">Regular check-in</div>
                </div>
              </li>
              {data.plan.extra.map((extra) => (
                <li key={extra.label}>
                  <Icon name="snowflake" size={18} />
                  <div>
                    <div className="who-name">{extra.label}</div>
                    <div className="who-sub">{extra.why}</div>
                  </div>
                </li>
              ))}
              <li>
                <Icon name="refresh" size={18} />
                <div>
                  <div className="who-name">No answer</div>
                  <div className="who-sub">{data.plan.noAnswer}</div>
                </div>
              </li>
            </ul>
          </section>
        </div>

        <div className="col">
          <section className="card">
            <div className="card-head">
              <h3>What Porchlight remembers</h3>
            </div>
            {data.remembers.length ? (
              <ul className="mems">
                {data.remembers.map((memory) => (
                  <li className="mem" key={memory.text}>
                    <p>{memory.text}</p>
                    <span className="who-sub">{memory.source}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Nothing yet. Porchlight keeps only what it checked against the call.</p>
            )}
            <p className="fine">Porchlight brings these up so each call picks up where the last one left off.</p>
          </section>

          <section className="card">
            <div className="card-head">
              <h3>Contacts and consent</h3>
            </div>
            <ul className="facts">
              <li>
                <Icon name="phone" size={18} />
                <div>
                  <div className="who-name num">{data.contacts.phone}</div>
                  <div className="who-sub">Home phone</div>
                </div>
              </li>
              {data.contacts.emergency ? (
                <li>
                  <Icon name="user" size={18} />
                  <div>
                    <div className="who-name">{data.contacts.emergency.name}</div>
                    <div className="who-sub num">{[data.contacts.emergency.phone, "emergency contact"].filter(Boolean).join(" \u00b7 ")}</div>
                  </div>
                </li>
              ) : null}
              {data.contacts.consent ? (
                <li>
                  <Icon name="check" size={18} />
                  <div>
                    <div className="who-name">{data.contacts.consent.label}</div>
                    {data.contacts.consent.by ? <div className="who-sub">Recorded by {data.contacts.consent.by}</div> : null}
                  </div>
                </li>
              ) : null}
            </ul>
            <div className="safety">
              <Icon name="shield" size={18} />
              <p>
                Porchlight is not an emergency service. If {data.preferredName} sounds in danger, it tells them to call 911 and alerts you.
              </p>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
