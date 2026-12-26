/**
 * What Claude Code says about skills, read while the page is open: the ones
 * that arrive by themselves, what is off, how much each one is used.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { skillsHubApi } from "./api";
import type { ClaudeSkills, ClaudeSwitch } from "./types";

export interface ClaudeSkillsStore {
  /** null until the first answer, or when it could not be read. */
  data: ClaudeSkills | null;
  /** The first answer came, good or bad. */
  settled: boolean;
  error: string | null;
  /** A switch is being written. */
  saving: boolean;
  refresh: () => Promise<void>;
  /** Throws when nothing was changed. */
  set: (change: ClaudeSwitch) => Promise<void>;
}

export function useClaudeSkills(): ClaudeSkillsStore {
  const [data, setData] = useState<ClaudeSkills | null>(null);
  const [settled, setSettled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Only the last read counts, and none after the page is gone.
  const latest = useRef(0);
  useEffect(() => () => { latest.current = -1; }, []);

  const refresh = useCallback(async () => {
    if (latest.current < 0) return;
    const mine = ++latest.current;
    try {
      const next = await skillsHubApi.arriving();
      if (latest.current !== mine) return;
      setData(next);
      setError(null);
    } catch (failure) {
      if (latest.current !== mine) return;
      setError(failure instanceof Error ? failure.message : String(failure));
    }
    setSettled(true);
  }, []);

  useEffect(() => {
    latest.current = Math.max(latest.current, 0);
    void refresh();
  }, [refresh]);

  const set = useCallback(async (change: ClaudeSwitch) => {
    setSaving(true);
    try {
      await skillsHubApi.setClaude(change);
    } finally {
      // Also after a refusal: the file may say something else by now.
      await refresh();
      if (latest.current >= 0) setSaving(false);
    }
  }, [refresh]);

  return { data, settled, error, saving, refresh, set };
}
