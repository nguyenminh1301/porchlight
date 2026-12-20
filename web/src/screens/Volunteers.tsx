import { useMemo, useState } from "react";
import { postJson } from "../api";
import { usePoll } from "../hooks/usePoll";
import { Avatar } from "../ui/Avatar";
import { Icon } from "../ui/Icon";

interface Volunteer {
  id: string;
  name: string;
  study: string;
  photoKey: string | null;
  onShift: boolean;
  hasCar: boolean;
  status: { kind: "busy" | "free" | "off"; text: string };
  skills: string[];
  hours: number;
  done: number;
}

interface VolunteersData {
  month: string;
  stats: { students: number; onShift: number; hours: number; done: number };
  volunteers: Volunteer[];
  toCheck: Array<{ id: string; name: string; photoKey: string | null; hours: number; task: string; how: string }>;
  idle: Array<{ name: string; photoKey: string | null }>;
}

type Filter = "all" | "shift" | "car" | "off";
const FILTERS: Array<{ key: Filter; label: string; test: (volunteer: Volunteer) => boolean }> = [
  { key: "all", label: "All", test: () => true },
  { key: "shift", label: "On shift", test: (volunteer) => volunteer.onShift },
  { key: "car", label: "Has a car", test: (volunteer) => volunteer.hasCar },
  { key: "off", label: "Off tonight", test: (volunteer) => !volunteer.onShift },
];
const PAGE = 8;
const doneText = (count: number) => (count === 0 ? "None yet" : `${count} need${count === 1 ? "" : "s"} done`);
const hoursText = (hours: number) => `${hours} h`;
const STATUS_DOT = { busy: "busy", free: "free", off: "off" } as const;

function namesList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

export function Volunteers() {
  const { data, reload } = usePoll<VolunteersData>("/api/volunteers", 15_000);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);

  const volunteers = useMemo(() => data?.volunteers ?? [], [data]);
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    const test = FILTERS.find((item) => item.key === filter)!.test;
    return volunteers.filter((volunteer) => test(volunteer) && (!words || `${volunteer.name} ${volunteer.skills.join(" ")}`.toLowerCase().includes(words)));
  }, [volunteers, filter, query]);
  const visible = showAll || query || filter !== "all" ? shown : shown.slice(0, PAGE);

  if (!data) return <div aria-busy="true" />;

  const approve = async (ids: string[]) => {
    setBusy(true);
    try {
      await postJson("/api/volunteers/hours/approve", { ids });
      reload();
    } finally {
      setBusy(false);
    }
  };

  const exportButton = (className: string) => (
    <a className={className} href="/api/volunteers/hours.csv" download>
      <Icon name="download" size={18} />
      Export hours (CSV)
    </a>
  );

  return (
    <>
      <div className="head">
        <div>
          <h1>Volunteers</h1>
          <p className="head-sub">Students in the club. Porchlight suggests the best fit for each need, and you assign it on the Needs queue.</p>
        </div>
        <div className="head-actions desk-only">{exportButton("btn btn--ghost")}</div>
      </div>

      <section className="stats" aria-label="Volunteers in numbers">
        <div className="kpi">
          <div className="kpi-n">{data.stats.students}</div>
          <div className="kpi-l">Students in the club</div>
        </div>
        <div className="kpi">
          <div className="kpi-n">{data.stats.onShift}</div>
          <div className="kpi-l">On shift tonight</div>
        </div>
        <div className="kpi">
          <div className="kpi-n">{hoursText(data.stats.hours)}</div>
          <div className="kpi-l">Service hours in {data.month}</div>
        </div>
        <div className="kpi">
          <div className="kpi-n">{data.stats.done}</div>
          <div className="kpi-l">Needs done in {data.month}</div>
        </div>
      </section>

      <div className="grid vl-grid">
        <section className="card list-card">
          <div className="card-head">
            <h3>Students</h3>
          </div>
          <div className="tools">
            <div className="fchips" role="group" aria-label="Filter students">
              {FILTERS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={`fchip${filter === item.key ? " is-on" : ""}`}
                  aria-pressed={filter === item.key}
                  onClick={() => setFilter(item.key)}
                >
                  {item.label}
                  <span>{volunteers.filter(item.test).length}</span>
                </button>
              ))}
            </div>
            <label className="search vl-search">
              <Icon name="search" size={18} />
              <input placeholder="Search name or skill" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search students" />
            </label>
          </div>

          <table className="desk-only vl-table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Tonight</th>
                <th>Helps with</th>
                <th className="r">{data.month}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((volunteer) => (
                <tr key={volunteer.id}>
                  <td>
                    <div className="who">
                      <Avatar photoKey={volunteer.photoKey} name={volunteer.name} size={40} />
                      <div>
                        <div className="who-name">{volunteer.name}</div>
                        <div className="who-sub">{volunteer.study}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className="vl-st">
                      <span className={`sdot sdot--${STATUS_DOT[volunteer.status.kind]}`} />
                      {volunteer.status.text}
                    </span>
                  </td>
                  <td>
                    <div className="skills">
                      {volunteer.skills.slice(0, 2).map((skill) => (
                        <span className="chip" key={skill}>
                          {skill}
                        </span>
                      ))}
                      {volunteer.skills.length > 2 ? (
                        <span className="chip chip--more" title={volunteer.skills.slice(2).join(", ")}>
                          +{volunteer.skills.length - 2}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="r">
                    <div className="num hrs">{hoursText(volunteer.hours)}</div>
                    <div className="cell-sub">{doneText(volunteer.done)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <ul className="phone-only plist">
            {visible.map((volunteer) => (
              <li className="vrow" key={volunteer.id}>
                <Avatar photoKey={volunteer.photoKey} name={volunteer.name} size={44} />
                <div className="prow-main">
                  <div className="who-name">{volunteer.name}</div>
                  <div className="who-sub">
                    <span className={`sdot sdot--${STATUS_DOT[volunteer.status.kind]}`} />
                    {volunteer.status.text}
                  </div>
                  <div className="who-sub">{volunteer.skills.join(" \u00b7 ")}</div>
                </div>
                <div className="prow-h">
                  <b className="num">{hoursText(volunteer.hours)}</b>
                  <span>{doneText(volunteer.done)}</span>
                </div>
              </li>
            ))}
          </ul>

          {shown.length === 0 ? <p className="muted rl-empty">No students match.</p> : null}
          <div className="list-foot">
            <span className="muted">
              Showing {visible.length} of {volunteers.length}
            </span>
            {visible.length < shown.length ? (
              <button className="btn btn--ghost btn--sm" type="button" onClick={() => setShowAll(true)}>
                Show all
              </button>
            ) : null}
          </div>
        </section>

        <div className="col">
          <section className="card">
            <div className="card-head">
              <h3>Hours to check</h3>
              {data.toCheck.length ? <span className="pill pill--next">{data.toCheck.length} new</span> : null}
            </div>
            <p className="vl-lead">When a task is marked done, its hours show here. They count once you approve them.</p>
            {data.toCheck.length ? (
              <>
                <ul className="reps">
                  {data.toCheck.map((report) => (
                    <li className="rep" key={report.id}>
                      <Avatar photoKey={report.photoKey} name={report.name} size={36} />
                      <div className="rep-main">
                        <div className="rep-top">
                          <span className="who-name">{report.name}</span>
                          <span className="rep-h num">{hoursText(report.hours)}</span>
                        </div>
                        <div className="who-sub">{report.task}</div>
                        <div className="rep-sms">
                          <Icon name="check" size={14} />
                          <span>{report.how}</span>
                        </div>
                        {reviewing ? (
                          <button className="btn btn--ghost btn--sm rep-ok" type="button" disabled={busy} onClick={() => void approve([report.id])}>
                            Approve {hoursText(report.hours)}
                          </button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="rep-acts">
                  <button className="btn btn--pine btn--sm" type="button" disabled={busy} onClick={() => void approve(data.toCheck.map((report) => report.id))}>
                    Approve all {data.toCheck.length}
                  </button>
                  <button className="btn btn--ghost btn--sm" type="button" onClick={() => setReviewing((value) => !value)}>
                    {reviewing ? "Done reviewing" : "Review one by one"}
                  </button>
                </div>
              </>
            ) : (
              <p className="muted">All reported hours are approved.</p>
            )}
          </section>

          {data.idle.length ? (
            <section className="card spread">
              <div className="spread-faces">
                {data.idle.slice(0, 3).map((person, index) => (
                  <Avatar key={person.name} photoKey={person.photoKey} name={person.name} size={36} tone={index % 2 ? "c" : "b"} />
                ))}
              </div>
              <div>
                <div className="who-name">Spreading the work</div>
                <p className="who-sub spread-text">
                  {namesList(data.idle.map((person) => person.name.split(" ")[0]!))} {data.idle.length === 1 ? "hasn’t" : "haven’t"} taken a need this month.
                  Porchlight leans toward {data.idle.length === 1 ? "this student" : "them"} for jobs that fit.
                </p>
              </div>
            </section>
          ) : null}
        </div>
      </div>
      {exportButton("btn btn--ghost phone-only fab-row")}
    </>
  );
}
