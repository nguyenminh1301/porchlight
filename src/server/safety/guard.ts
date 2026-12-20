/**
 * Emergency phrase guard. It runs on every resident utterance before the model sees it and matches
 * whole phrases only, so "could you help me" or "I fell asleep" never trip it.
 */

const CONTRACTIONS: Array<[RegExp, string]> = [
  [/\bcan't\b/g, "cannot"],
  [/\bcan not\b/g, "cannot"],
  [/\bi've\b/g, "i have"],
  [/\bi'm\b/g, "i am"],
  [/\bthere's\b/g, "there is"],
  [/\bit's\b/g, "it is"],
  [/\bdon't\b/g, "do not"],
];

/** Lowercase, straight apostrophes, contractions expanded, punctuation turned into spaces. */
export function normalizeUtterance(text: string): string {
  let value = text.toLowerCase().replace(/[\u2018\u2019\u02bc`]/g, "'");
  value = value.replace(/[^a-z0-9' ]+/g, " ");
  for (const [pattern, replacement] of CONTRACTIONS) value = value.replace(pattern, replacement);
  return ` ${value.replace(/'/g, "").replace(/\s+/g, " ").trim()} `;
}

export interface GuardMatch {
  phrase: string;
}

export class EmergencyGuard {
  private readonly phrases: Array<{ original: string; normalized: string }>;
  private readonly exceptions: string[];

  constructor(phrases: string[], exceptions: string[] = []) {
    this.phrases = phrases
      .map((original) => ({ original, normalized: normalizeUtterance(original).trim() }))
      .filter((phrase) => phrase.normalized.includes(" "));
    this.exceptions = exceptions.map((exception) => normalizeUtterance(exception).trim());
  }

  check(utterance: string): GuardMatch | null {
    const text = normalizeUtterance(utterance);
    for (const phrase of this.phrases) {
      let from = 0;
      for (;;) {
        const index = text.indexOf(` ${phrase.normalized} `, from);
        if (index === -1) break;
        const rest = text.slice(index + 1);
        const excused = this.exceptions.some((exception) => exception.startsWith(phrase.normalized) && rest.startsWith(`${exception} `));
        if (!excused) return { phrase: phrase.original };
        from = index + 1;
      }
    }
    return null;
  }
}

/** Spoken in full when the guard trips; the model cannot change or interrupt it. */
export const EMERGENCY_SCRIPT =
  "This sounds like an emergency. Please hang up now and call nine one one. I am letting the club coordinator know right away.";
