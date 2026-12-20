import { describe, expect, it } from "vitest";
import { candidateUrls, computeTwilioSignature, isValidTwilioSignature } from "./signature.js";

describe("Twilio signatures", () => {
  it("accepts a signature over the URL and sorted params", () => {
    const params = { To: "+15550100", CallSid: "CA123" };
    const signature = computeTwilioSignature("token", "https://host.test/twilio/relay-ended", params);
    expect(isValidTwilioSignature("token", signature, ["https://host.test/twilio/relay-ended"], params)).toBe(true);
  });

  it("rejects a wrong token, a changed param or a missing header", () => {
    const params = { CallSid: "CA123" };
    const signature = computeTwilioSignature("token", "https://host.test/x", params);
    expect(isValidTwilioSignature("other", signature, ["https://host.test/x"], params)).toBe(false);
    expect(isValidTwilioSignature("token", signature, ["https://host.test/x"], { CallSid: "CA999" })).toBe(false);
    expect(isValidTwilioSignature("token", undefined, ["https://host.test/x"], params)).toBe(false);
  });

  it("tries both the https and wss forms of a WebSocket URL", () => {
    const urls = candidateUrls("https://porchlight.test", "/relay");
    expect(urls).toEqual(["https://porchlight.test/relay", "wss://porchlight.test/relay"]);
    const signedAsWss = computeTwilioSignature("token", "wss://porchlight.test/relay");
    expect(isValidTwilioSignature("token", signedAsWss, urls)).toBe(true);
  });
});
