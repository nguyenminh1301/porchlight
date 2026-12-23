export type CareLevel = "green" | "yellow" | "red";

export const CARE_WORD: Record<CareLevel, string> = {
  green: "Doing well",
  yellow: "Check in soon",
  red: "Needs attention",
};

function Shape({ level }: { level: CareLevel }) {
  if (level === "green") {
    return (
      <svg className="pl-care__shape" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="5.5" />
      </svg>
    );
  }
  if (level === "yellow") {
    return (
      <svg className="pl-care__shape" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="5" fill="none" strokeWidth="1.6" />
        <path d="M8 3a5 5 0 0 0 0 10z" />
      </svg>
    );
  }
  return (
    <svg className="pl-care__shape" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 1.2 14.8 8 8 14.8 1.2 8z" />
      <rect x="7.25" y="4.4" width="1.5" height="4.6" rx=".75" fill="#fff" stroke="none" />
      <circle cx="8" cy="11.1" r=".95" fill="#fff" stroke="none" />
    </svg>
  );
}

/** Care level as a shape and a word, so it never relies on colour alone. */
export function Care({ level, chip = false }: { level: CareLevel; chip?: boolean }) {
  return (
    <span className={`care care--${level}${chip ? " care--chip" : ""}`}>
      <Shape level={level} />
      <span>{CARE_WORD[level]}</span>
    </span>
  );
}
