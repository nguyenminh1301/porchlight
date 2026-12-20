import { useState } from "react";
import { postJson } from "../api";
import { mmss, useElapsed, usePoll } from "../hooks/usePoll";
import { linkClick, navigate } from "../router";
import { Avatar } from "../ui/Avatar";
import { Care, type CareLevel } from "../ui/Care";
import { Icon } from "../ui/Icon";
import type { IconName } from "../ui/icon-paths";

interface Person {
  id: string;
  name: string;
  photoKey: string | null;
  area?: string;
}

interface OverviewData {
  now: string;
  dateLabel: string;
  greeting: string;
  weather: { nowLabel: string; lowLabel: string } | null;
  coldSnap: { lowLabel: string; extraCalls: number } | null;
  live: { callId: string; resident: Person; startedAt: string; line: string; sample: boolean; frozenSeconds: number | null } | null;
  alerts: Array<{ id: string; kind: "emergency" | "urgent" | "missed"; label: string; resident: Person; message: string; when: string }>;
  stats: { callsFinished: number; callsTonight: number; needsWaiting: number; onShift: number; checkSoon: number };
  needs: Array<{
    id: string;
    type: string;
    description: string;
    careLevel: CareLevel;
    resident: Person;
    offeredTo: (Person & { distance: string | null }) | null;
  }>;
  calls: Array<{
    callId: string;
    resident: Person;
    time: string;
    careLevel: CareLevel;
    status: { kind: "live" | "done" | "miss" | "next"; label: string; short: string };
  }>;
  upNext: { callId: string; time: string; resident: Person; plan: string; lastCall: string | null; chips: string[] } | null;
  onShift: Array<{ id: string; name: string; photoKey: string | null; busy: boolean; status: string }>;
}

export const NEED_ICON: Record<string, IconName> = {
  snow: "shovel",
  groceries: "basket",
  ride: "car",
  meal: "coffee",
  repair: "wrench",
  warmth: "flame",
  visit: "home-visit",
  errand: "bag",
  tech: "phone",
  phone: "phone",
  other: "list-checks",
};

const firstName = (name: string) => name.split(" ")[0] ?? name;

export function Overview() {
  const { data, receivedAt, reload } = usePoll<OverviewData>("/api/overview");
  const offset = data ? Date.parse(data.now) - receivedAt : 0;
  const elapsed = useElapsed(data?.live?.startedAt, offset);
  const [busy, setBusy] = useState<string | null>(null);

  if (!data) return <div className="wrap" aria-busy="true" />;

  const assign = async (needId: string, volunteerId: string) => {
    setBusy(needId);
    try {
      await postJson(`/api/needs/${encodeURIComponent(needId)}/assign`, { volunteerId });
      reload();
    } finally {
      setBusy(null);
    }
  };

  const markSeen = async (alertId: string) => {
    setBusy(alertId);
    try {
      await postJson(`/api/alerts/${encodeURIComponent(alertId)}/seen`, {});
      reload();
    } finally {
      setBusy(null);
    }
  };

  const liveChip = data.live ? (
    <span className={`live-chip${data.live.sample ? " live-chip--sample" : ""}`}>
      <i />
      {data.live.sample ? `Sample call \u00b7 ${mmss(data.live.frozenSeconds ?? 0)}` : `Live now \u00b7 ${mmss(elapsed)}`}
    </span>
  ) : null;

  return (
    <div className="wrap ov">
      <div className="head">
        <div>
          <div className="eyebrow">
            <Icon name="snowflake" size={18} />
            <span>{[data.dateLabel, data.weather?.nowLabel].filter(Boolean).join(" \u00b7 ")}</span>
          </div>
          <h1>{data.greeting}</h1>
        </div>
        <div className="head-actions desk-only">
          <a className="icon-btn" href="/residents" onClick={linkClick("/residents")} aria-label="Search residents">
            <Icon name="search" size={20} />
          </a>
          <a className="btn btn--ghost" href="/residents" onClick={linkClick("/residents")}>
            <Icon name="plus" size={18} />
            Add neighbor
          </a>
          <a className="btn btn--pine" href="/simulator" onClick={linkClick("/simulator")}>
            <Icon name="phone" size={18} />
            Start a call
          </a>
        </div>
      </div>

      {data.alerts.length ? (
        <section className="card al" aria-label="Alerts">
          <div className="card-head">
            <h3>Alerts</h3>
            <span className="who-sub">Porchlight sends no texts, so every alert waits here until you mark it seen.</span>
          </div>
          <ul className="al-list">
            {data.alerts.map((alert) => (
              <li className={`al-row al-row--${alert.kind}`} key={alert.id}>
                <span className={`al-ic al-ic--${alert.kind}`}>
                  <Icon name={alert.kind === "missed" ? "phone-off" : "alert"} size={20} />
                </span>
                <div className="al-main">
                  <div className="al-top">
                    <span className="al-kind">{alert.label}</span>
                    <a className="who-name" href={`/residents/${alert.resident.id}`} onClick={linkClick(`/residents/${alert.resident.id}`)}>
                      {alert.resident.name}
                    </a>
                    <span className="who-sub">{alert.when}</span>
                  </div>
                  <p className="al-msg">{alert.message}</p>
                </div>
                <button className="btn btn--ghost btn--sm al-seen" type="button" disabled={busy === alert.id} onClick={() => void markSeen(alert.id)}>
                  Mark seen
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data.live ? (
        <section className="hero" aria-label="Live call">
          <div className="hero-photo phone-only" role="img" aria-label={`${data.live.resident.name} on the phone`}>
            {liveChip}
          </div>
          <div className="hero-in">
            {liveChip}
            <h2>Porchlight is on a call with {data.live.resident.name}</h2>
            <p>{data.live.line}</p>
            <div className="hero-actions">
              <a className="btn btn--white" href="/live" onClick={linkClick("/live")}>
                <Icon name="phone-call" size={18} />
                Open live call
              </a>
              <a className="btn btn--glass" href="/live#transcript" onClick={linkClick("/live")}>
                <Icon name="message-dots" size={18} />
                Read transcript
              </a>
            </div>
          </div>
        </section>
      ) : (
        <section className="hero hero--quiet" aria-label="Calls">
          <div className="hero-in">
            <h2>No call right now</h2>
            <p>{data.upNext ? `Porchlight calls ${data.upNext.resident.name} next, at ${data.upNext.time}.` : "No more calls are booked for today."}</p>
            <div className="hero-actions">
              <a className="btn btn--white" href="/schedule" onClick={linkClick("/schedule")}>
                <Icon name="calendar" size={18} />
                Open schedule
              </a>
            </div>
          </div>
        </section>
      )}

      <section className="stats" aria-label="Today in numbers">
        <div className="kpi">
          <div className="kpi-n">
            {data.stats.callsFinished} of {data.stats.callsTonight}
          </div>
          <div className="kpi-l">Calls finished tonight</div>
        </div>
        <div className="kpi">
          <div className="kpi-n">{data.stats.needsWaiting}</div>
          <div className="kpi-l">Needs waiting for a student</div>
        </div>
        <div className="kpi">
          <div className="kpi-n">{data.stats.onShift}</div>
          <div className="kpi-l">Students on shift</div>
        </div>
        <div className="kpi">
          <div className="kpi-n">{data.stats.checkSoon}</div>
          <div className="kpi-l">Neighbors to check on soon</div>
        </div>
      </section>

      <div className="grid">
        <div className="col">
          <section className="card">
            <div className="card-head">
              <h3>Needs from tonight</h3>
              <a className="link" href="/needs" onClick={linkClick("/needs")}>
                Open queue
                <Icon name="arrow-right" size={16} />
              </a>
            </div>
            {data.needs.length ? (
              <ul className="ov-needs">
                {data.needs.map((need) => (
                  <li className="ov-need" key={need.id}>
                    <span className={`need-icon need-icon--${need.careLevel}`}>
                      <Icon name={NEED_ICON[need.type] ?? "list-checks"} size={20} />
                    </span>
                    <div className="ov-need-main">
                      <div className="ov-need-title">{need.description}</div>
                      <div className="ov-need-meta">
                        <Avatar photoKey={need.resident.photoKey} name={need.resident.name} size={20} />
                        <span>
                          {need.resident.name} · {need.resident.area}
                        </span>
                      </div>
                    </div>
                    <div className="ov-need-side">
                      {need.offeredTo ? (
                        <>
                          <div className="match">
                            <Avatar photoKey={need.offeredTo.photoKey} name={need.offeredTo.name} size={24} tone="c" />
                            <span>
                              <b>{firstName(need.offeredTo.name)}</b>
                              {need.offeredTo.distance ? ` · ${need.offeredTo.distance}` : ""}
                            </span>
                          </div>
                          <button
                            className="btn btn--pine btn--sm"
                            type="button"
                            disabled={busy === need.id}
                            onClick={() => void assign(need.id, need.offeredTo!.id)}
                          >
                            <span>
                              Assign<span className="desk-only"> {firstName(need.offeredTo.name)}</span>
                            </span>
                          </button>
                        </>
                      ) : (
                        <>
                          <div className="match match--none">
                            <Icon name="search" size={16} />
                            <span>No one free yet</span>
                          </div>
                          <a className="btn btn--ghost btn--sm" href="/needs" onClick={linkClick("/needs")}>
                            <span className="desk-only">Find a volunteer</span>
                            <span className="phone-only">Find help</span>
                          </a>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No needs are waiting. Every request from tonight has a student.</p>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <h3>Tonight’s calls</h3>
              <a className="link" href="/residents" onClick={linkClick("/residents")}>
                All residents
                <Icon name="arrow-right" size={16} />
              </a>
            </div>
            <table className="desk-only ov-calls">
              <thead>
                <tr>
                  <th>Neighbor</th>
                  <th>Time</th>
                  <th>Care level</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.calls.map((call) => (
                  <tr key={call.callId}>
                    <td>
                      <div className="who">
                        <Avatar photoKey={call.resident.photoKey} name={call.resident.name} size={36} />
                        <div>
                          <div className="who-name">{call.resident.name}</div>
                          <div className="who-sub">{call.resident.area}</div>
                        </div>
                      </div>
                    </td>
                    <td className="num">{call.time}</td>
                    <td>
                      <Care level={call.careLevel} />
                    </td>
                    <td>
                      <span className={`pill pill--${call.status.kind}`}>{call.status.label}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="phone-only ov-call-list">
              {data.calls.map((call) => (
                <li className="call-row" key={call.callId}>
                  <Avatar photoKey={call.resident.photoKey} name={call.resident.name} size={40} />
                  <div className="call-main">
                    <div className="who-name">{call.resident.name}</div>
                    <div className="who-sub">
                      {call.time} · {call.resident.area}
                    </div>
                  </div>
                  <span className={`pill pill--${call.status.kind}`}>{call.status.short}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="col">
          {data.upNext ? (
            <section className="card">
              <div className="card-head">
                <h3>Up next</h3>
                <span className="who-sub">
                  <Icon name="clock" size={16} />
                  {data.upNext.time}
                </span>
              </div>
              <div className="next">
                <div className="next-who">
                  <Avatar photoKey={data.upNext.resident.photoKey} name={data.upNext.resident.name} size={64} />
                  <div>
                    <div className="next-name">{data.upNext.resident.name}</div>
                    <div className="who-sub">
                      {data.upNext.resident.area} · {data.upNext.plan}
                    </div>
                  </div>
                </div>
                {data.upNext.lastCall ? (
                  <div className="notes">
                    <span className="notes-l">From last call</span>
                    <span>{data.upNext.lastCall}</span>
                  </div>
                ) : null}
                <div className="chips">
                  {data.upNext.chips.map((chip) => (
                    <span className="chip" key={chip}>
                      {chip}
                    </span>
                  ))}
                </div>
                <button className="btn btn--ghost" type="button" onClick={() => navigate(`/simulator?resident=${data.upNext!.resident.id}`)}>
                  <Icon name="phone" size={18} />
                  Call {firstName(data.upNext.resident.name)} now
                </button>
              </div>
            </section>
          ) : null}

          <section className="card">
            <div className="card-head">
              <h3>On shift</h3>
              <a className="link" href="/volunteers" onClick={linkClick("/volunteers")}>
                Volunteers
                <Icon name="arrow-right" size={16} />
              </a>
            </div>
            <ul>
              {data.onShift.map((volunteer) => (
                <li className="vol" key={volunteer.id}>
                  <Avatar photoKey={volunteer.photoKey} name={volunteer.name} size={40} />
                  <div className="vol-main">
                    <div className="who-name">{volunteer.name}</div>
                    <div className="who-sub">
                      <span className={`sdot sdot--${volunteer.busy ? "off" : "free"}`} />
                      {volunteer.status}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          {data.coldSnap ? (
            <section className="card weather">
              <span className="wi">
                <Icon name="thermometer" size={20} />
              </span>
              <div>
                <div className="who-name">Cold snap tomorrow</div>
                <p className="who-sub weather-text">
                  {data.coldSnap.lowLabel} overnight. Porchlight will add an extra check-in call for {data.coldSnap.extraCalls} neighbors who live alone.
                </p>
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
