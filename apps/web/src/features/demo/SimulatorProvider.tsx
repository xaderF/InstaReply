import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { useConsoleState } from "../../api/console";
import { SimulateDialog } from "./SimulateDialog";

type Simulator = { available: boolean; open: () => void };

const SimulatorContext = createContext<Simulator>({ available: false, open: () => {} });

/** Lets any page offer "Simulate a DM" (where the server allows it) and owns the dialog. */
export function SimulatorProvider({ children }: { children: ReactNode }) {
  const state = useConsoleState();
  const [isOpen, setOpen] = useState(false);
  const available = Boolean(state.data?.demo.simulator);
  const value = useMemo(() => ({ available, open: () => setOpen(true) }), [available]);

  return (
    <SimulatorContext.Provider value={value}>
      {children}
      {isOpen && available && <SimulateDialog onClose={() => setOpen(false)} />}
    </SimulatorContext.Provider>
  );
}

export function useSimulator(): Simulator {
  return useContext(SimulatorContext);
}
