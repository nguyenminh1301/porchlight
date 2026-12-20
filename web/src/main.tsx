import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { usePath } from "./router";
import { AppShell, SCREENS, screenForPath } from "./shell/AppShell";
import { Placeholder } from "./screens/Placeholder";
import { Simulator } from "./screens/Simulator";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/simulator.css";

function App() {
  const active = screenForPath(usePath());
  return (
    <AppShell active={active}>{active === "simulator" ? <Simulator /> : <Placeholder title={SCREENS[active].label} />}</AppShell>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
