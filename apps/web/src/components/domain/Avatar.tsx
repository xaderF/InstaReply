import { useState } from "react";
import styles from "./Avatar.module.css";

/**
 * The customer's Instagram profile picture, or a colored initial when there is none (or it
 * fails to load: Meta's picture URLs expire). The color is stable per account ID.
 */
export function Avatar({
  id,
  src,
  name,
  size = 36
}: {
  id: string;
  src?: string | null;
  /** Used for the initial; defaults to the ID. */
  name?: string | null;
  size?: number;
}) {
  const [broken, setBroken] = useState(false);
  const label = (name ?? id).replace(/^demo_/, "").replace(/^@/, "");
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) % 360;

  if (src && !broken) {
    return (
      <img
        className={styles.avatar}
        src={src}
        alt=""
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
      />
    );
  }
  return (
    <span
      className={styles.avatar}
      style={{ width: size, height: size, background: `hsl(${hash} 55% 52%)` }}
      aria-hidden
    >
      {label.charAt(0).toUpperCase() || "?"}
    </span>
  );
}
