import { createHmac, timingSafeEqual } from "node:crypto";

/** Twilio's request signature: HMAC-SHA1 over the URL followed by the sorted POST parameters. */
export function computeTwilioSignature(authToken: string, url: string, params: Record<string, string> = {}): string {
  const payload = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + params[key], url);
  return createHmac("sha1", authToken).update(payload, "utf8").digest("base64");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Checks a signature against every form of the URL Twilio might have signed. A WebSocket handshake
 * can be signed over its wss:// or https:// form, so both are tried.
 */
export function isValidTwilioSignature(
  authToken: string,
  signature: string | undefined,
  urls: string[],
  params: Record<string, string> = {},
): boolean {
  if (!signature) return false;
  return urls.some((url) => safeEqual(computeTwilioSignature(authToken, url, params), signature));
}

/** The URL forms to validate for a request path on the public base URL. */
export function candidateUrls(publicBaseUrl: string, path: string): string[] {
  const base = new URL(publicBaseUrl);
  const https = `https://${base.host}${path}`;
  const wss = `wss://${base.host}${path}`;
  return [https, wss];
}
