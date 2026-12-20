export interface SmsResult {
  sent: boolean;
  to: string;
}

/** Where Porchlight records an offer or an alert it would tell someone about. */
export interface SmsSender {
  send(to: string, body: string): Promise<SmsResult>;
}

/**
 * Porchlight sends no text messages: offers and alerts show on the dashboard, where the coordinator
 * assigns students and marks alerts seen. This sender only keeps what would have been said, for tests.
 */
export class LogOnlySmsSender implements SmsSender {
  readonly sent: Array<{ to: string; body: string }> = [];
  async send(to: string, body: string): Promise<SmsResult> {
    this.sent.push({ to, body });
    return { sent: false, to };
  }
}

export function createSmsSender(): SmsSender {
  return new LogOnlySmsSender();
}
