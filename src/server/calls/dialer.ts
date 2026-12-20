import type { Config } from "../config.js";
import type { Database } from "../db/database.js";
import { createOutboundCall, relayTwiml } from "../twilio/calls.js";
import { welcomeGreeting } from "../voice/prompt.js";
import { createCall, setCallProviderSid, type CallTrigger } from "./repository.js";

export type DialResult =
  | { ok: true; callId: string; callSid: string }
  | { ok: false; status: 404 | 429 | 502 | 503; error: string; callId?: string };

interface ResidentRow {
  preferred_name: string;
  area_label: string;
  club_name: string;
}

/** Places outbound calls. Every call goes to DEMO_DIAL_TO and the hourly cap applies to all callers. */
export class Dialer {
  private readonly recent: number[] = [];

  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly placeCall: typeof createOutboundCall = createOutboundCall,
    private readonly now: () => number = Date.now,
  ) {}

  get configured(): boolean {
    const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER, DEMO_DIAL_TO, PUBLIC_BASE_URL } = this.config;
    return Boolean(TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN && TWILIO_PHONE_NUMBER && DEMO_DIAL_TO && PUBLIC_BASE_URL);
  }

  /** TwiML that connects the answered call to the relay. */
  relayTwimlFor(callId: string, residentId: string): string | undefined {
    const resident = this.resident(residentId);
    if (!resident || !this.config.PUBLIC_BASE_URL) return undefined;
    return relayTwiml({
      publicBaseUrl: this.config.PUBLIC_BASE_URL,
      welcomeGreeting: welcomeGreeting({ clubName: resident.club_name, residentPreferredName: resident.preferred_name }),
      // Emergency words help speech recognition hear "I fell" rather than "I'm fail".
      hints: ["Porchlight", resident.club_name, resident.preferred_name, resident.area_label, "I fell", "I've fallen", "fell down", "can't get up", "goodbye"],
      parameters: { callId, residentId },
    });
  }

  /** Dials a resident, creating a call row, or reusing a scheduled one. */
  async dial(residentId: string, trigger: CallTrigger, scheduledCallId?: string): Promise<DialResult> {
    const { config, db } = this;
    if (!this.configured) return { ok: false, status: 503, error: "Phone calls are not configured on this server" };
    if (!this.resident(residentId)) return { ok: false, status: 404, error: "Unknown resident" };
    const hourAgo = this.now() - 60 * 60 * 1000;
    while (this.recent.length && this.recent[0]! < hourAgo) this.recent.shift();
    if (this.recent.length >= config.MAX_CALLS_PER_HOUR) return { ok: false, status: 429, error: "Hourly call limit reached" };

    let callId = scheduledCallId;
    if (callId) db.prepare("UPDATE calls SET status = 'dialing' WHERE id = ?").run(callId);
    else callId = createCall(db, { residentId, channel: "phone", trigger, status: "dialing" });

    const base = config.PUBLIC_BASE_URL!.replace(/\/$/, "");
    const answer = config.VOICEMAIL_DETECTION
      ? { url: `${base}/twilio/answer?callId=${encodeURIComponent(callId)}`, machineDetection: true }
      : { twiml: this.relayTwimlFor(callId, residentId) };
    this.recent.push(this.now());
    try {
      const callSid = await this.placeCall({
        accountSid: config.TWILIO_ACCOUNT_SID!,
        authToken: config.TWILIO_AUTH_TOKEN!,
        from: config.TWILIO_PHONE_NUMBER!,
        to: config.DEMO_DIAL_TO!,
        statusCallback: `${base}/twilio/call-status`,
        ...answer,
      });
      setCallProviderSid(db, callId, callSid);
      return { ok: true, callId, callSid };
    } catch {
      db.prepare("UPDATE calls SET status = 'failed', end_reason = 'dial_failed' WHERE id = ?").run(callId);
      return { ok: false, status: 502, error: "Twilio did not place the call", callId };
    }
  }

  private resident(residentId: string): ResidentRow | undefined {
    return this.db
      .prepare("SELECT r.preferred_name, r.area_label, c.name AS club_name FROM residents r JOIN clubs c ON c.id = r.club_id WHERE r.id = ?")
      .get(residentId) as ResidentRow | undefined;
  }
}
