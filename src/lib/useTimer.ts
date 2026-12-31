import { useCallback, useEffect, useRef, useState } from "react";
import {
  adjustCountdownMinutes,
  advanceFocusPhase,
  getCountdownRemainingMs,
  getFocusRemainingMs,
  getStopwatchElapsedMs,
  loadTimerSnapshot,
  persistTimerSnapshot,
  recordStopwatchLap,
  resetCountdown,
  resetFocusPhase,
  resetStopwatch,
  selectCountdownPreset,
  selectFocusPhase,
  toggleCountdownRunning,
  toggleFocusRunning,
  toggleStopwatchRunning,
  triggerTimerChimeOnce,
  updateTimerSettings,
  type FocusPhase,
  type TimerMode,
  type TimerSettings,
  type TimerSnapshot,
} from "./timerEngine";

export interface UseTimerOptions {
  onNotify?: (message: string) => void;
}

export function useTimerEngine(options: UseTimerOptions = {}) {
  const [snapshot, setSnapshot] = useState<TimerSnapshot>(() => loadTimerSnapshot());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const onNotifyRef = useRef(options.onNotify);
  onNotifyRef.current = options.onNotify;

  const commit = useCallback((updater: (prev: TimerSnapshot) => TimerSnapshot) => {
    setSnapshot((prev) => {
      const next = updater(prev);
      if (next === prev) return prev;
      persistTimerSnapshot(next);
      return next;
    });
  }, []);

  const anyRunning =
    snapshot.countdownRunning || snapshot.stopwatchRunning || snapshot.focusRunning;

  // High-precision ticker ONLY when running (0% CPU when idle)
  useEffect(() => {
    if (!anyRunning) return;
    setNowMs(Date.now());
    const intervalMs = snapshot.stopwatchRunning ? 45 : 120;
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [anyRunning, snapshot.stopwatchRunning]);

  // Detect countdown / focus completion accurately
  useEffect(() => {
    if (snapshot.countdownRunning && snapshot.countdownEndAtMs !== null) {
      if (nowMs >= snapshot.countdownEndAtMs) {
        triggerTimerChimeOnce(snapshot.settings.soundEnabled);
        onNotifyRef.current?.("Timer selesai!");
        commit((prev) => {
          if (!prev.countdownRunning) return prev;
          return {
            ...prev,
            countdownRunning: false,
            countdownRemainingMs: 0,
            countdownEndAtMs: null,
            countdownCompleted: true,
            updatedAt: Date.now(),
          };
        });
      }
    }

    if (snapshot.focusRunning && snapshot.focusEndAtMs !== null) {
      if (nowMs >= snapshot.focusEndAtMs) {
        const finishedPhase = snapshot.focusPhase;
        triggerTimerChimeOnce(snapshot.settings.soundEnabled);
        onNotifyRef.current?.(
          finishedPhase === "focus" ? "Sesi Fokus selesai!" : "Istirahat selesai!"
        );
        commit((prev) => {
          if (!prev.focusRunning) return prev;
          return advanceFocusPhase(prev, prev.settings.autoStartNextFocus, true, Date.now());
        });
      }
    }
  }, [
    nowMs,
    snapshot.countdownRunning,
    snapshot.countdownEndAtMs,
    snapshot.focusRunning,
    snapshot.focusEndAtMs,
    snapshot.focusPhase,
    snapshot.settings.soundEnabled,
    commit,
  ]);

  const setActiveMode = useCallback(
    (mode: TimerMode) => {
      commit((prev) =>
        prev.activeMode === mode ? prev : { ...prev, activeMode: mode, updatedAt: Date.now() }
      );
    },
    [commit]
  );

  const onSelectPreset = useCallback(
    (mins: number) => commit((prev) => selectCountdownPreset(prev, mins)),
    [commit]
  );

  const onAdjustMinutes = useCallback(
    (deltaMin: number) => commit((prev) => adjustCountdownMinutes(prev, deltaMin)),
    [commit]
  );

  const onToggleCountdown = useCallback(
    () => commit((prev) => toggleCountdownRunning(prev)),
    [commit]
  );

  const onResetCountdown = useCallback(
    () => commit((prev) => resetCountdown(prev)),
    [commit]
  );

  const onToggleStopwatch = useCallback(
    () => commit((prev) => toggleStopwatchRunning(prev)),
    [commit]
  );

  const onLapStopwatch = useCallback(
    () => commit((prev) => recordStopwatchLap(prev)),
    [commit]
  );

  const onResetStopwatch = useCallback(
    () => commit((prev) => resetStopwatch(prev)),
    [commit]
  );

  const onSelectFocusPhase = useCallback(
    (phase: FocusPhase) => commit((prev) => selectFocusPhase(prev, phase)),
    [commit]
  );

  const onToggleFocus = useCallback(
    () => commit((prev) => toggleFocusRunning(prev)),
    [commit]
  );

  const onResetFocus = useCallback(
    () => commit((prev) => resetFocusPhase(prev)),
    [commit]
  );

  const onSkipFocus = useCallback(
    () => commit((prev) => advanceFocusPhase(prev, false, false)),
    [commit]
  );

  const onUpdateSettings = useCallback(
    (patch: Partial<TimerSettings>) => commit((prev) => updateTimerSettings(prev, patch)),
    [commit]
  );

  const countdownRemainingMs = getCountdownRemainingMs(snapshot, nowMs);
  const stopwatchElapsedMs = getStopwatchElapsedMs(snapshot, nowMs);
  const focusRemainingMs = getFocusRemainingMs(snapshot, nowMs);

  return {
    snapshot,
    nowMs,
    anyRunning,
    countdownRemainingMs,
    stopwatchElapsedMs,
    focusRemainingMs,
    setActiveMode,
    onSelectPreset,
    onAdjustMinutes,
    onToggleCountdown,
    onResetCountdown,
    onToggleStopwatch,
    onLapStopwatch,
    onResetStopwatch,
    onSelectFocusPhase,
    onToggleFocus,
    onResetFocus,
    onSkipFocus,
    onUpdateSettings,
  };
}

export type TimerEngineHandle = ReturnType<typeof useTimerEngine>;
