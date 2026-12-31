import { useEffect, useState } from "react";
import {
  Flag,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  formatCountdownMs,
  formatStopwatchCompact,
  formatStopwatchParts,
  TIMER_ADJUSTMENTS,
  TIMER_PRESETS,
  type FocusPhase,
  type TimerMode,
} from "../lib/timerEngine";
import type { TimerEngineHandle } from "../lib/useTimer";

interface TimerWidgetProps {
  engine: TimerEngineHandle;
  showSettings: boolean;
  onToggleSettings: () => void;
}

const MODE_TABS: { id: TimerMode; label: string }[] = [
  { id: "timer", label: "Timer" },
  { id: "stopwatch", label: "Stopwatch" },
  { id: "focus", label: "Fokus" },
];

export function TimerWidget({
  engine,
  showSettings,
  onToggleSettings,
}: TimerWidgetProps) {
  const [editingMinutes, setEditingMinutes] = useState(false);
  const [minuteDraft, setMinuteDraft] = useState("");

  const {
    snapshot,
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
  } = engine;

  // Helpful keyboard shortcuts (Space = Start/Pause, R = Reset, L = Lap) when not typing
  useEffect(() => {
    if (showSettings || editingMinutes) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      if (e.code === "Space") {
        e.preventDefault();
        if (snapshot.activeMode === "timer") onToggleCountdown();
        else if (snapshot.activeMode === "stopwatch") onToggleStopwatch();
        else onToggleFocus();
      } else if (e.key === "r" || e.key === "R") {
        if (snapshot.activeMode === "timer") onResetCountdown();
        else if (snapshot.activeMode === "stopwatch") onResetStopwatch();
        else onResetFocus();
      } else if ((e.key === "l" || e.key === "L") && snapshot.activeMode === "stopwatch") {
        if (snapshot.stopwatchRunning) onLapStopwatch();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    showSettings,
    editingMinutes,
    snapshot.activeMode,
    snapshot.stopwatchRunning,
    onToggleCountdown,
    onResetCountdown,
    onToggleStopwatch,
    onResetStopwatch,
    onLapStopwatch,
    onToggleFocus,
    onResetFocus,
  ]);

  const activePresetStyle = {
    backgroundColor: "var(--t-accent-bg)",
    borderColor: "var(--t-accent-ring)",
    color: "var(--t-accent-text)",
  };

  const primaryStartStyle = {
    background: "linear-gradient(135deg, var(--t-accent) 0%, var(--t-accent-deep) 100%)",
    color: "#ffffff",
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.22), 0 6px 16px -4px var(--t-glow)",
  };

  const primaryPauseStyle = {
    backgroundColor: "var(--t-accent-bg)",
    color: "var(--t-accent-text)",
    boxShadow: "inset 0 0 0 1px var(--t-accent-ring)",
  };

  const progressFillGradient =
    "linear-gradient(to right, var(--t-accent-deep), var(--t-accent), var(--t-accent-soft))";

  const countdownTotalMs = Math.max(1, snapshot.countdownTotalSec * 1000);
  const countdownElapsedPct = Math.min(
    100,
    Math.max(0, ((countdownTotalMs - countdownRemainingMs) / countdownTotalMs) * 100)
  );
  const countdownIsPausedMidway =
    !snapshot.countdownRunning &&
    !snapshot.countdownCompleted &&
    countdownRemainingMs > 0 &&
    countdownRemainingMs < countdownTotalMs - 400;

  const countdownStatusLabel = snapshot.countdownCompleted
    ? "WAKTU HABIS"
    : countdownIsPausedMidway
    ? "JEDA"
    : "HITUNG MUNDUR";

  const countdownPrimaryLabel = snapshot.countdownRunning
    ? "Jeda"
    : snapshot.countdownCompleted
    ? "Ulangi"
    : countdownIsPausedMidway
    ? "Lanjut"
    : "Mulai";

  const focusTotalMs = Math.max(1, snapshot.focusTotalSec * 1000);
  const focusElapsedPct = Math.min(
    100,
    Math.max(0, ((focusTotalMs - focusRemainingMs) / focusTotalMs) * 100)
  );
  const focusIsBreak = snapshot.focusPhase !== "focus";
  const focusStatusLabel =
    snapshot.focusPhase === "focus"
      ? "SESI FOKUS"
      : snapshot.focusPhase === "short-break"
      ? "ISTIRAHAT PENDEK"
      : "ISTIRAHAT PANJANG";
  const focusIsPausedMidway =
    !snapshot.focusRunning &&
    !snapshot.focusCompleted &&
    focusRemainingMs > 0 &&
    focusRemainingMs < focusTotalMs - 400;
  const focusPrimaryLabel = snapshot.focusRunning
    ? "Jeda"
    : focusIsPausedMidway
    ? "Lanjut"
    : focusIsBreak
    ? "Mulai Istirahat"
    : "Mulai Fokus";

  const swParts = formatStopwatchParts(stopwatchElapsedMs);
  const swPrimaryLabel = snapshot.stopwatchRunning
    ? "Jeda"
    : stopwatchElapsedMs > 0
    ? "Lanjut"
    : "Mulai";

  const cycleLen = Math.max(2, snapshot.settings.cyclesBeforeLongBreak);
  const currentCycleIndex = snapshot.focusCompletedSessions % cycleLen;

  const focusPhases: { id: FocusPhase; label: string }[] = [
    { id: "focus", label: `Fokus ${snapshot.settings.focusMin}m` },
    { id: "short-break", label: `Istirahat ${snapshot.settings.shortBreakMin}m` },
    { id: "long-break", label: `Panjang ${snapshot.settings.longBreakMin}m` },
  ];

  const beginEditMinutes = () => {
    if (snapshot.countdownRunning) return;
    setMinuteDraft(String(Math.max(1, Math.round(snapshot.countdownTotalSec / 60))));
    setEditingMinutes(true);
  };

  const commitEditMinutes = () => {
    const parsed = Number(minuteDraft);
    if (Number.isFinite(parsed) && parsed >= 1) {
      onSelectPreset(Math.min(180, Math.round(parsed)));
    }
    setEditingMinutes(false);
  };

  return (
    <div className="flex h-[252px] w-full flex-col rounded-[16px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3.5 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
      {showSettings ? (
        <div className="timer-settings-enter flex flex-1 flex-col justify-between pt-1">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.045] px-3 py-2">
              <div className="flex items-center gap-2 text-[11.5px] font-medium text-white/90">
                {snapshot.settings.soundEnabled ? (
                  <Volume2 className="h-3.5 w-3.5 text-[var(--t-accent-soft)]" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5 text-white/45" />
                )}
                <span>Suara notifikasi selesai</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={snapshot.settings.soundEnabled}
                onClick={() => onUpdateSettings({ soundEnabled: !snapshot.settings.soundEnabled })}
                style={
                  snapshot.settings.soundEnabled
                    ? { backgroundColor: "var(--t-accent)" }
                    : undefined
                }
                className={`relative h-[18px] w-[34px] rounded-full transition-colors ${
                  snapshot.settings.soundEnabled ? "" : "bg-white/15"
                }`}
              >
                <span
                  className={`absolute top-[2px] left-[2px] h-[14px] w-[14px] rounded-full bg-white transition-transform duration-200 ${
                    snapshot.settings.soundEnabled ? "translate-x-[16px]" : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.045] px-3 py-2">
              <span className="text-[11.5px] font-medium text-white/90">
                Lanjut fase Fokus otomatis
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={snapshot.settings.autoStartNextFocus}
                onClick={() =>
                  onUpdateSettings({ autoStartNextFocus: !snapshot.settings.autoStartNextFocus })
                }
                style={
                  snapshot.settings.autoStartNextFocus
                    ? { backgroundColor: "var(--t-accent)" }
                    : undefined
                }
                className={`relative h-[18px] w-[34px] rounded-full transition-colors ${
                  snapshot.settings.autoStartNextFocus ? "" : "bg-white/15"
                }`}
              >
                <span
                  className={`absolute top-[2px] left-[2px] h-[14px] w-[14px] rounded-full bg-white transition-transform duration-200 ${
                    snapshot.settings.autoStartNextFocus ? "translate-x-[16px]" : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { key: "focusMin", label: "Fokus", value: snapshot.settings.focusMin, step: 5 },
                  {
                    key: "shortBreakMin",
                    label: "Pendek",
                    value: snapshot.settings.shortBreakMin,
                    step: 1,
                  },
                  {
                    key: "longBreakMin",
                    label: "Panjang",
                    value: snapshot.settings.longBreakMin,
                    step: 5,
                  },
                ] as const
              ).map((item) => (
                <div
                  key={item.key}
                  className="flex flex-col items-center rounded-xl border border-white/[0.08] bg-white/[0.045] px-2 py-1.5"
                >
                  <span className="text-[9.5px] font-semibold tracking-[0.06em] text-white/50 uppercase">
                    {item.label}
                  </span>
                  <div className="mt-1 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ [item.key]: item.value - item.step })}
                      aria-label={`Kurangi ${item.label}`}
                      className="grid h-5 w-5 place-items-center rounded-full bg-white/10 text-white/80 transition-colors hover:bg-white/18 hover:text-white active:scale-90"
                    >
                      <Minus className="h-2.5 w-2.5" />
                    </button>
                    <span className="w-7 text-center text-[11.5px] font-semibold text-white tabular-nums">
                      {item.value}m
                    </span>
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ [item.key]: item.value + item.step })}
                      aria-label={`Tambah ${item.label}`}
                      className="grid h-5 w-5 place-items-center rounded-full bg-white/10 text-white/80 transition-colors hover:bg-white/18 hover:text-white active:scale-90"
                    >
                      <Plus className="h-2.5 w-2.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-[10px] text-white/45">
              Pintasan: Spasi (Mulai/Jeda) · R (Reset)
            </span>
            <button
              type="button"
              onClick={onToggleSettings}
              style={primaryStartStyle}
              className="rounded-full px-4 py-1.5 text-[11.5px] font-semibold transition-all hover:brightness-110 active:scale-95"
            >
              Selesai
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* 3-mode Segmented Pill Bar: Timer | Stopwatch | Fokus */}
          <div
            role="tablist"
            aria-label="Mode timer"
            className="grid h-[29px] w-full grid-cols-3 rounded-full border border-white/[0.09] bg-black/25 p-[3px]"
          >
            {MODE_TABS.map((tab) => {
              const active = snapshot.activeMode === tab.id;
              const isTabRunning =
                (tab.id === "timer" && snapshot.countdownRunning) ||
                (tab.id === "stopwatch" && snapshot.stopwatchRunning) ||
                (tab.id === "focus" && snapshot.focusRunning);

              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveMode(tab.id)}
                  className={`relative flex items-center justify-center gap-1.5 rounded-full text-[11.5px] transition-all duration-150 ${
                    active
                      ? "bg-white/[0.14] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
                      : "font-medium text-white/55 hover:text-white/85"
                  }`}
                >
                  <span>{tab.label}</span>
                  {isTabRunning && !active && (
                    <span
                      style={{ backgroundColor: "var(--t-accent-soft)" }}
                      className="h-1.5 w-1.5 animate-pulse rounded-full"
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Mode 1: TIMER (Countdown) */}
          {snapshot.activeMode === "timer" && (
            <div className="flex flex-1 flex-col items-center justify-between pt-2">
              <div className="flex flex-col items-center">
                <span
                  style={
                    snapshot.countdownCompleted ? { color: "var(--t-accent-soft)" } : undefined
                  }
                  className={`text-[9.5px] font-semibold tracking-[0.13em] uppercase ${
                    snapshot.countdownCompleted ? "" : "text-white/50"
                  }`}
                >
                  {countdownStatusLabel}
                </span>

                {editingMinutes ? (
                  <div className="mt-1 flex items-center gap-1.5">
                    <input
                      type="text"
                      inputMode="numeric"
                      autoFocus
                      value={minuteDraft}
                      onChange={(e) => setMinuteDraft(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))}
                      onBlur={commitEditMinutes}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitEditMinutes();
                        if (e.key === "Escape") setEditingMinutes(false);
                      }}
                      className="timer-digits h-[42px] w-[88px] rounded-xl border border-[var(--t-accent-ring)] bg-black/35 text-center text-[32px] font-bold text-white focus:outline-none"
                    />
                    <span className="text-[12px] font-medium text-white/60">menit</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={beginEditMinutes}
                    onWheel={(e) => {
                      e.preventDefault();
                      onAdjustMinutes(e.deltaY < 0 ? 1 : -1);
                    }}
                    title={
                      snapshot.countdownRunning
                        ? "Gulir mouse untuk ubah ±1 menit"
                        : "Klik untuk ketik menit kustom · atau gulir mouse ±1 menit"
                    }
                    className="timer-digits mt-1 cursor-pointer rounded-xl px-2 text-[42px] leading-none font-bold tracking-[-0.035em] text-white tabular-nums transition-colors hover:bg-white/[0.05]"
                  >
                    {formatCountdownMs(countdownRemainingMs)}
                  </button>
                )}
              </div>

              <div className="flex w-[274px] flex-col gap-2">
                <div className="h-[4px] w-full overflow-hidden rounded-full bg-white/[0.12]">
                  <div
                    className="h-full rounded-full transition-[width] duration-150 ease-linear"
                    style={{
                      width: `${countdownElapsedPct}%`,
                      background: progressFillGradient,
                    }}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="grid grid-cols-4 gap-1.5">
                    {TIMER_ADJUSTMENTS.map((delta) => (
                      <button
                        key={delta}
                        type="button"
                        onClick={() => onAdjustMinutes(delta)}
                        className="h-[26px] whitespace-nowrap rounded-full border border-white/[0.07] bg-white/[0.05] text-[10.5px] font-medium text-white/68 transition-all hover:border-white/[0.16] hover:bg-white/[0.11] hover:text-white active:scale-95"
                      >
                        {delta > 0 ? `+${delta} mnt` : `−${Math.abs(delta)} mnt`}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-4 gap-1.5">
                    {TIMER_PRESETS.map((mins) => {
                      const selected = snapshot.countdownPresetMin === mins;
                      return (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => onSelectPreset(mins)}
                          style={selected ? activePresetStyle : undefined}
                          className={`h-[26px] whitespace-nowrap rounded-full border text-[11px] transition-all active:scale-95 ${
                            selected
                              ? "font-semibold"
                              : "border-white/[0.07] bg-white/[0.05] font-medium text-white/68 hover:border-white/[0.16] hover:bg-white/[0.11] hover:text-white"
                          }`}
                        >
                          {mins} mnt
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-[1fr_1.65fr] gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={onResetCountdown}
                    title="Reset (R)"
                    className="flex h-[34px] items-center justify-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.06] text-[12px] font-semibold text-white/75 transition-all hover:border-white/[0.18] hover:bg-white/[0.12] hover:text-white active:scale-[0.97]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Reset</span>
                  </button>
                  <button
                    type="button"
                    onClick={onToggleCountdown}
                    title="Mulai / Jeda (Spasi)"
                    style={snapshot.countdownRunning ? primaryPauseStyle : primaryStartStyle}
                    className="flex h-[34px] items-center justify-center gap-1.5 rounded-full text-[12.5px] font-semibold transition-all hover:brightness-110 active:scale-[0.97]"
                  >
                    {snapshot.countdownRunning ? (
                      <Pause className="h-3.5 w-3.5 fill-current" />
                    ) : (
                      <Play className="h-3.5 w-3.5 fill-current" />
                    )}
                    <span>{countdownPrimaryLabel}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Mode 2: STOPWATCH */}
          {snapshot.activeMode === "stopwatch" && (
            <div className="flex flex-1 flex-col items-center justify-between pt-2">
              <div className="flex flex-col items-center">
                <span className="text-[9.5px] font-semibold tracking-[0.13em] text-white/50 uppercase">
                  {snapshot.stopwatchRunning
                    ? "BERJALAN"
                    : stopwatchElapsedMs > 0
                    ? "JEDA"
                    : "STOPWATCH"}
                </span>
                <div className="timer-digits mt-1 flex items-baseline leading-none font-bold tracking-[-0.035em] text-white tabular-nums">
                  <span className="text-[42px]">{swParts.main}</span>
                  <span className="ml-0.5 text-[19px] font-semibold text-white/55">
                    .{swParts.centis}
                  </span>
                </div>
              </div>

              <div className="flex w-[274px] flex-col gap-2">
                <div className="relative h-[4px] w-full overflow-hidden rounded-full bg-white/[0.12]">
                  {snapshot.stopwatchRunning ? (
                    <div
                      className="timer-sw-sweep h-full w-1/3 rounded-full"
                      style={{ background: progressFillGradient }}
                    />
                  ) : stopwatchElapsedMs > 0 ? (
                    <div
                      className="h-full w-full rounded-full opacity-45"
                      style={{ background: progressFillGradient }}
                    />
                  ) : null}
                </div>

                <div className="orbit-scroll flex h-[58px] flex-col gap-1 overflow-y-auto">
                  {snapshot.stopwatchLaps.length === 0 ? (
                    <div className="flex h-full items-center justify-center rounded-2xl border border-white/[0.06] bg-white/[0.035] text-[11px] font-medium text-white/45">
                      {snapshot.stopwatchRunning
                        ? "Tekan Lap (L) untuk mencatat waktu split"
                        : "Tekan Mulai atau Spasi untuk memulai"}
                    </div>
                  ) : (
                    snapshot.stopwatchLaps.map((lap) => (
                      <div
                        key={lap.id}
                        className="flex items-center justify-between rounded-full border border-white/[0.06] bg-white/[0.05] px-3 py-1 text-[10.5px] tabular-nums"
                      >
                        <span className="font-semibold text-white/70">
                          Lap {lap.id.toString().padStart(2, "0")}
                        </span>
                        <span className="text-white/50">+{formatStopwatchCompact(lap.lapMs)}</span>
                        <span className="font-semibold text-white">
                          {formatStopwatchCompact(lap.totalMs)}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                <div className="grid grid-cols-[1fr_1.65fr] gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={snapshot.stopwatchRunning ? onLapStopwatch : onResetStopwatch}
                    disabled={!snapshot.stopwatchRunning && stopwatchElapsedMs === 0}
                    title={snapshot.stopwatchRunning ? "Catat Lap (L)" : "Reset (R)"}
                    className="flex h-[34px] items-center justify-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.06] text-[12px] font-semibold text-white/75 transition-all hover:border-white/[0.18] hover:bg-white/[0.12] hover:text-white active:scale-[0.97] disabled:opacity-40"
                  >
                    {snapshot.stopwatchRunning ? (
                      <Flag className="h-3 w-3" />
                    ) : (
                      <RotateCcw className="h-3 w-3" />
                    )}
                    <span>{snapshot.stopwatchRunning ? "Lap" : "Reset"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onToggleStopwatch}
                    title="Mulai / Jeda (Spasi)"
                    style={snapshot.stopwatchRunning ? primaryPauseStyle : primaryStartStyle}
                    className="flex h-[34px] items-center justify-center gap-1.5 rounded-full text-[12.5px] font-semibold transition-all hover:brightness-110 active:scale-[0.97]"
                  >
                    {snapshot.stopwatchRunning ? (
                      <Pause className="h-3.5 w-3.5 fill-current" />
                    ) : (
                      <Play className="h-3.5 w-3.5 fill-current" />
                    )}
                    <span>{swPrimaryLabel}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Mode 3: FOKUS (Pomodoro) */}
          {snapshot.activeMode === "focus" && (
            <div className="flex flex-1 flex-col items-center justify-between pt-2">
              <div className="flex flex-col items-center">
                <span
                  className={`text-[9.5px] font-semibold tracking-[0.13em] uppercase ${
                    focusIsBreak ? "text-emerald-300/90" : "text-white/50"
                  }`}
                >
                  {focusStatusLabel}
                </span>
                <div className="timer-digits mt-1 text-[42px] leading-none font-bold tracking-[-0.035em] text-white tabular-nums">
                  {formatCountdownMs(focusRemainingMs)}
                </div>
              </div>

              <div className="flex w-[274px] flex-col gap-2">
                <div className="h-[4px] w-full overflow-hidden rounded-full bg-white/[0.12]">
                  <div
                    className="h-full rounded-full transition-[width] duration-150 ease-linear"
                    style={{
                      width: `${focusElapsedPct}%`,
                      background: focusIsBreak
                        ? "linear-gradient(to right, #059669, #34d399, #a7f3d0)"
                        : progressFillGradient,
                    }}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="grid grid-cols-3 gap-1.5">
                    {focusPhases.map((phase) => {
                      const selected = snapshot.focusPhase === phase.id;
                      return (
                        <button
                          key={phase.id}
                          type="button"
                          onClick={() => onSelectFocusPhase(phase.id)}
                          style={selected ? activePresetStyle : undefined}
                          className={`h-[26px] whitespace-nowrap rounded-full border text-[10px] transition-all active:scale-95 ${
                            selected
                              ? "font-semibold"
                              : "border-white/[0.07] bg-white/[0.05] font-medium text-white/68 hover:border-white/[0.16] hover:bg-white/[0.11] hover:text-white"
                          }`}
                        >
                          {phase.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex h-[26px] items-center justify-between rounded-full border border-white/[0.07] bg-white/[0.04] px-3">
                    <div className="flex items-center gap-2">
                      <div className="flex items-center gap-1" aria-label="Progres siklus fokus">
                        {Array.from({ length: cycleLen }).map((_, i) => {
                          const filled = i < currentCycleIndex;
                          const current =
                            i === currentCycleIndex && snapshot.focusPhase === "focus";
                          return (
                            <span
                              key={i}
                              style={
                                filled || current
                                  ? { backgroundColor: "var(--t-accent-soft)" }
                                  : undefined
                              }
                              className={`h-1.5 rounded-full transition-all ${
                                filled
                                  ? "w-1.5 opacity-100"
                                  : current
                                  ? "w-3 opacity-90"
                                  : "w-1.5 bg-white/20"
                              }`}
                            />
                          );
                        })}
                      </div>
                      <span className="text-[10.5px] font-medium text-white/60 tabular-nums">
                        Sesi {currentCycleIndex + 1}/{cycleLen}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={onSkipFocus}
                      title="Lewati ke fase berikutnya"
                      className="flex items-center gap-1 rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[10px] font-medium text-white/75 transition-colors hover:bg-white/[0.15] hover:text-white active:scale-95"
                    >
                      <span>Lewati</span>
                      <SkipForward className="h-2.5 w-2.5" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-[1fr_1.65fr] gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={onResetFocus}
                    title="Reset (R)"
                    className="flex h-[34px] items-center justify-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.06] text-[12px] font-semibold text-white/75 transition-all hover:border-white/[0.18] hover:bg-white/[0.12] hover:text-white active:scale-[0.97]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Reset</span>
                  </button>
                  <button
                    type="button"
                    onClick={onToggleFocus}
                    title="Mulai / Jeda (Spasi)"
                    style={snapshot.focusRunning ? primaryPauseStyle : primaryStartStyle}
                    className="flex h-[34px] items-center justify-center gap-1.5 rounded-full text-[12.5px] font-semibold transition-all hover:brightness-110 active:scale-[0.97]"
                  >
                    {snapshot.focusRunning ? (
                      <Pause className="h-3.5 w-3.5 fill-current" />
                    ) : (
                      <Play className="h-3.5 w-3.5 fill-current" />
                    )}
                    <span>{focusPrimaryLabel}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
