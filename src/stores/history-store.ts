import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { HistoryEntry } from "@/types";
import { useSettingsStore } from "@/stores/settings-store";

interface HistoryState {
  entries: HistoryEntry[];
  addEntry: (entry: HistoryEntry) => void;
  setEntries: (entries: HistoryEntry[]) => void;
  deleteEntry: (id: string) => void;
  clearHistory: () => void;
}

export const useHistoryStore = create<HistoryState>()(
  persist(
    (set) => ({
      entries: [],
      addEntry: (entry) => {
        const { historyLimit } = useSettingsStore.getState();
        if (historyLimit === 0) return;
        set((s) => {
          const newEntries = [entry, ...s.entries];
          if (historyLimit > 0) {
            return { entries: newEntries.slice(0, historyLimit) };
          }
          return { entries: newEntries };
        });
      },
      setEntries: (entries) => set({ entries }),
      deleteEntry: (id) =>
        set((s) => ({
          entries: s.entries.filter((e) => e.id !== id),
        })),
      clearHistory: () => set({ entries: [] }),
    }),
    {
      name: "voiceforge-history",
    }
  )
);
