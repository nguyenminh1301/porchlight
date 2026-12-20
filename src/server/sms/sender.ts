import type { Config } from "../config.js";

export interface SmsResult {
  sent: boolean;
  /** Twilio message SID when a real text went out. */
  sid?: string;
  /** Where the text actually went (the demo redirect may change it). */
  to: string;
}

export interface SmsSender {
  send(to: string, body: string): Promise<SmsResult>;
}

/** Records nothing and sends nothing: used when Twilio is not configured, and in tests. */
export class LogOnlySmsSender implements SmsSender {
  readonly sent: Array<{ to: string; body: string }> = [];
  async send(to: string, body: string): Promise<SmsResult> {
    this.sent.push({ to, body });
    return { sent: false, to };
  }
}

/** Sends texts through Twilio. Every text goes to DEMO_SMS_TO when set, whoever the recipient is. */
export class TwilioSmsSender implements SmsSender {
  constructor(
    private readonly options: { accountSid: string; authToken: string; from: string; redirectTo?: string; fetchImpl?: typeof fetch },
  ) {}

  async send(to: string, body: string): Promise<SmsResult> {
    const { accountSid, authToken, from, redirectTo, fetchImpl = fetch } = this.options;
    const target = redirectTo ?? to;
    const response = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ To: target, From: from, Body: body }),
    });
    const payload = (await response.json().catch(() => ({}))) as { sid?: string; message?: string };
    if (!response.ok || !payload.sid) throw new Error(`Twilio refused the text (HTTP ${response.status}): ${payload.message ?? "no message"}`);
    return { sent: true, sid: payload.sid, to: target };
  }
}

/**
 * Real texts only go out when Twilio is configured AND a demo redirect number is set, so the
 * fictional sample numbers are never texted.
 */
export function createSmsSender(config: Config): SmsSender {
  if (config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN && config.TWILIO_PHONE_NUMBER && config.DEMO_SMS_TO) {
    return new TwilioSmsSender({
      accountSid: config.TWILIO_ACCOUNT_SID,
      authToken: config.TWILIO_AUTH_TOKEN,
      from: config.TWILIO_PHONE_NUMBER,
      redirectTo: config.DEMO_SMS_TO,
    });
  }
  return new LogOnlySmsSender();
}
