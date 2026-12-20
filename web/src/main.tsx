import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { usePath } from "./router";
import { AppShell, SCREENS, screenForPath } from "./shell/AppShell";
import { Placeholder } from "./screens/Placeholder";
import { Live } from "./screens/Live";
import { Needs } from "./screens/Needs";
import { Overview } from "./screens/Overview";
import { ResidentDetail } from "./screens/ResidentDetail";
import { Residents } from "./screens/Residents";
import { Schedule } from "./screens/Schedule";
import { Simulator } from "./screens/Simulator";
import { Volunteers } from "./screens/Volunteers";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/live.css";
import "./styles/needs.css";
import "./styles/overview.css";
import "./styles/residents.css";
import "./styles/schedule.css";
import "./styles/simulator.css";
import "./styles/volunteers.css";

function App() {
  const path = usePath();
  const active = screenForPath(path);
  const residentId = /^\/residents\/([\w-]+)$/.exec(path)?.[1];
  let screen;
  if (active === "simulator") screen = <Simulator />;
  else if (active === "overview") screen = <Overview />;
  else if (active === "live") screen = <Live />;
  else if (active === "needs") screen = <Needs />;
  else if (active === "volunteers") screen = <Volunteers />;
  else if (active === "schedule") screen = <Schedule />;
  else if (residentId) screen = <ResidentDetail key={residentId} id={residentId} />;
  else if (active === "residents") screen = <Residents />;
  else screen = <Placeholder title={SCREENS[active].label} />;
  return (
    <AppShell
      active={active}
      back={residentId ? { label: "Residents", path: "/residents" } : active === "live" ? { label: "Overview", path: "/" } : undefined}
    >
      {screen}
    </AppShell>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
