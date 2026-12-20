export interface RelayTwimlOptions {
  publicBaseUrl: string;
  welcomeGreeting: string;
  hints: string[];
  parameters: Record<string, string>;
}

const XML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

export function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => XML_ESCAPES[char] ?? char);
}

/** TwiML that connects an answered call to the ConversationRelay WebSocket. */
export function relayTwiml({ publicBaseUrl, welcomeGreeting, hints, parameters }: RelayTwimlOptions): string {
  const host = new URL(publicBaseUrl).host;
  const params = Object.entries(parameters)
    .map(([name, value]) => `<Parameter name="${escapeXml(name)}" value="${escapeXml(value)}"/>`)
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8"?><Response>` +
    `<Connect action="https://${host}/twilio/relay-ended">` +
    `<ConversationRelay url="wss://${host}/relay" welcomeGreeting="${escapeXml(welcomeGreeting)}" ` +
    `language="en-US" interruptible="any" hints="${escapeXml(hints.join(", "))}">` +
    params +
    `</ConversationRelay></Connect></Response>`
  );
}

export interface OutboundCallRequest {
  accountSid: string;
  authToken: string;
  from: string;
  to: string;
  twiml: string;
  fetchImpl?: typeof fetch;
}

/** Places an outbound call with Twilio's REST API and returns the call SID. */
export async function createOutboundCall({ accountSid, authToken, from, to, twiml, fetchImpl = fetch }: OutboundCallRequest): Promise<string> {
  const response = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Calls.json`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ To: to, From: from, Twiml: twiml }),
  });
  const payload = (await response.json().catch(() => ({}))) as { sid?: string; message?: string; code?: number };
  if (!response.ok || !payload.sid) {
    throw new Error(`Twilio refused the call (HTTP ${response.status}${payload.code ? `, code ${payload.code}` : ""}): ${payload.message ?? "no message"}`);
  }
  return payload.sid;
}
