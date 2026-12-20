import { useMemo, useState } from "react";
import { usePoll } from "../hooks/usePoll";
import { linkClick, navigate } from "../router";
import { Avatar } from "../ui/Avatar";
import { Care, type CareLevel } from "../ui/Care";
import { Icon } from "../ui/Icon";

interface ResidentRow {
  id: string;
  name: string;
  area: string;
  photoKey: string | null;
  careLevel: CareLevel;
  lastCall: { live: boolean; when: string; what: string } | null;
  nextCall: string | null;
  needs: { kind: "need" | "done"; label: string } | null;
}

type Filter = "all" | CareLevel;

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: "all", label: "All" },
  { key: "red", label: "Needs attention" },
  { key: "yellow", label: "Check in soon" },
  { key: "green", label: "Doing well" },
];

const PAGE = 9;

export function Residents() {
  const { data } = usePoll<{ residents: ResidentRow[]; coldSnapCalls: number }>("/api/residents", 15_000);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);

  const residents = useMemo(() => data?.residents ?? [], [data]);
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    return residents.filter(
      (row) => (filter === "all" || row.careLevel === filter) && (!words || `${row.name} ${row.area}`.toLowerCase().includes(words)),
    );
  }, [residents, filter, query]);
  const visible = showAll || query || filter !== "all" ? shown : shown.slice(0, PAGE);
  const count = (key: Filter) => (key === "all" ? residents.length : residents.filter((row) => row.careLevel === key).length);
  const open = (id: string) => navigate(`/residents/${id}`);

  return (
    <>
      <div className="head">
        <div>
          <h1>Residents</h1>
          <p className="head-sub">
            {residents.length} neighbors on the club’s call list. Porchlight calls each one on their own schedule and remembers what they shared.
          </p>
        </div>
      </div>

      {data?.coldSnapCalls ? (
        <div className="notice">
          <Icon name="snowflake" size={18} />
          <span>
            Cold snap tomorrow. Porchlight added an extra call for {data.coldSnapCalls} neighbors who live alone.
          </span>
          <a className="link desk-only" href="/schedule" onClick={linkClick("/schedule")}>
            See who
            <Icon name="arrow-right" size={16} />
          </a>
        </div>
      ) : null}

      <section className="card list-card">
        <div className="tools">
          <div className="fchips" role="group" aria-label="Care level">
            {FILTERS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`fchip${filter === item.key ? " is-on" : ""}`}
                aria-pressed={filter === item.key}
                onClick={() => setFilter(item.key)}
              >
                {item.label}
                <span>{count(item.key)}</span>
              </button>
            ))}
          </div>
          <label className="search">
            <Icon name="search" size={18} />
            <input placeholder="Search name or street" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search residents" />
          </label>
        </div>

        <table className="desk-only rl-table">
          <thead>
            <tr>
              <th>Neighbor</th>
              <th>Care level</th>
              <th>Last call</th>
              <th>Next call</th>
              <th>Needs</th>
              <th aria-label="Open" />
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.id} className="rl-row" onClick={() => open(row.id)}>
                <td>
                  <a className="who rl-link" href={`/residents/${row.id}`} onClick={linkClick(`/residents/${row.id}`)}>
                    <Avatar photoKey={row.photoKey} name={row.name} size={40} />
                    <div>
                      <div className="who-name">{row.name}</div>
                      <div className="who-sub">{row.area}</div>
                    </div>
                  </a>
                </td>
                <td>
                  <Care level={row.careLevel} />
                </td>
                <td>
                  {row.lastCall?.live ? (
                    <span className="pill pill--live">
                      <i className="ldot" />
                      On a call now
                    </span>
                  ) : row.lastCall ? (
                    <>
                      <div className="cell-top">{row.lastCall.when}</div>
                      <div className="cell-sub">{row.lastCall.what}</div>
                    </>
                  ) : (
                    <span className="muted">No calls yet</span>
                  )}
                </td>
                <td className="num">{row.nextCall ?? <span className="muted">None booked</span>}</td>
                <td>{row.needs ? <span className={`pill pill--${row.needs.kind}`}>{row.needs.label}</span> : <span className="muted">None</span>}</td>
                <td className="go">
                  <Icon name="chevron-right" size={18} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <ul className="phone-only plist">
          {visible.map((row) => (
            <li key={row.id}>
              <a className="prow" href={`/residents/${row.id}`} onClick={linkClick(`/residents/${row.id}`)}>
                <Avatar photoKey={row.photoKey} name={row.name} size={44} />
                <div className="prow-main">
                  <div className="who-name">{row.name}</div>
                  <Care level={row.careLevel} />
                  <div className="who-sub">
                    {row.area}
                    {row.nextCall ? ` \u00b7 Next ${row.nextCall}` : ""}
                  </div>
                </div>
                <Icon name="chevron-right" size={18} />
              </a>
            </li>
          ))}
        </ul>

        {shown.length === 0 ? <p className="muted rl-empty">No neighbors match.</p> : null}
        <div className="list-foot">
          <span className="muted">
            Showing {visible.length} of {residents.length}
          </span>
          {visible.length < shown.length ? (
            <button className="btn btn--ghost btn--sm" type="button" onClick={() => setShowAll(true)}>
              Show all
            </button>
          ) : null}
        </div>
      </section>
    </>
  );
}
