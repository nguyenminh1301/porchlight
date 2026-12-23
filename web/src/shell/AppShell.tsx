import { useEffect, useState, type ReactNode } from "react";
import { getJson, type ShellData } from "../api";
import { linkClick } from "../router";
import { Avatar } from "../ui/Avatar";
import { Icon } from "../ui/Icon";
import { PasswordDialog } from "./PasswordDialog";
import type { IconName } from "../ui/icon-paths";

export interface Screen {
  path: string;
  label: string;
  tab?: string;
  icon: IconName;
}

export type ScreenKey = "overview" | "live" | "needs" | "residents" | "volunteers" | "schedule" | "simulator" | "settings";

export const SCREENS: Record<ScreenKey, Screen> = {
  overview: { path: "/", label: "Overview", tab: "Overview", icon: "home" },
  live: { path: "/live", label: "Live call", tab: "Live", icon: "phone-call" },
  needs: { path: "/needs", label: "Needs queue", tab: "Needs", icon: "list-checks" },
  residents: { path: "/residents", label: "Residents", tab: "Residents", icon: "users" },
  volunteers: { path: "/volunteers", label: "Volunteers", icon: "heart" },
  schedule: { path: "/schedule", label: "Schedule", icon: "calendar" },
  simulator: { path: "/simulator", label: "Call simulator", icon: "mic" },
  settings: { path: "/settings", label: "Settings", icon: "sliders" },
};

const NAV: Array<{ group: string; items: ScreenKey[] }> = [
  { group: "Tonight", items: ["overview", "live", "needs"] },
  { group: "People", items: ["residents", "volunteers"] },
  { group: "Setup", items: ["schedule", "simulator", "settings"] },
];

const TABS: ScreenKey[] = ["overview", "live", "needs", "residents"];

function useShellData(): ShellData | undefined {
  const [data, setData] = useState<ShellData>();
  useEffect(() => {
    let alive = true;
    const load = () =>
      getJson<ShellData>("/api/shell")
        .then((value) => alive && setData(value))
        .catch(() => undefined);
    void load();
    const timer = window.setInterval(load, 15_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);
  return data;
}

function Brand() {
  return (
    <div className="brand">
      <img src="/img/porchlight-mark.svg" alt="" />
      <span className="brand-name">Porchlight</span>
    </div>
  );
}

export function AppShell({ active, back, children }: { active: ScreenKey; back?: { label: string; path: string }; children: ReactNode }) {
  const shell = useShellData();
  const extra = (key: ScreenKey) => {
    if (key === "live" && shell?.liveCall) return <span className="dot-live" aria-label="A call is live" />;
    if (key === "needs" && shell?.needsWaiting) return <span className="count">{shell.needsWaiting}</span>;
    return null;
  };
  const activeTab = TABS.includes(active) ? active : "more";

  return (
    <div className="app">
      <aside className="side" aria-label="Main">
        <div className="side-in">
          <Brand />
          <div className="club">{shell?.clubName ?? "\u00a0"}</div>
          {NAV.map(({ group, items }) => (
            <div className="nav-group" key={group}>
              <div className="nav-label">{group}</div>
              {items.map((key) => {
                const screen = SCREENS[key];
                const on = key === active;
                return (
                  <a
                    key={key}
                    className={`nav-item${on ? " is-active" : ""}`}
                    href={screen.path}
                    aria-current={on ? "page" : undefined}
                    onClick={linkClick(screen.path)}
                  >
                    <Icon name={screen.icon} />
                    <span className="nav-text">{screen.label}</span>
                    {extra(key)}
                  </a>
                );
              })}
            </div>
          ))}
          <div className="side-foot">
            <Avatar photoKey="jordan" name={shell?.coordinatorName ?? "Coordinator"} />
            <div>
              <div className="who-name">{shell?.coordinatorName ?? "\u00a0"}</div>
              <div className="who-sub">Coordinator</div>
            </div>
          </div>
        </div>
      </aside>
      <div>
        <header className="topbar phone-only">
          {back ? (
            <a className="back" href={back.path} onClick={linkClick(back.path)}>
              <Icon name="chevron-left" size={22} />
              <span>{back.label}</span>
            </a>
          ) : (
            <Brand />
          )}
          <Avatar photoKey="jordan" name={shell?.coordinatorName ?? "Coordinator"} />
        </header>
        <main className="main">
          <div className="wrap">{children}</div>
        </main>
        <nav className="tabbar phone-only" aria-label="Main">
          {TABS.map((key) => {
            const screen = SCREENS[key];
            return (
              <a key={key} className={`tab${key === activeTab ? " is-active" : ""}`} href={screen.path} onClick={linkClick(screen.path)}>
                <span className="tab-ic">
                  <Icon name={screen.icon} size={22} />
                </span>
                {screen.tab}
                {key === "needs" && shell?.needsWaiting ? <span className="badge">{shell.needsWaiting}</span> : null}
              </a>
            );
          })}
          <a className={`tab${activeTab === "more" ? " is-active" : ""}`} href={SCREENS.simulator.path} onClick={linkClick(SCREENS.simulator.path)}>
            <span className="tab-ic">
              <Icon name="more" size={22} />
            </span>
            More
          </a>
        </nav>
      </div>
      <PasswordDialog />
    </div>
  );
}

export function screenForPath(path: string): ScreenKey {
  const match = (Object.keys(SCREENS) as ScreenKey[]).find((key) => {
    const screenPath = SCREENS[key].path;
    return screenPath === "/" ? path === "/" : path === screenPath || path.startsWith(`${screenPath}/`);
  });
  return match ?? "overview";
}
