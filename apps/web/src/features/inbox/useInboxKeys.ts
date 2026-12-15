import { type RefObject, useEffect, useState } from "react";

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/**
 * Inbox keyboard shortcuts: J / K select the next / previous draft, E edits the selected
 * draft's reply. (In the reply box, ⌘/Ctrl+Enter sends and Escape comes back here.)
 * Returns the selected index. Cards are found by `[data-draft-id]` inside `container`.
 */
export function useInboxKeys(container: RefObject<HTMLElement | null>, count: number): number {
  const [active, setActive] = useState(0);
  const clamped = Math.min(active, Math.max(0, count - 1));

  useEffect(() => {
    const cards = () =>
      Array.from(container.current?.querySelectorAll<HTMLElement>("[data-draft-id]") ?? []);

    const select = (index: number) => {
      const card = cards()[index];
      if (!card) return;
      setActive(index);
      card.focus({ preventScroll: true });
      card.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === "j") {
        event.preventDefault();
        select(Math.min(clamped + 1, count - 1));
      } else if (key === "k") {
        event.preventDefault();
        select(Math.max(clamped - 1, 0));
      } else if (key === "e") {
        const textarea = cards()[clamped]?.querySelector("textarea");
        if (textarea && !textarea.disabled) {
          event.preventDefault();
          textarea.focus();
        }
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [container, count, clamped]);

  return clamped;
}
