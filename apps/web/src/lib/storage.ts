/** localStorage that never throws (private mode, blocked storage): a missing value is null. */
export const storage = {
  get(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Unavailable: the preference just lasts for this visit.
    }
  }
};

export const STORAGE_KEYS = {
  setupDismissed: "instareply.setup.dismissed",
  policiesReviewed: "instareply.setup.policiesReviewed"
} as const;
