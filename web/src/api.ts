import type { CareLevel } from "./ui/Care";

export interface ShellData {
  clubName: string;
  coordinatorName: string;
  needsWaiting: number;
  liveCall: boolean;
  phoneReady: boolean;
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

const PASSWORD_KEY = "porchlight.password";
type PasswordAsker = () => Promise<string | null>;
let askPassword: PasswordAsker | null = null;

/** The app shell registers the dialog that asks for the coordinator password. */
export function setPasswordAsker(asker: PasswordAsker | null): void {
  askPassword = asker;
}

/** True when the server accepts this password for changes. */
export async function checkPassword(password: string): Promise<boolean> {
  const response = await fetch("/api/auth/check", { method: "POST", headers: { authorization: `Bearer ${password}` } });
  return response.ok;
}

export class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Sends a change. When the server asks for the coordinator password, the dialog asks once,
 * the password is kept for this browser tab, and the change is sent again.
 */
export async function sendJson<T>(method: "POST" | "PUT", path: string, body: unknown): Promise<T> {
  const send = (password: string | null) =>
    fetch(path, {
      method,
      headers: { "content-type": "application/json", ...(password ? { authorization: `Bearer ${password}` } : {}) },
      body: JSON.stringify(body),
    });
  let response = await send(sessionStorage.getItem(PASSWORD_KEY));
  if (response.status === 401 && askPassword) {
    const password = await askPassword();
    if (password) {
      sessionStorage.setItem(PASSWORD_KEY, password);
      response = await send(password);
    }
  }
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new RequestError(response.status, data.error ?? `${path} answered ${response.status}`);
  return data;
}

export const postJson = <T>(path: string, body: unknown) => sendJson<T>("POST", path, body);
export const putJson = <T>(path: string, body: unknown) => sendJson<T>("PUT", path, body);

/** The WebSocket address for a path on this server, ws:// or wss:// to match the page. */
export function socketUrl(path: string): string {
  const scheme = window.location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${window.location.host}${path}`;
}
