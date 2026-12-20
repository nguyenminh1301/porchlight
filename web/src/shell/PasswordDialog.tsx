import { useEffect, useRef, useState } from "react";
import { checkPassword, setPasswordAsker } from "../api";
import { Icon } from "../ui/Icon";

/** Asks for the coordinator password the first time a change needs it. Looking around never does. */
export function PasswordDialog() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const resolver = useRef<((value: string | null) => void) | null>(null);

  useEffect(() => {
    setPasswordAsker(
      () =>
        new Promise<string | null>((resolve) => {
          resolver.current = resolve;
          setPassword("");
          setError(null);
          setOpen(true);
        }),
    );
    return () => setPasswordAsker(null);
  }, []);

  const finish = (value: string | null) => {
    resolver.current?.(value);
    resolver.current = null;
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  const submit = async () => {
    setChecking(true);
    setError(null);
    try {
      if (await checkPassword(password)) finish(password);
      else setError("That password didn’t work. Check it and try again.");
    } catch {
      setError("The server didn’t answer. Try again in a moment.");
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="pw-backdrop" onClick={(event) => event.target === event.currentTarget && finish(null)}>
      <form
        className="card pw-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pw-title"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <span className="pw-ic">
          <Icon name="lock" size={20} />
        </span>
        <h3 id="pw-title">Coordinator password</h3>
        <p className="pw-text">Anyone can look around this demo. Saving a change needs the coordinator password.</p>
        <input
          className="field pw-input"
          type="password"
          autoComplete="current-password"
          autoFocus
          aria-label="Coordinator password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {error && <p className="form-error">{error}</p>}
        <div className="pw-actions">
          <button type="button" className="btn btn--ghost" onClick={() => finish(null)}>
            Cancel
          </button>
          <button type="submit" className="btn btn--pine" disabled={!password || checking}>
            {checking ? "Checking" : "Unlock"}
          </button>
        </div>
      </form>
    </div>
  );
}
