import { useState } from "react";
import { Link } from "react-router";
import { useConsoleState } from "../../api/console";
import { Button } from "../../components/ui";
import { STORAGE_KEYS, storage } from "../../lib/storage";
import styles from "./SetupChecklist.module.css";

type Step = { id: string; title: string; hint: string; to: string; done: boolean };

/**
 * First-run steps, shown at the top of the inbox until they're all done or dismissed. Each one
 * is detected from real data, except "review policies", which counts as done once you've
 * opened that page.
 */
export function SetupChecklist() {
  const state = useConsoleState();
  const [dismissed, setDismissed] = useState(() => storage.get(STORAGE_KEYS.setupDismissed));

  // Demo visitors get the demo banner instead.
  if (!state.data || dismissed || state.data.demo.enabled) return null;
  const { connection, stats } = state.data;

  const steps: Step[] = [
    {
      id: "connect",
      title: "Connect Instagram",
      hint: "So InstaReply can read and answer your DMs.",
      to: "/connection",
      done: connection.status === "CONNECTED"
    },
    {
      id: "facts",
      title: "Add business facts",
      hint: "Prices, shipping, hours: the AI answers only from these.",
      to: "/knowledge",
      done: stats.knowledgeEntries > 0
    },
    {
      id: "policies",
      title: "Review reply policies",
      hint: "Choose who gets automatic replies and who waits for you.",
      to: "/policies",
      done: storage.get(STORAGE_KEYS.policiesReviewed) !== null
    },
    {
      id: "message",
      title: "Get your first message",
      hint: state.data.demo.simulator
        ? "DM your account from another profile, or use “Simulate a DM”."
        : "DM your account from another profile, then watch it appear here.",
      to: "/conversations",
      done: stats.messages > 0
    }
  ];
  const remaining = steps.filter((step) => !step.done).length;
  if (remaining === 0) return null;

  const dismiss = () => {
    storage.set(STORAGE_KEYS.setupDismissed, new Date().toISOString());
    setDismissed("yes");
  };

  return (
    <section className={styles.card} aria-label="Get set up">
      <header className={styles.header}>
        <div>
          <h2 className={styles.title}>Get set up</h2>
          <p className="muted">
            {steps.length - remaining} of {steps.length} done
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={dismiss}>
          Dismiss
        </Button>
      </header>
      <ol className={styles.steps}>
        {steps.map((step) => (
          <li key={step.id} className={styles.step} data-done={step.done || undefined}>
            <span className={styles.check} aria-hidden>
              {step.done ? "✓" : ""}
            </span>
            <span className={styles.text}>
              {step.done ? (
                <span className={styles.stepTitle}>
                  {step.title}
                  <span className="sr-only"> (done)</span>
                </span>
              ) : (
                <Link to={step.to} className={styles.stepTitle}>
                  {step.title}
                </Link>
              )}
              <span className="muted">{step.hint}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
