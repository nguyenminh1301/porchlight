import { useEffect, useState } from "react";
import { getJson, postJson } from "../api";
import { usePoll } from "../hooks/usePoll";
import { linkClick } from "../router";
import { Avatar } from "../ui/Avatar";
import { Icon } from "../ui/Icon";
import { NEED_ICON } from "./Overview";

interface Person {
  id: string;
  name: string;
  area?: string;
  photoKey: string | null;
}

interface NeedsData {
  waiting: Array<{
    id: string;
    type: string;
    description: string;
    careLevel: "red" | "yellow" | "green";
    resident: Person;
    source: string;
    due: string;
    offeredTo: (Person & { line: string; why: string; partner: string | null; text: string | null }) | null;
    note: string | null;
  }>;
  inProgress: Array<{
    id: string;
    type: string;
    description: string;
    resident: Person;
    student: (Person & { partner: string | null; line: string; onTheWay: boolean }) | null;
    due: string | null;
  }>;
  done: Array<{ id: string; type: string; description: string; resident: Person; by: { name: string; photoKey: string | null } | null; when: string }>;
}

interface Candidate {
  id: string;
  name: string;
  photoKey: string | null;
  line: string;
  free: boolean;
}

type Lane = "waiting" | "progress" | "done";
const first = (name: string) => name.split(" ")[0] ?? name;

function Candidates({ needId, onPick }: { needId: string; onPick: (volunteerId: string) => void }) {
  const [list, setList] = useState<Candidate[] | null>(null);
  useEffect(() => {
    let alive = true;
    getJson<{ candidates: Candidate[] }>(`/api/needs/${encodeURIComponent(needId)}/candidates`)
      .then((body) => alive && setList(body.candidates))
      .catch(() => alive && setList([]));
    return () => {
      alive = false;
    };
  }, [needId]);
  if (list === null) return <p className="who-sub">Looking for students…</p>;
  if (!list.length) return <p className="who-sub">No student has the skills for this one.</p>;
  return (
    <ul className="cands">
      {list.map((candidate) => (
        <li key={candidate.id} className="cand">
          <Avatar photoKey={candidate.photoKey} name={candidate.name} size={32} tone="c" />
          <div className="cand-main">
            <div className="who-name">{candidate.name}</div>
            <div className={`who-sub${candidate.free ? "" : " cand-busy"}`}>{candidate.line}</div>
          </div>
          <button className="btn btn--ghost btn--sm" type="button" onClick={() => onPick(candidate.id)}>
            Assign
          </button>
        </li>
      ))}
    </ul>
  );
}

function AddNeed({ onDone }: { onDone: () => void }) {
  const [residents, setResidents] = useState<Array<{ id: string; name: string }> | null>(null);
  const [form, setForm] = useState({ residentId: "", type: "groceries", description: "", dueBy: "" });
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
      await postJson("/api/needs", { ...form, urgency: "normal" });
      onDone();
    } catch {
      setError("That did not save. Check the neighbor, the description and a time that has not passed.");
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
      <span className="editor-l">Add a need</span>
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
          <span className="who-sub">Kind of help</span>
          <select className="field" value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value })}>
            {Object.keys(NEED_ICON).map((type) => (
              <option key={type} value={type}>
                {type.charAt(0).toUpperCase() + type.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label className="form-wide">
          <span className="who-sub">What is needed</span>
          <input className="field" required minLength={3} maxLength={120} value={form.description} placeholder="For example: Pick up a prescription" onChange={(event) => setForm({ ...form, description: event.target.value })} />
        </label>
        <label>
          <span className="who-sub">Done by</span>
          <input className="field" type="datetime-local" required value={form.dueBy} onChange={(event) => setForm({ ...form, dueBy: event.target.value })} />
        </label>
      </div>
      <p className="who-sub">Porchlight offers it to the best free student by text straight away.</p>
      {error ? <p className="form-error">{error}</p> : null}
      <div className="editor-actions">
        <button className="btn btn--ghost btn--sm" type="button" onClick={onDone}>
          Cancel
        </button>
        <button className="btn btn--pine btn--sm" type="submit">
          Add need
        </button>
      </div>
    </form>
  );
}

export function Needs() {
  const { data, reload } = usePoll<NeedsData>("/api/needs", 8000);
  const [lane, setLane] = useState<Lane>("waiting");
  const [picking, setPicking] = useState<string | null>(null);
  const [finishing, setFinishing] = useState<{ id: string; hours: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [showAllDone, setShowAllDone] = useState(false);

  if (!data) return <div aria-busy="true" />;

  const assign = async (needId: string, volunteerId: string) => {
    await postJson(`/api/needs/${encodeURIComponent(needId)}/assign`, { volunteerId }).catch(() => undefined);
    setPicking(null);
    reload();
  };
  const finish = async () => {
    if (!finishing) return;
    const hours = Number.parseFloat(finishing.hours);
    if (!Number.isFinite(hours) || hours <= 0) return;
    await postJson(`/api/needs/${encodeURIComponent(finishing.id)}/done`, { hours }).catch(() => undefined);
    setFinishing(null);
    reload();
  };
  const doneShown = showAllDone ? data.done : data.done.slice(0, 3);

  return (
    <>
      <div className="head nq-head">
        <div>
          <h1>Needs queue</h1>
          <p className="head-sub">Porchlight logs a need when a neighbor asks for help on a call. Students take them by text or here.</p>
        </div>
        <div className="head-actions">
          <button className="btn btn--ghost" type="button" onClick={() => setAdding(true)}>
            <Icon name="plus" size={18} />
            Add a need
          </button>
        </div>
      </div>

      {adding ? (
        <AddNeed
          onDone={() => {
            setAdding(false);
            reload();
          }}
        />
      ) : null}

      <div className="seg phone-only nq-seg" role="tablist" aria-label="Needs">
        {(
          [
            ["waiting", "Waiting", data.waiting.length],
            ["progress", "In progress", data.inProgress.length],
            ["done", "Done", data.done.length],
          ] as Array<[Lane, string, number]>
        ).map(([key, label, count]) => (
          <button key={key} type="button" role="tab" aria-selected={lane === key} className={lane === key ? "is-on" : ""} onClick={() => setLane(key)}>
            {label} <b>{count}</b>
          </button>
        ))}
      </div>

      <div className="board">
        <section className={`lane${lane === "waiting" ? "" : " lane--hide"}`}>
          <div className="lane-head">
            <h3>Waiting for a student</h3>
            <span className="lane-n">{data.waiting.length}</span>
          </div>
          <ul className="lane-list">
            {data.waiting.length === 0 ? <li className="nc lane-empty">Every need has a student.</li> : null}
            {data.waiting.map((need) => (
              <li className="nc" key={need.id}>
                <div className="nc-top">
                  <span className={`nc-ic nc-ic--${need.careLevel === "green" ? "pine" : need.careLevel}`}>
                    <Icon name={NEED_ICON[need.type] ?? "list-checks"} size={20} />
                  </span>
                  <div className="nc-main">
                    <div className="nc-title">{need.description}</div>
                    <a className="who-sub nc-who" href={`/residents/${need.resident.id}`} onClick={linkClick(`/residents/${need.resident.id}`)}>
                      <Avatar photoKey={need.resident.photoKey} name={need.resident.name} size={20} />
                      <span>
                        {need.resident.name} · {need.resident.area}
                      </span>
                    </a>
                  </div>
                </div>
                <div className="nc-meta">
                  <span>
                    <Icon name="phone-call" size={14} />
                    {need.source}
                  </span>
                  <span>
                    <Icon name="clock" size={14} />
                    {need.due}
                  </span>
                </div>
                {need.offeredTo ? (
                  <>
                    <div className="nq-match">
                      <div className="match-who">
                        <Avatar photoKey={need.offeredTo.photoKey} name={need.offeredTo.name} size={32} tone="c" />
                        <div>
                          <div className="who-name">{need.offeredTo.name}</div>
                          <div className="who-sub">{need.offeredTo.line}</div>
                        </div>
                      </div>
                      <p className="why">
                        <Icon name="sparkle" size={14} />
                        <span>
                          {need.offeredTo.why}
                          {need.offeredTo.partner ? ` Goes with ${need.offeredTo.partner}.` : ""}
                        </span>
                      </p>
                    </div>
                    {need.offeredTo.text ? (
                      <div className="sms">
                        <div className="sms-l">
                          <Icon name="message" size={14} />
                          Text {first(need.offeredTo.name)} got
                        </div>
                        <p>{need.offeredTo.text}</p>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <div className="nq-match nq-match--none">
                    <Icon name="search" size={16} />
                    <span>{need.note}</span>
                  </div>
                )}
                {picking === need.id ? <Candidates needId={need.id} onPick={(volunteerId) => void assign(need.id, volunteerId)} /> : null}
                <div className="acts">
                  {need.offeredTo ? (
                    <button className="btn btn--pine btn--sm" type="button" onClick={() => void assign(need.id, need.offeredTo!.id)}>
                      Assign {first(need.offeredTo.name)}
                    </button>
                  ) : null}
                  <button className="btn btn--ghost btn--sm" type="button" onClick={() => setPicking(picking === need.id ? null : need.id)}>
                    {picking === need.id ? "Hide students" : need.offeredTo ? "Other students" : "Pick a student"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className={`lane${lane === "progress" ? "" : " lane--hide"}`}>
          <div className="lane-head">
            <h3>In progress</h3>
            <span className="lane-n">{data.inProgress.length}</span>
          </div>
          <ul className="lane-list">
            {data.inProgress.length === 0 ? <li className="nc lane-empty">Nothing in progress.</li> : null}
            {data.inProgress.map((need) => (
              <li className="nc" key={need.id}>
                <div className="nc-top">
                  <span className="nc-ic nc-ic--pine">
                    <Icon name={NEED_ICON[need.type] ?? "list-checks"} size={20} />
                  </span>
                  <div className="nc-main">
                    <div className="nc-title">{need.description}</div>
                    <div className="who-sub">
                      <Avatar photoKey={need.resident.photoKey} name={need.resident.name} size={20} />
                      <span>
                        {need.resident.name} · {need.resident.area}
                      </span>
                    </div>
                  </div>
                </div>
                {need.student ? (
                  <div className="taken">
                    <Avatar photoKey={need.student.photoKey} name={need.student.name} size={32} tone="c" />
                    <div>
                      <div className="who-name">
                        {need.student.name}
                        {need.student.partner ? ` and ${need.student.partner}` : ""}
                      </div>
                      <div className="who-sub">{need.student.line}</div>
                    </div>
                  </div>
                ) : null}
                <div className="steps">
                  <span className="st is-done">
                    <Icon name="check" size={14} />
                    Taken
                  </span>
                  {need.student?.onTheWay ? (
                    <span className="st is-on">
                      <i />
                      On the way
                    </span>
                  ) : null}
                  <button className="st st--btn" type="button" onClick={() => setFinishing({ id: need.id, hours: "1" })}>
                    Mark done
                  </button>
                </div>
                {finishing?.id === need.id ? (
                  <form
                    className="finish"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void finish();
                    }}
                  >
                    <label className="who-sub" htmlFor={`hours-${need.id}`}>
                      Hours to log
                    </label>
                    <input
                      id={`hours-${need.id}`}
                      className="field field--hours"
                      type="number"
                      min="0.25"
                      max="12"
                      step="0.25"
                      value={finishing.hours}
                      onChange={(event) => setFinishing({ ...finishing, hours: event.target.value })}
                    />
                    <button className="btn btn--pine btn--sm" type="submit">
                      Save
                    </button>
                  </form>
                ) : null}
                {need.due ? <p className="who-sub">{need.due}.</p> : null}
              </li>
            ))}
          </ul>
        </section>

        <section className={`lane${lane === "done" ? "" : " lane--hide"}`}>
          <div className="lane-head">
            <h3>Done this week</h3>
            <span className="lane-n">{data.done.length}</span>
          </div>
          <ul className="lane-list">
            {data.done.length === 0 ? <li className="nc lane-empty">Nothing done yet this week.</li> : null}
            {doneShown.map((need) => (
              <li className="nc nc--done" key={need.id}>
                <div className="nc-top">
                  <span className="nc-ic nc-ic--done">
                    <Icon name="check" size={18} />
                  </span>
                  <div className="nc-main">
                    <div className="nc-title">{need.description}</div>
                    <div className="who-sub">
                      <Avatar photoKey={need.resident.photoKey} name={need.resident.name} size={20} />
                      <span>{need.resident.name}</span>
                    </div>
                  </div>
                </div>
                {need.by ? (
                  <div className="done-by">
                    <Avatar photoKey={need.by.photoKey} name={need.by.name} size={20} tone="c" />
                    <span>
                      {need.by.name} · {need.when}
                    </span>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {data.done.length > doneShown.length ? (
            <button className="link link-btn more" type="button" onClick={() => setShowAllDone(true)}>
              Show {data.done.length - doneShown.length} more
              <Icon name="arrow-right" size={16} />
            </button>
          ) : null}
        </section>
      </div>
    </>
  );
}
