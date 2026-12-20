import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { usePath } from "./router";
import { AppShell, SCREENS, screenForPath } from "./shell/AppShell";
import { Placeholder } from "./screens/Placeholder";
import { Overview } from "./screens/Overview";
import { Simulator } from "./screens/Simulator";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/overview.css";
import "./styles/simulator.css";

function App() {
  const active = screenForPath(usePath());
  const screen = active === "simulator" ? <Simulator /> : active === "overview" ? <Overview /> : <Placeholder title={SCREENS[active].label} />;
  return <AppShell active={active}>{screen}</AppShell>;
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
