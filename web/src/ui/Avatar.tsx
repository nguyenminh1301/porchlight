const PHOTOS = new Set(["maggie", "walt", "lan", "raj", "asha", "wren", "theo", "ama", "jordan"]);

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

/** A photo for the people who have one in the design, initials for everyone else. */
export function Avatar({
  photoKey,
  name,
  size = 36,
  tone = "a",
  className = "",
}: {
  photoKey?: string | null;
  name: string;
  size?: number;
  tone?: "a" | "b" | "c";
  className?: string;
}) {
  if (photoKey && PHOTOS.has(photoKey)) {
    return <img className={`av ${className}`} src={`/img/${photoKey}.jpg`} width={size} height={size} alt="" />;
  }
  const fontSize = size >= 34 ? Math.round(size * 0.36) : Math.max(8, Math.round(size * 0.4));
  return (
    <span className={`av av-i av-i--${tone} ${className}`} style={{ width: size, height: size, fontSize }} aria-hidden="true">
      {initials(name)}
    </span>
  );
}
