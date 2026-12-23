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

/** Words that can sit between "I" and the verb without changing what happened. */
const FILLER = "(?: (?:just|really|actually|have|had|kind of|sort of|went and))*";
/** Phone speech recognition often hears "I fell" as "I'm fail" or "I am failed". */
const MISHEARD_FELL = / i am (?:fail|failed|fell|fallen|fel)(?= )/g;
/** "I've had a bad fall", "I took a tumble". */
const HAD_A_FALL = new RegExp(` i${FILLER} (?:had|taken|took) a(?: (?:bad|nasty|little|small|big|terrible|real))? (?:fall|tumble)(?= )`, "g");
/** "I just fell", "I have fallen", "I just fall", "I fel" (typos and tense slips). */
const FELL = new RegExp(` i${FILLER} (fell|fall|fallen|falled|fel|felled)(?= )`, "g");
/** Before a present-tense "fall", these mean it has not happened: "if I fall", "afraid I might fall". */
const NOT_YET = new Set(["if", "when", "whenever", "case", "might", "may", "could", "would", "will", "to", "dont", "not", "afraid", "scared", "worried", "lest"]);

/** Rewrites the many ways of saying "I fell" as " i fell ", so one phrase in the settings covers them. */
function canonicalFalls(text: string): string {
  return text.replace(MISHEARD_FELL, " i fell").replace(HAD_A_FALL, " i fell").replace(FELL, (match: string, verb: string, offset: number) => {
    if (verb !== "fall") return " i fell";
    const before = text.slice(0, offset).trim().split(" ").pop() ?? "";
    return NOT_YET.has(before) ? match : " i fell";
  });
}

/** Lowercase, straight apostrophes, contractions expanded, punctuation turned into spaces, falls made one phrase. */
export function normalizeUtterance(text: string): string {
  let value = text.toLowerCase().replace(/[\u2018\u2019\u02bc`]/g, "'");
  value = value.replace(/[^a-z0-9' ]+/g, " ");
  for (const [pattern, replacement] of CONTRACTIONS) value = value.replace(pattern, replacement);
  return canonicalFalls(` ${value.replace(/'/g, "").replace(/\s+/g, " ").trim()} `);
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

/** Words that tell a resident is saying goodbye, for closing the call even if the model forgets to. */
const GOODBYE = /^(?:(?:ok|okay|alright|all right|well|thanks|thank you|yes|yeah|no)(?: so)? )*(?:bye(?: bye)?|goodbye|good bye|bye now|see you(?: later)?|talk (?:to you )?(?:later|soon)|i (?:have|got) to go(?: now)?|i must go|gotta go|good night)(?: (?:now|then|dear|for now|thanks|thank you|take care))*(?: [a-z]+)?$/;

/** True when the whole utterance is a goodbye, such as "Bye." or "Okay, bye now". */
export function isGoodbye(utterance: string): boolean {
  return GOODBYE.test(normalizeUtterance(utterance).trim());
}

/** Spoken in full when the guard trips; the model cannot change or interrupt it. */
export const EMERGENCY_SCRIPT =
  "This sounds like an emergency. Please hang up now and call nine one one yourself, because I can't make that call for you. I am letting the club coordinator know right away.";

/** Added to the goodbye of any call where the coordinator was alerted, so nobody hangs up without it. */
export const SAFETY_LINE = "If you are hurt or it gets worse, please hang up and call nine one one. The club coordinator already knows.";
