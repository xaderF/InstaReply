import { type KeyboardEvent, useId, useState } from "react";
import styles from "./ChipInput.module.css";

/** A list of short values (keywords) typed one at a time: Enter or comma adds, × removes. */
export function ChipInput({
  values,
  onChange,
  label,
  placeholder = "Type and press Enter",
  disabled
}: {
  values: string[];
  onChange: (values: string[]) => void;
  label: string;
  placeholder?: string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const inputId = useId();

  const commit = () => {
    const additions = draft
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter((value) => value && !values.includes(value));
    if (additions.length) onChange([...values, ...new Set(additions)]);
    setDraft("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && !draft && values.length) {
      onChange(values.slice(0, -1));
    }
  };

  return (
    <div className={styles.box} data-disabled={disabled || undefined}>
      <ul className={styles.chips} aria-label={`${label}: ${values.length}`}>
        {values.map((value) => (
          <li key={value} className={styles.chip}>
            {value}
            <button
              type="button"
              className={styles.remove}
              aria-label={`Remove ${value}`}
              disabled={disabled}
              onClick={() => onChange(values.filter((v) => v !== value))}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <label htmlFor={inputId} className="sr-only">
        {label}
      </label>
      <input
        id={inputId}
        className={styles.input}
        value={draft}
        placeholder={values.length ? "" : placeholder}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={commit}
      />
    </div>
  );
}
