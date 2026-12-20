import { useEffect, useState } from "react";

type Health = { status: string; llmProfile: string };
type ServerState = { kind: "loading" } | { kind: "up"; health: Health } | { kind: "down" };

export function App() {
  const [server, setServer] = useState<ServerState>({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/health", { signal: controller.signal })
      .then((response) => (response.ok ? (response.json() as Promise<Health>) : Promise.reject(new Error("bad status"))))
      .then((health) => setServer({ kind: "up", health }))
      .catch(() => {
        if (!controller.signal.aborted) setServer({ kind: "down" });
      });
    return () => controller.abort();
  }, []);

  return (
    <main className="shell">
      <div className="card">
        <p className="eyebrow">Elm Street Student Club</p>
        <h1>Porchlight</h1>
        <p className="lede">Friendly phone check-ins for neighbors who live alone, and small tasks for the students who help them.</p>
        <p className={`status status--${server.kind}`} role="status">
          <span className="dot" aria-hidden="true" />
          {server.kind === "loading" && "Checking the server"}
          {server.kind === "up" && `Server is up · ${server.health.llmProfile} profile`}
          {server.kind === "down" && "Server is not answering"}
        </p>
      </div>
    </main>
  );
}
