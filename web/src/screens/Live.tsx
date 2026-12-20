import { useEffect, useRef, useState } from "react";
import { postJson } from "../api";
import { mmss, useElapsed, usePoll } from "../hooks/usePoll";
import { linkClick } from "../router";
import { Avatar } from "../ui/Avatar";
import { Care, type CareLevel } from "../ui/Care";
import { Icon } from "../ui/Icon";
import type { IconName } from "../ui/icon-paths";

interface Line {
  speaker: "agent" | "resident" | "event";
  time: string;
  text: string;
  icon: IconName | null;
  tone: "red" | "pine" | null;
}

interface LiveData {
  now: string;
  call: {
    id: string;
    startedAt: string;
    /** A call from the demo data, not one Porchlight is on right now. */
    sample: boolean;
    frozenSeconds: number | null;
    startedLabel: string;
    dayLabel: string;
    resident: { id: string; name: string; preferredName: string; photoKey: string | null; line: string };
    transcript: Line[];
    speaking: string | null;
    safety: { heard: boolean; text: string };
    noticed: Array<{ icon: IconName; label: string; text: string }>;
    careChange: { from: CareLevel; to: CareLevel } | null;
    helper: { needId: string; volunteerId: string; name: string; photoKey: string | null; line: string; accepted: boolean } | null;
  } | null;
  next: { name: string; when: string } | null;
}

const BARS = [10, 18, 30, 22, 38, 26, 44, 30, 20, 34, 48, 28, 18, 36, 24, 14, 28, 40, 22, 12, 26, 32, 16, 10];

function Agent() {
  return (
    <span className="agent">
      <img src="/img/porchlight-mark.svg" alt="" />
    </span>
  );
}

export function Live() {
  const { data, receivedAt, reload } = usePoll<LiveData>("/api/live", 2000);
  const call = data?.call ?? null;
  const elapsed = useElapsed(call?.startedAt, data ? Date.parse(data.now) - receivedAt : 0);
  const [assigning, setAssigning] = useState(false);
  const scrolled = useRef(false);

  useEffect(() => {
    if (!scrolled.current && window.location.hash === "#transcript" && call) {
      scrolled.current = true;
      document.getElementById("transcript")?.scrollIntoView();
    }
  }, [call]);

  if (!data) return <div aria-busy="true" />;

  if (!call) {
    return (
      <>
        <div className="head">
          <div>
            <h1>Live call</h1>
            <p className="head-sub">Porchlight is not on a call right now.{data.next ? ` Next up: ${data.next.name}, ${data.next.when}.` : ""}</p>
          </div>
        </div>
        <section className="card live-empty">
          <Icon name="phone-off" size={22} />
          <p>When Porchlight calls a neighbor, the conversation shows here as it happens. You can try a call yourself in the simulator.</p>
          <a className="btn btn--pine" href="/simulator" onClick={linkClick("/simulator")}>
            <Icon name="mic" size={18} />
            Open the simulator
          </a>
        </section>
      </>
    );
  }

  const assign = async () => {
    if (!call.helper) return;
    setAssigning(true);
    try {
      await postJson(`/api/needs/${encodeURIComponent(call.helper.needId)}/assign`, { volunteerId: call.helper.volunteerId });
      reload();
    } finally {
      setAssigning(false);
    }
  };
  const helperFirst = call.helper?.name.split(" ")[0] ?? "";

  return (
    <>
      <div className="head">
        <div>
          <div className="eyebrow">
            <Icon name="phone-call" size={18} />
            <span>
              {call.dayLabel} · started {call.startedLabel}
            </span>
          </div>
          <h1>Live call</h1>
          {call.sample ? (
            <p className="head-sub">This is a sample call from the demo data. A real call shows here while Porchlight is on it.</p>
          ) : null}
        </div>
      </div>

      <section className={`callbar${call.sample ? " callbar--sample" : ""}`}>
        <div className="cb-who">
          <Avatar photoKey={call.resident.photoKey} name={call.resident.name} size={64} />
          <div>
            <a className="cb-name" href={`/residents/${call.resident.id}`} onClick={linkClick(`/residents/${call.resident.id}`)}>
              {call.resident.name}
            </a>
            <div className="who-sub">{call.resident.line}</div>
          </div>
        </div>
        <div className="wave" aria-hidden="true">
          {BARS.map((height, index) => (
            <i key={index} style={{ height, animationDelay: `${(index % 6) * 0.12}s` }} />
          ))}
        </div>
        <div className="cb-time">
          <span className={`live-chip live-chip--light${call.sample ? " live-chip--sample" : ""}`}>
            <i />
            {call.sample ? "Sample" : "Live"}
          </span>
          <span className="cb-clock num">{mmss(call.sample ? (call.frozenSeconds ?? 0) : elapsed)}</span>
        </div>
      </section>

      <div className="grid">
        <div className="col">
          <section className="card" id="transcript">
            <div className="card-head">
              <h3>Transcript</h3>
              <span className="who-sub">Updates as they talk</span>
            </div>
            <ul className="tx">
              {call.transcript.map((line, index) =>
                line.speaker === "event" ? (
                  <li key={index} className={`ev ev--${line.tone ?? "pine"}`}>
                    <Icon name={line.icon ?? "info"} size={16} />
                    <span>{line.text}</span>
                    <span className="ev-t num">{line.time}</span>
                  </li>
                ) : (
                  <li key={index} className="line">
                    {line.speaker === "agent" ? <Agent /> : <Avatar photoKey={call.resident.photoKey} name={call.resident.name} size={36} />}
                    <div className="line-main">
                      <div className="line-head">
                        <span className="who-name">{line.speaker === "agent" ? "Porchlight" : call.resident.preferredName}</span>
                        <span className="who-sub num">{line.time}</span>
                      </div>
                      <p>{line.text}</p>
                    </div>
                  </li>
                ),
              )}
              {call.speaking ? (
                <li className="line is-speaking">
                  <Agent />
                  <div className="line-main">
                    <div className="line-head">
                      <span className="who-name">Porchlight</span>
                      <span className="speaking">
                        <i />
                        <i />
                        <i />
                        Speaking
                      </span>
                    </div>
                    <p>{call.speaking}</p>
                  </div>
                </li>
              ) : null}
            </ul>
          </section>
        </div>

        <div className="col">
          <section className={`card safe${call.safety.heard ? " safe--alert" : ""}`}>
            <div className="safe-head">
              <span className="safe-ic">
                <Icon name={call.safety.heard ? "alert" : "shield"} size={20} />
              </span>
              <div>
                <div className="who-name">{call.safety.heard ? "Emergency words heard" : "No emergency words heard"}</div>
                <div className="who-sub">Checked on every sentence</div>
              </div>
            </div>
            <p className="fine safe-fine">{call.safety.text}</p>
          </section>

          <section className="card">
            <div className="card-head">
              <h3>What Porchlight noticed</h3>
            </div>
            {call.noticed.length ? (
              <ul className="facts">
                {call.noticed.map((item) => (
                  <li key={`${item.label}-${item.text}`}>
                    <Icon name={item.icon} size={18} />
                    <div>
                      <div className="who-sub">{item.label}</div>
                      <div>{item.text}</div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Nothing yet. Porchlight notes check-ins and needs as they come up.</p>
            )}
            {call.careChange ? (
              <div className="care-change">
                <Care level={call.careChange.from} />
                <Icon name="arrow-right" size={16} />
                <Care level={call.careChange.to} />
              </div>
            ) : null}
          </section>

          {call.helper ? (
            <section className="card">
              <div className="card-head">
                <h3>Who can help</h3>
                <a className="link" href="/needs" onClick={linkClick("/needs")}>
                  Needs queue
                  <Icon name="arrow-right" size={16} />
                </a>
              </div>
              <div className="helper">
                <Avatar photoKey={call.helper.photoKey} name={call.helper.name} size={48} tone="c" />
                <div>
                  <div className="who-name">{call.helper.name}</div>
                  <div className="who-sub">{call.helper.line}</div>
                </div>
              </div>
              {call.helper.accepted ? (
                <p className="fine helper-note">{helperFirst} has taken it and has the address.</p>
              ) : (
                <>
                  <p className="fine helper-note">{helperFirst} is the best fit nearby. Assign them here and they get the address.</p>
                  <button className="btn btn--pine wide" type="button" disabled={assigning} onClick={() => void assign()}>
                    Assign {helperFirst}
                  </button>
                </>
              )}
            </section>
          ) : null}
        </div>
      </div>
    </>
  );
}
