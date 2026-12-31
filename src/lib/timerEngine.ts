import { playFocusDoneChime } from "./weather";

export type TimerMode = "timer" | "stopwatch" | "focus";
export type FocusPhase = "focus" | "short-break" | "long-break";

export interface StopwatchLap {
  id: number;
  lapMs: number;
  totalMs: number;
}

export interface TimerSettings {
  soundEnabled: boolean;
  autoStartNextFocus: boolean;
  focusMin: number;
  shortBreakMin: number;
  longBreakMin: number;
  cyclesBeforeLongBreak: number;
}

export interface TimerSnapshot {
  activeMode: TimerMode;

  countdownTotalSec: number;
  countdownRemainingMs: number;
  countdownRunning: boolean;
  countdownEndAtMs: number | null;
  countdownPresetMin: number | null;
  countdownCompleted: boolean;

  stopwatchElapsedMs: number;
  stopwatchRunning: boolean;
  stopwatchStartedAtMs: number | null;
  stopwatchLaps: StopwatchLap[];

  focusPhase: FocusPhase;
  focusTotalSec: number;
  focusRemainingMs: number;
  focusRunning: boolean;
  focusEndAtMs: number | null;
  focusCompletedSessions: number;
  focusCompleted: boolean;

  settings: TimerSettings;
  updatedAt: number;
}

export const TIMER_PRESETS = [5, 10, 25, 45] as const;
export const TIMER_ADJUSTMENTS = [-5, -1, 1, 5] as const;

const TIMER_STORAGE_KEY = "orbit_notch_timer_state_v1";
const TIMER_CHIME_GUARD_KEY = "orbit_notch_timer_last_chime_v1";

export const DEFAULT_TIMER_SETTINGS: TimerSettings = {
  soundEnabled: true,
  autoStartNextFocus: false,
  focusMin: 25,
  shortBreakMin: 5,
  longBreakMin: 15,
  cyclesBeforeLongBreak: 4,
};

export function createDefaultTimerSnapshot(): TimerSnapshot {
  return {
    activeMode: "timer",

    countdownTotalSec: 25 * 60,
    countdownRemainingMs: 25 * 60 * 1000,
    countdownRunning: false,
    countdownEndAtMs: null,
    countdownPresetMin: 25,
    countdownCompleted: false,

    stopwatchElapsedMs: 0,
    stopwatchRunning: false,
    stopwatchStartedAtMs: null,
    stopwatchLaps: [],

    focusPhase: "focus",
    focusTotalSec: DEFAULT_TIMER_SETTINGS.focusMin * 60,
    focusRemainingMs: DEFAULT_TIMER_SETTINGS.focusMin * 60 * 1000,
    focusRunning: false,
    focusEndAtMs: null,
    focusCompletedSessions: 0,
    focusCompleted: false,

    settings: { ...DEFAULT_TIMER_SETTINGS },
    updatedAt: Date.now(),
  };
}

export function loadTimerSnapshot(): TimerSnapshot {
  const fallback = createDefaultTimerSnapshot();
  try {
    const raw = localStorage.getItem(TIMER_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<TimerSnapshot>;
    return {
      ...fallback,
      ...parsed,
      settings: {
        ...DEFAULT_TIMER_SETTINGS,
        ...(parsed.settings ?? {}),
      },
      stopwatchLaps: Array.isArray(parsed.stopwatchLaps) ? parsed.stopwatchLaps : [],
    };
  } catch {
    return fallback;
  }
}

export function persistTimerSnapshot(next: TimerSnapshot): void {
  try {
    localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export function triggerTimerChimeOnce(soundEnabled: boolean): void {
  if (!soundEnabled) return;
  const now = Date.now();
  try {
    const last = Number(localStorage.getItem(TIMER_CHIME_GUARD_KEY) ?? "0");
    if (now - last < 2000) return;
    localStorage.setItem(TIMER_CHIME_GUARD_KEY, String(now));
  } catch {
    // ignore storage access issues
  }
  playFocusDoneChime();
}

export function getCountdownRemainingMs(snap: TimerSnapshot, nowMs: number): number {
  if (snap.countdownRunning && snap.countdownEndAtMs !== null) {
    return Math.max(0, snap.countdownEndAtMs - nowMs);
  }
  return Math.max(0, snap.countdownRemainingMs);
}

export function getStopwatchElapsedMs(snap: TimerSnapshot, nowMs: number): number {
  if (snap.stopwatchRunning && snap.stopwatchStartedAtMs !== null) {
    return Math.max(0, snap.stopwatchElapsedMs + (nowMs - snap.stopwatchStartedAtMs));
  }
  return Math.max(0, snap.stopwatchElapsedMs);
}

export function getFocusRemainingMs(snap: TimerSnapshot, nowMs: number): number {
  if (snap.focusRunning && snap.focusEndAtMs !== null) {
    return Math.max(0, snap.focusEndAtMs - nowMs);
  }
  return Math.max(0, snap.focusRemainingMs);
}

export function getFocusPhaseDurationSec(phase: FocusPhase, settings: TimerSettings): number {
  if (phase === "short-break") return Math.max(1, settings.shortBreakMin) * 60;
  if (phase === "long-break") return Math.max(1, settings.longBreakMin) * 60;
  return Math.max(1, settings.focusMin) * 60;
}

/** Formats countdown milliseconds as MM:SS (zero-padded, e.g. 25:00, 05:00) or H:MM:SS if >= 100 min */
export function formatCountdownMs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  if (totalSec >= 100 * 60) {
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  }
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

/** Formats stopwatch milliseconds into main MM:SS (or H:MM:SS) and .CC centiseconds */
export function formatStopwatchParts(ms: number): { main: string; centis: string } {
  const safe = Math.max(0, Math.floor(ms));
  const centis = Math.floor((safe % 1000) / 10)
    .toString()
    .padStart(2, "0");
  const totalSec = Math.floor(safe / 1000);
  const s = (totalSec % 60).toString().padStart(2, "0");
  if (totalSec >= 3600) {
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60)
      .toString()
      .padStart(2, "0");
    return { main: `${h}:${m}:${s}`, centis };
  }
  const m = Math.floor(totalSec / 60)
    .toString()
    .padStart(2, "0");
  return { main: `${m}:${s}`, centis };
}

export function formatStopwatchCompact(ms: number): string {
  const { main, centis } = formatStopwatchParts(ms);
  return `${main}.${centis}`;
}

// --- Pure state reducers ---

export function selectCountdownPreset(snap: TimerSnapshot, mins: number): TimerSnapshot {
  const totalSec = Math.max(60, Math.min(180 * 60, Math.round(mins) * 60));
  return {
    ...snap,
    countdownTotalSec: totalSec,
    countdownRemainingMs: totalSec * 1000,
    countdownRunning: false,
    countdownEndAtMs: null,
    countdownPresetMin: (TIMER_PRESETS as readonly number[]).includes(mins) ? mins : null,
    countdownCompleted: false,
    updatedAt: Date.now(),
  };
}

export function adjustCountdownMinutes(
  snap: TimerSnapshot,
  deltaMin: number,
  nowMs = Date.now()
): TimerSnapshot {
  const deltaMs = deltaMin * 60 * 1000;
  const maxMs = 180 * 60 * 1000;

  if (snap.countdownRunning && snap.countdownEndAtMs !== null) {
    const curRem = Math.max(0, snap.countdownEndAtMs - nowMs);
    const nextRem = Math.max(10_000, Math.min(maxMs, curRem + deltaMs));
    const nextTotalSec = Math.max(snap.countdownTotalSec, Math.ceil(nextRem / 1000));
    return {
      ...snap,
      countdownTotalSec: nextTotalSec,
      countdownRemainingMs: nextRem,
      countdownEndAtMs: nowMs + nextRem,
      countdownPresetMin: null,
      countdownCompleted: false,
      updatedAt: nowMs,
    };
  }

  const isIdleFull =
    !snap.countdownRunning &&
    !snap.countdownCompleted &&
    Math.abs(snap.countdownRemainingMs - snap.countdownTotalSec * 1000) < 500;

  if (isIdleFull || snap.countdownCompleted) {
    const baseSec = snap.countdownCompleted ? snap.countdownTotalSec : snap.countdownTotalSec;
    const nextTotalSec = Math.max(60, Math.min(180 * 60, baseSec + deltaMin * 60));
    const wholeMin = nextTotalSec / 60;
    const matchedPreset =
      Number.isInteger(wholeMin) && (TIMER_PRESETS as readonly number[]).includes(wholeMin)
        ? wholeMin
        : null;
    return {
      ...snap,
      countdownTotalSec: nextTotalSec,
      countdownRemainingMs: nextTotalSec * 1000,
      countdownEndAtMs: null,
      countdownPresetMin: matchedPreset,
      countdownCompleted: false,
      updatedAt: nowMs,
    };
  }

  // Paused mid-countdown
  const nextRem = Math.max(10_000, Math.min(maxMs, snap.countdownRemainingMs + deltaMs));
  const nextTotalSec = Math.max(snap.countdownTotalSec, Math.ceil(nextRem / 1000));
  return {
    ...snap,
    countdownTotalSec: nextTotalSec,
    countdownRemainingMs: nextRem,
    countdownPresetMin: null,
    countdownCompleted: false,
    updatedAt: nowMs,
  };
}

export function toggleCountdownRunning(snap: TimerSnapshot, nowMs = Date.now()): TimerSnapshot {
  if (snap.countdownRunning) {
    const remaining = getCountdownRemainingMs(snap, nowMs);
    return {
      ...snap,
      countdownRunning: false,
      countdownRemainingMs: remaining,
      countdownEndAtMs: null,
      updatedAt: nowMs,
    };
  }

  const baseMs =
    snap.countdownRemainingMs <= 0 || snap.countdownCompleted
      ? snap.countdownTotalSec * 1000
      : snap.countdownRemainingMs;

  return {
    ...snap,
    countdownRunning: true,
    countdownRemainingMs: baseMs,
    countdownEndAtMs: nowMs + baseMs,
    countdownCompleted: false,
    updatedAt: nowMs,
  };
}

export function resetCountdown(snap: TimerSnapshot, nowMs = Date.now()): TimerSnapshot {
  return {
    ...snap,
    countdownRunning: false,
    countdownEndAtMs: null,
    countdownRemainingMs: snap.countdownTotalSec * 1000,
    countdownCompleted: false,
    updatedAt: nowMs,
  };
}

export function toggleStopwatchRunning(snap: TimerSnapshot, nowMs = Date.now()): TimerSnapshot {
  if (snap.stopwatchRunning) {
    const elapsed = getStopwatchElapsedMs(snap, nowMs);
    return {
      ...snap,
      stopwatchRunning: false,
      stopwatchElapsedMs: elapsed,
      stopwatchStartedAtMs: null,
      updatedAt: nowMs,
    };
  }

  return {
    ...snap,
    stopwatchRunning: true,
    stopwatchStartedAtMs: nowMs,
    updatedAt: nowMs,
  };
}

export function recordStopwatchLap(snap: TimerSnapshot, nowMs = Date.now()): TimerSnapshot {
  if (!snap.stopwatchRunning) return snap;
  const totalMs = getStopwatchElapsedMs(snap, nowMs);
  const prevTotal = snap.stopwatchLaps.length > 0 ? snap.stopwatchLaps[0].totalMs : 0;
  const lap: StopwatchLap = {
    id: snap.stopwatchLaps.length + 1,
    lapMs: Math.max(0, totalMs - prevTotal),
    totalMs,
  };
  return {
    ...snap,
    stopwatchLaps: [lap, ...snap.stopwatchLaps].slice(0, 30),
    updatedAt: nowMs,
  };
}

export function resetStopwatch(snap: TimerSnapshot, nowMs = Date.now()): TimerSnapshot {
  return {
    ...snap,
    stopwatchRunning: false,
    stopwatchElapsedMs: 0,
    stopwatchStartedAtMs: null,
    stopwatchLaps: [],
    updatedAt: nowMs,
  };
}

export function selectFocusPhase(
  snap: TimerSnapshot,
  phase: FocusPhase,
  nowMs = Date.now()
): TimerSnapshot {
  const totalSec = getFocusPhaseDurationSec(phase, snap.settings);
  return {
    ...snap,
    focusPhase: phase,
    focusTotalSec: totalSec,
    focusRemainingMs: totalSec * 1000,
    focusRunning: false,
    focusEndAtMs: null,
    focusCompleted: false,
    updatedAt: nowMs,
  };
}

export function toggleFocusRunning(snap: TimerSnapshot, nowMs = Date.now()): TimerSnapshot {
  if (snap.focusRunning) {
    const remaining = getFocusRemainingMs(snap, nowMs);
    return {
      ...snap,
      focusRunning: false,
      focusRemainingMs: remaining,
      focusEndAtMs: null,
      updatedAt: nowMs,
    };
  }

  const baseMs =
    snap.focusRemainingMs <= 0 || snap.focusCompleted
      ? snap.focusTotalSec * 1000
      : snap.focusRemainingMs;

  return {
    ...snap,
    focusRunning: true,
    focusRemainingMs: baseMs,
    focusEndAtMs: nowMs + baseMs,
    focusCompleted: false,
    updatedAt: nowMs,
  };
}

export function resetFocusPhase(snap: TimerSnapshot, nowMs = Date.now()): TimerSnapshot {
  const totalSec = getFocusPhaseDurationSec(snap.focusPhase, snap.settings);
  return {
    ...snap,
    focusTotalSec: totalSec,
    focusRemainingMs: totalSec * 1000,
    focusRunning: false,
    focusEndAtMs: null,
    focusCompleted: false,
    updatedAt: nowMs,
  };
}

export function advanceFocusPhase(
  snap: TimerSnapshot,
  autoStart: boolean,
  completedNaturally: boolean,
  nowMs = Date.now()
): TimerSnapshot {
  let nextCompleted = snap.focusCompletedSessions;
  let nextPhase: FocusPhase;

  if (snap.focusPhase === "focus") {
    if (completedNaturally) {
      nextCompleted += 1;
    }
    const cycleLen = Math.max(2, snap.settings.cyclesBeforeLongBreak);
    nextPhase =
      completedNaturally && nextCompleted > 0 && nextCompleted % cycleLen === 0
        ? "long-break"
        : "short-break";
  } else {
    nextPhase = "focus";
  }

  const nextTotalSec = getFocusPhaseDurationSec(nextPhase, snap.settings);
  const nextRemMs = nextTotalSec * 1000;

  return {
    ...snap,
    focusPhase: nextPhase,
    focusTotalSec: nextTotalSec,
    focusRemainingMs: nextRemMs,
    focusRunning: autoStart,
    focusEndAtMs: autoStart ? nowMs + nextRemMs : null,
    focusCompletedSessions: nextCompleted,
    focusCompleted: completedNaturally && !autoStart,
    updatedAt: nowMs,
  };
}

export function updateTimerSettings(
  snap: TimerSnapshot,
  patch: Partial<TimerSettings>,
  nowMs = Date.now()
): TimerSnapshot {
  const nextSettings: TimerSettings = {
    ...snap.settings,
    ...patch,
    focusMin: Math.max(1, Math.min(120, Math.round(patch.focusMin ?? snap.settings.focusMin))),
    shortBreakMin: Math.max(
      1,
      Math.min(60, Math.round(patch.shortBreakMin ?? snap.settings.shortBreakMin))
    ),
    longBreakMin: Math.max(
      1,
      Math.min(90, Math.round(patch.longBreakMin ?? snap.settings.longBreakMin))
    ),
  };

  let next = {
    ...snap,
    settings: nextSettings,
    updatedAt: nowMs,
  };

  // If Focus timer is currently idle at full duration, immediately reflect updated phase length
  const focusIdle =
    !snap.focusRunning && Math.abs(snap.focusRemainingMs - snap.focusTotalSec * 1000) < 500;
  if (focusIdle) {
    const freshSec = getFocusPhaseDurationSec(snap.focusPhase, nextSettings);
    next = {
      ...next,
      focusTotalSec: freshSec,
      focusRemainingMs: freshSec * 1000,
    };
  }

  return next;
}
