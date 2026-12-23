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

/** Spoken to an answering machine. It carries no personal details. */
export function voicemailTwiml(clubName: string): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?><Response><Say>` +
    escapeXml(`Hello, this is Porchlight from the ${clubName}, calling for a friendly check-in. We will try again later. Goodbye.`) +
    `</Say><Hangup/></Response>`
  );
}

export interface OutboundCallRequest {
  accountSid: string;
  authToken: string;
  from: string;
  to: string;
  /** Inline TwiML, or a URL Twilio fetches when the call is answered. */
  twiml?: string;
  url?: string;
  statusCallback?: string;
  machineDetection?: boolean;
  fetchImpl?: typeof fetch;
}

/** Places an outbound call with Twilio's REST API and returns the call SID. */
export async function createOutboundCall(request: OutboundCallRequest): Promise<string> {
  const { accountSid, authToken, from, to, twiml, url, statusCallback, machineDetection, fetchImpl = fetch } = request;
  const params = new URLSearchParams({ To: to, From: from });
  if (url) params.set("Url", url);
  else if (twiml) params.set("Twiml", twiml);
  if (statusCallback) params.set("StatusCallback", statusCallback);
  if (machineDetection) params.set("MachineDetection", "DetectMessageEnd");
  const response = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Calls.json`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: params,
  });
  const payload = (await response.json().catch(() => ({}))) as { sid?: string; message?: string; code?: number };
  if (!response.ok || !payload.sid) {
    throw new Error(`Twilio refused the call (HTTP ${response.status}${payload.code ? `, code ${payload.code}` : ""}): ${payload.message ?? "no message"}`);
  }
  return payload.sid;
}
