import { useConsoleState } from "../../api/console";
import { Button } from "../../components/ui";
import { useSimulator } from "./SimulatorProvider";
import styles from "./DemoBanner.module.css";

/** Tells demo visitors what they're looking at, and how to try it. */
export function DemoBanner() {
  const state = useConsoleState();
  const simulator = useSimulator();
  const demo = state.data?.demo;
  if (!demo?.enabled) return null;

  return (
    <aside className={styles.banner} aria-label="Demo">
      <p className={styles.text}>
        <strong>Public demo.</strong> Customers and messages are made up, and nothing is sent to
        Instagram.
        {demo.resetHours > 0 && ` The data resets every ${demo.resetHours} hours.`}
      </p>
      <Button size="sm" variant="primary" onClick={simulator.open}>
        Simulate a DM
      </Button>
    </aside>
  );
}
