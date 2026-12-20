import type { CareLevel } from "./ui/Care";

export interface ShellData {
  clubName: string;
  coordinatorName: string;
  needsWaiting: number;
  liveCall: boolean;
}

export interface ResidentCard {
  id: string;
  displayName: string;
  name: string;
  preferredName: string;
  area: string;
  tagline: string | null;
  photoKey: string | null;
  careLevel: CareLevel;
  careReasons: string[];
}

export async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return (await response.json()) as T;
}

export async function postJson<T>(path: string, body: unknown): Promise<T> {
  return getJson<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

/** The WebSocket address for a path on this server, ws:// or wss:// to match the page. */
export function socketUrl(path: string): string {
  const scheme = window.location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${window.location.host}${path}`;
}
