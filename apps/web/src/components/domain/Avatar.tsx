import styles from "./Avatar.module.css";

/** A colored initial for an Instagram account ID: stable per ID so people are recognizable. */
export function Avatar({ id, size = 36 }: { id: string; size?: number }) {
  const label = id.replace(/^demo_/, "");
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) % 360;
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
