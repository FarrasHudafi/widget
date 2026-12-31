import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppWindow,
  AudioLines,
  Bluetooth,
  Cable,
  Check,
  ExternalLink,
  Gamepad2,
  Globe,
  Headphones,
  Headset,
  MessageCircle,
  Mic,
  MicOff,
  Monitor,
  Music,
  RefreshCw,
  RotateCcw,
  Speaker,
  Usb,
  Video,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  DEFAULT_AUDIO_STATE,
  getAudioState,
  isTauriRuntime,
  openWindowsSettings,
  setAppSessionMute,
  setAppSessionVolume,
  setAudioDeviceMute,
  setAudioDeviceVolume,
  setDefaultAudioDevice,
} from "../lib/tauri";
import { playAudioTestChime } from "../lib/weather";
import type { AudioAppSession, AudioDevice, AudioDeviceKind, AudioState } from "../types/widgets";

type AudioSubTab = "output" | "mixer" | "mic";

interface AudioWidgetProps {
  onNotify?: (msg: string) => void;
  onMasterSync?: (volume: number, muted: boolean, deviceName?: string, fullName?: string) => void;
}

function DeviceKindIcon({
  kind,
  active,
  className = "h-4 w-4",
}: {
  kind: AudioDeviceKind;
  active?: boolean;
  className?: string;
}) {
  const tone = active ? "text-[var(--t-accent-text)]" : "text-white/75";
  const cls = `${className} shrink-0 ${tone}`;
  switch (kind) {
    case "headphones":
      return <Headphones className={cls} />;
    case "headset":
      return <Headset className={cls} />;
    case "bluetooth":
      return <Bluetooth className={cls} />;
    case "hdmi":
      return <Monitor className={cls} />;
    case "digital":
      return <Cable className={cls} />;
    case "microphone":
      return <Mic className={cls} />;
    case "usb":
      return <Usb className={cls} />;
    case "speakers":
    default:
      return <Speaker className={cls} />;
  }
}

function AppSessionIcon({ session }: { session: AudioAppSession }) {
  const cls = `h-3.5 w-3.5 shrink-0 ${session.muted ? "text-rose-300" : "text-white/80"}`;
  if (session.muted) return <VolumeX className={cls} />;
  if (session.isSystemSounds) return <Volume2 className={cls} />;
  const exe = session.exeName.toLowerCase();
  if (exe.includes("spotify") || exe.includes("music")) return <Music className={cls} />;
  if (
    exe.includes("brave") ||
    exe.includes("chrome") ||
    exe.includes("edge") ||
    exe.includes("firefox") ||
    exe.includes("opera")
  ) {
    return <Globe className={cls} />;
  }
  if (
    exe.includes("discord") ||
    exe.includes("whatsapp") ||
    exe.includes("telegram") ||
    exe.includes("teams")
  ) {
    return <MessageCircle className={cls} />;
  }
  if (exe.includes("vlc") || exe.includes("obs") || exe.includes("zoom") || exe.includes("player")) {
    return <Video className={cls} />;
  }
  if (exe.includes("steam") || exe.includes("game") || exe.includes("valorant")) {
    return <Gamepad2 className={cls} />;
  }
  return <AppWindow className={cls} />;
}

function sliderBackground(pct: number, roseTone = false): string {
  const safe = Math.max(0, Math.min(100, pct));
  if (roseTone) {
    return `linear-gradient(to right, #9f1239 0%, #f43f5e ${safe}%, rgba(255,255,255,0.16) ${safe}%)`;
  }
  return `linear-gradient(to right, var(--t-accent-deep) 0%, var(--t-accent) ${Math.max(
    0,
    safe * 0.62
  )}%, var(--t-accent-soft) ${safe}%, rgba(255,255,255,0.16) ${safe}%)`;
}

export function AudioWidget({ onNotify, onMasterSync }: AudioWidgetProps) {
  const inTauri = isTauriRuntime();
  const [subTab, setSubTab] = useState<AudioSubTab>("output");
  const [audio, setAudio] = useState<AudioState>(() =>
    inTauri
      ? {
          outputs: [],
          inputs: [],
          sessions: [],
          masterVolume: 50,
          masterMuted: false,
          masterPeak: 0,
          micVolume: 80,
          micMuted: false,
          micPeak: 0,
          hasMic: false,
        }
      : DEFAULT_AUDIO_STATE
  );
  const [loading, setLoading] = useState<boolean>(inTauri);
  const [refreshing, setRefreshing] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [testingSound, setTestingSound] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Per-slider optimistic lock timestamps & debounce timers to prevent jitter during drags
  const lockUntilRef = useRef<Record<string, number>>({});
  const debounceTimersRef = useRef<Record<string, number>>({});
  const testTimerRef = useRef<number | null>(null);

  const mergeWithLocks = useCallback((prev: AudioState, fresh: AudioState): AudioState => {
    const now = Date.now();
    const isLocked = (key: string) => (lockUntilRef.current[key] ?? 0) > now;

    const mergedOutputs = fresh.outputs.map((dev) => {
      const old = prev.outputs.find((d) => d.id === dev.id);
      if (old && isLocked(`dev:${dev.id}`)) {
        return { ...dev, volume: old.volume, muted: old.muted };
      }
      return dev;
    });

    const mergedInputs = fresh.inputs.map((dev) => {
      const old = prev.inputs.find((d) => d.id === dev.id);
      if (old && isLocked(`dev:${dev.id}`)) {
        return { ...dev, volume: old.volume, muted: old.muted };
      }
      return dev;
    });

    const mergedSessions = fresh.sessions.map((s) => {
      const old = prev.sessions.find((x) => x.id === s.id);
      if (old && isLocked(`app:${s.id}`)) {
        return { ...s, volume: old.volume, muted: old.muted };
      }
      return s;
    });

    const defOut = mergedOutputs.find((d) => d.isDefault);
    const defIn = mergedInputs.find((d) => d.isDefault);

    return {
      ...fresh,
      outputs: mergedOutputs,
      inputs: mergedInputs,
      sessions: mergedSessions,
      masterVolume: defOut ? defOut.volume : fresh.masterVolume,
      masterMuted: defOut ? defOut.muted : fresh.masterMuted,
      micVolume: defIn ? defIn.volume : fresh.micVolume,
      micMuted: defIn ? defIn.muted : fresh.micMuted,
    };
  }, []);

  const syncMasterUpward = useCallback(
    (fresh: AudioState) => {
      const defOut = fresh.outputs.find((d) => d.isDefault);
      onMasterSync?.(
        fresh.masterVolume,
        fresh.masterMuted,
        defOut?.name,
        defOut?.fullName
      );
    },
    [onMasterSync]
  );

  const pollAudio = useCallback(
    async (manual = false) => {
      if (manual) setRefreshing(true);
      try {
        const fresh = await getAudioState();
        setAudio((prev) => mergeWithLocks(prev, fresh));
        setErrorMsg(null);
      } catch {
        setErrorMsg("Gagal membaca perangkat audio Windows");
      } finally {
        setLoading(false);
        if (manual) {
          window.setTimeout(() => setRefreshing(false), 320);
        }
      }
    },
    [mergeWithLocks]
  );

  useEffect(() => {
    void pollAudio(false);
    const intervalMs = inTauri ? 750 : 2500;
    const id = window.setInterval(() => {
      void pollAudio(false);
    }, intervalMs);

    return () => {
      window.clearInterval(id);
      Object.values(debounceTimersRef.current).forEach((t) => window.clearTimeout(t));
      if (testTimerRef.current) window.clearTimeout(testTimerRef.current);
    };
  }, [inTauri, pollAudio]);

  const defaultOutput = audio.outputs.find((d) => d.isDefault) ?? audio.outputs[0] ?? null;
  const defaultInput = audio.inputs.find((d) => d.isDefault) ?? audio.inputs[0] ?? null;
  const activeSessionCount = audio.sessions.filter((s) => s.active && !s.isSystemSounds).length;
  const hasAdjustedMixer = audio.sessions.some(
    (s) => !s.isSystemSounds && (s.volume < 100 || s.muted)
  );

  const handleSelectDevice = async (dev: AudioDevice, isInput: boolean) => {
    if (dev.isDefault || switchingId) return;
    setSwitchingId(dev.id);
    try {
      const fresh = await setDefaultAudioDevice(dev.id);
      setAudio(fresh);
      if (!isInput) {
        syncMasterUpward(fresh);
      }
      onNotify?.(`${isInput ? "Mikrofon" : "Output"}: ${dev.name}`);
    } catch {
      onNotify?.("Gagal mengganti perangkat audio");
    } finally {
      setSwitchingId(null);
    }
  };

  const handleDeviceVolumeChange = (dev: AudioDevice, nextVal: number, isInput: boolean) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextVal)));
    const key = `dev:${dev.id}`;
    lockUntilRef.current[key] = Date.now() + 650;

    setAudio((prev) => {
      const nextOutputs = isInput
        ? prev.outputs
        : prev.outputs.map((d) =>
            d.id === dev.id ? { ...d, volume: clamped, muted: clamped === 0 } : d
          );
      const nextInputs = isInput
        ? prev.inputs.map((d) =>
            d.id === dev.id ? { ...d, volume: clamped, muted: clamped === 0 } : d
          )
        : prev.inputs;

      return {
        ...prev,
        outputs: nextOutputs,
        inputs: nextInputs,
        masterVolume: !isInput && dev.isDefault ? clamped : prev.masterVolume,
        masterMuted: !isInput && dev.isDefault ? clamped === 0 : prev.masterMuted,
        micVolume: isInput && dev.isDefault ? clamped : prev.micVolume,
        micMuted: isInput && dev.isDefault ? clamped === 0 : prev.micMuted,
      };
    });

    if (!isInput && dev.isDefault) {
      onMasterSync?.(clamped, clamped === 0, dev.name, dev.fullName);
    }

    if (debounceTimersRef.current[key]) {
      window.clearTimeout(debounceTimersRef.current[key]);
    }
    debounceTimersRef.current[key] = window.setTimeout(() => {
      void setAudioDeviceVolume(dev.id, clamped)
        .then((fresh) => {
          setAudio((prev) => mergeWithLocks(prev, fresh));
        })
        .catch(() => {});
    }, 32);
  };

  const handleDeviceMuteToggle = async (dev: AudioDevice, isInput: boolean) => {
    const nextMuted = !dev.muted;
    const key = `dev:${dev.id}`;
    lockUntilRef.current[key] = Date.now() + 650;

    setAudio((prev) => ({
      ...prev,
      outputs: isInput
        ? prev.outputs
        : prev.outputs.map((d) => (d.id === dev.id ? { ...d, muted: nextMuted } : d)),
      inputs: isInput
        ? prev.inputs.map((d) => (d.id === dev.id ? { ...d, muted: nextMuted } : d))
        : prev.inputs,
      masterMuted: !isInput && dev.isDefault ? nextMuted : prev.masterMuted,
      micMuted: isInput && dev.isDefault ? nextMuted : prev.micMuted,
    }));

    if (!isInput && dev.isDefault) {
      onMasterSync?.(dev.volume, nextMuted, dev.name, dev.fullName);
    }

    if (isInput) {
      onNotify?.(nextMuted ? "Mikrofon dibisukan" : "Mikrofon aktif");
    }

    try {
      const fresh = await setAudioDeviceMute(dev.id, nextMuted);
      setAudio((prev) => mergeWithLocks(prev, fresh));
    } catch {
      void pollAudio(false);
    }
  };

  const handleAppVolumeChange = (session: AudioAppSession, nextVal: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextVal)));
    const key = `app:${session.id}`;
    lockUntilRef.current[key] = Date.now() + 650;

    setAudio((prev) => ({
      ...prev,
      sessions: prev.sessions.map((s) =>
        s.id === session.id ? { ...s, volume: clamped, muted: clamped === 0 } : s
      ),
    }));

    if (debounceTimersRef.current[key]) {
      window.clearTimeout(debounceTimersRef.current[key]);
    }
    debounceTimersRef.current[key] = window.setTimeout(() => {
      void setAppSessionVolume(session.id, clamped)
        .then((fresh) => {
          setAudio((prev) => mergeWithLocks(prev, fresh));
        })
        .catch(() => {});
    }, 32);
  };

  const handleAppMuteToggle = async (session: AudioAppSession) => {
    const nextMuted = !session.muted;
    const key = `app:${session.id}`;
    lockUntilRef.current[key] = Date.now() + 650;

    setAudio((prev) => ({
      ...prev,
      sessions: prev.sessions.map((s) =>
        s.id === session.id ? { ...s, muted: nextMuted } : s
      ),
    }));

    try {
      const fresh = await setAppSessionMute(session.id, nextMuted);
      setAudio((prev) => mergeWithLocks(prev, fresh));
    } catch {
      void pollAudio(false);
    }
  };

  const handleResetAllApps = async () => {
    const targets = audio.sessions.filter((s) => !s.isSystemSounds && (s.volume < 100 || s.muted));
    if (targets.length === 0) return;

    for (const s of targets) {
      lockUntilRef.current[`app:${s.id}`] = Date.now() + 700;
    }
    setAudio((prev) => ({
      ...prev,
      sessions: prev.sessions.map((s) =>
        s.isSystemSounds ? s : { ...s, volume: 100, muted: false }
      ),
    }));

    for (const s of targets) {
      try {
        await setAppSessionVolume(s.id, 100);
        if (s.muted) await setAppSessionMute(s.id, false);
      } catch {
        // continue resetting remaining sessions
      }
    }
    onNotify?.("Volume aplikasi direset ke 100%");
    void pollAudio(false);
  };

  const handleTestSound = () => {
    playAudioTestChime();
    setTestingSound(true);
    if (testTimerRef.current) window.clearTimeout(testTimerRef.current);
    testTimerRef.current = window.setTimeout(() => setTestingSound(false), 650);
    onNotify?.(
      defaultOutput ? `Tes suara · ${defaultOutput.name}` : "Memutar tes suara stereo"
    );
  };

  const handleWheelAdjust = (
    e: React.WheelEvent,
    currentVal: number,
    apply: (next: number) => void
  ) => {
    e.preventDefault();
    const step = e.deltaY < 0 ? 4 : -4;
    apply(Math.max(0, Math.min(100, currentVal + step)));
  };

  const displayedMasterVol = audio.masterMuted ? 0 : audio.masterVolume;
  const displayedMicVol = audio.micMuted ? 0 : audio.micVolume;
  const masterPeakPct = audio.masterMuted ? 0 : Math.min(100, Math.round(audio.masterPeak * 100));
  const micPeakPct = audio.micMuted ? 0 : Math.min(100, Math.round(audio.micPeak * 100));

  const subTabs: { id: AudioSubTab; label: string; dot?: "accent" | "danger" }[] = [
    { id: "output", label: "Output" },
    { id: "mixer", label: "Mixer", dot: activeSessionCount > 0 ? "accent" : undefined },
    {
      id: "mic",
      label: "Mikrofon",
      dot: audio.hasMic && audio.micMuted ? "danger" : undefined,
    },
  ];

  return (
    <div className="flex h-[278px] w-full flex-col gap-2">
      {/* Top Segmented Switcher + Quick Audio Utilities */}
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Bagian kontrol audio"
          className="inline-flex items-center gap-0.5 rounded-[11px] border border-white/[0.09] bg-white/[0.045] p-[3px]"
        >
          {subTabs.map((tab) => {
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(tab.id)}
                style={
                  active
                    ? {
                        backgroundColor: "var(--t-accent-bg)",
                        color: "var(--t-accent-text)",
                        boxShadow: "inset 0 0 0 1px var(--t-accent-ring)",
                      }
                    : undefined
                }
                className={`relative flex items-center gap-1.5 rounded-[8px] px-2.5 py-1 text-[11.5px] font-semibold transition-all ${
                  active ? "" : "text-white/62 hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                <span>{tab.label}</span>
                {tab.dot === "accent" && (
                  <span
                    style={{ backgroundColor: "var(--t-accent-soft)" }}
                    className="h-1.5 w-1.5 rounded-full"
                  />
                )}
                {tab.dot === "danger" && (
                  <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleTestSound}
            title="Putar nada tes stereo pada output aktif"
            className={`flex h-7 items-center gap-1 rounded-[9px] border px-2 text-[11px] font-medium transition-all active:scale-95 ${
              testingSound
                ? "border-[var(--t-accent-ring)] bg-[var(--t-accent-bg)] text-[var(--t-accent-text)]"
                : "border-white/[0.09] bg-white/[0.045] text-white/75 hover:bg-white/[0.1] hover:text-white"
            }`}
          >
            <AudioLines className={`h-3.5 w-3.5 ${testingSound ? "animate-pulse" : ""}`} />
            <span>Tes</span>
          </button>

          <button
            type="button"
            onClick={() => void pollAudio(true)}
            title="Muat ulang perangkat audio"
            aria-label="Muat ulang perangkat audio"
            className="grid h-7 w-7 place-items-center rounded-[9px] border border-white/[0.09] bg-white/[0.045] text-white/70 transition-all hover:bg-white/[0.1] hover:text-white active:scale-95"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          </button>

          <button
            type="button"
            onClick={() => {
              void openWindowsSettings("sound");
              onNotify?.("Membuka Pengaturan Suara Windows");
            }}
            title="Buka Pengaturan Suara Windows"
            aria-label="Buka Pengaturan Suara Windows"
            className="grid h-7 w-7 place-items-center rounded-[9px] border border-white/[0.09] bg-white/[0.045] text-white/70 transition-all hover:bg-white/[0.1] hover:text-white active:scale-95"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Inline error notice if WASAPI failed */}
      {errorMsg && (
        <div className="flex shrink-0 items-center justify-between rounded-[11px] border border-rose-400/30 bg-rose-500/15 px-3 py-1.5 text-[11px] text-rose-100">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => void pollAudio(true)}
            className="font-semibold underline hover:text-white"
          >
            Coba lagi
          </button>
        </div>
      )}

      {/* TAB 1: OUTPUT DEVICES & MASTER VOLUME */}
      {subTab === "output" && (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          {/* Master Volume Control Strip */}
          {defaultOutput && (
            <div
              onWheel={(e) =>
                handleWheelAdjust(e, displayedMasterVol, (next) =>
                  handleDeviceVolumeChange(defaultOutput, next, false)
                )
              }
              title="Gulir roda mouse di sini untuk mengatur volume cepat"
              className="flex shrink-0 flex-col gap-1.5 rounded-[14px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-[12px] font-semibold text-white">
                    {defaultOutput.name}
                  </span>
                  {audio.masterMuted && (
                    <span className="shrink-0 rounded-full bg-rose-500/20 px-1.5 py-px text-[10px] font-semibold text-rose-200 ring-1 ring-rose-400/30">
                      Bisu
                    </span>
                  )}
                </div>
                <span className="shrink-0 text-[12.5px] font-bold text-white tabular-nums">
                  {displayedMasterVol}%
                </span>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleDeviceMuteToggle(defaultOutput, false)}
                  aria-label={audio.masterMuted ? "Suarakan master" : "Bisukan master"}
                  className={`grid h-7 w-7 shrink-0 place-items-center rounded-[9px] transition-all active:scale-90 ${
                    audio.masterMuted || displayedMasterVol === 0
                      ? "bg-rose-500/20 text-rose-200 ring-1 ring-rose-400/35"
                      : "bg-white/[0.07] text-[var(--t-accent-soft)] hover:bg-white/[0.13] hover:text-white"
                  }`}
                >
                  {audio.masterMuted || displayedMasterVol === 0 ? (
                    <VolumeX className="h-3.5 w-3.5" />
                  ) : displayedMasterVol < 45 ? (
                    <Volume1 className="h-3.5 w-3.5" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                </button>

                <div className="flex flex-1 flex-col gap-1">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={displayedMasterVol}
                    aria-label="Volume utama Windows"
                    onChange={(e) =>
                      handleDeviceVolumeChange(defaultOutput, Number(e.target.value), false)
                    }
                    className="notch-slider"
                    style={{ background: sliderBackground(displayedMasterVol) }}
                  />
                  {/* Real-time WASAPI audio output peak bar */}
                  <div className="h-[2.5px] w-full overflow-hidden rounded-full bg-white/[0.07]">
                    <div
                      className="h-full rounded-full transition-[width] duration-150 ease-out"
                      style={{
                        width: `${masterPeakPct}%`,
                        background:
                          "linear-gradient(to right, var(--t-accent-deep), var(--t-accent-soft))",
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Output Devices List */}
          <div className="flex min-h-0 flex-1 flex-col gap-1.5">
            <div className="flex items-center justify-between px-0.5 text-[11px] font-medium text-white/60">
              <span>Perangkat output</span>
              <span className="tabular-nums">{audio.outputs.length} tersedia</span>
            </div>

            {loading ? (
              <div className="flex flex-1 flex-col gap-1.5">
                {[0, 1].map((i) => (
                  <div
                    key={i}
                    className="h-[48px] animate-pulse rounded-[12px] border border-white/[0.06] bg-white/[0.04]"
                  />
                ))}
              </div>
            ) : audio.outputs.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-[14px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-4 text-center">
                <VolumeX className="h-5 w-5 text-white/45" />
                <div className="text-[12px] font-semibold text-white/85">
                  Perangkat output tidak ditemukan
                </div>
                <p className="text-[11px] text-white/55">
                  Sambungkan speaker, headphone, atau periksa Pengaturan Suara Windows.
                </p>
              </div>
            ) : (
              <div className="orbit-scroll flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
                {audio.outputs.map((dev) => {
                  const busy = switchingId === dev.id;
                  return (
                    <button
                      key={dev.id}
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSelectDevice(dev, false)}
                      title={dev.fullName}
                      style={
                        dev.isDefault
                          ? {
                              borderColor: "var(--t-accent-ring)",
                              backgroundColor: "var(--t-accent-bg)",
                            }
                          : undefined
                      }
                      className={`group flex w-full shrink-0 items-center justify-between gap-2.5 rounded-[12px] border px-2.5 py-2 text-left transition-all active:scale-[0.99] ${
                        dev.isDefault
                          ? ""
                          : "border-[var(--notch-border)] bg-[var(--notch-surface)] hover:border-white/20 hover:bg-white/[0.08]"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div
                          className={`grid h-8 w-8 shrink-0 place-items-center rounded-[10px] ${
                            dev.isDefault ? "bg-white/[0.14]" : "bg-white/[0.07]"
                          }`}
                        >
                          <DeviceKindIcon kind={dev.kind} active={dev.isDefault} />
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-[12.5px] font-semibold leading-tight text-white">
                            {dev.name}
                          </div>
                          <div className="mt-0.5 truncate text-[10.5px] text-white/60">
                            {dev.detail}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {dev.isDefault ? (
                          <span
                            style={{
                              backgroundColor: "rgba(255,255,255,0.14)",
                              color: "var(--t-accent-text)",
                            }}
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                          >
                            <Check className="h-3 w-3 stroke-[2.7]" />
                            Aktif
                          </span>
                        ) : (
                          <>
                            <span className="text-[11px] font-medium text-white/50 tabular-nums">
                              {dev.muted ? "Bisu" : `${dev.volume}%`}
                            </span>
                            <span className="rounded-full bg-white/[0.08] px-2 py-0.5 text-[10.5px] font-semibold text-white/80 transition-colors group-hover:bg-white/[0.18] group-hover:text-white">
                              {busy ? "..." : "Pilih"}
                            </span>
                          </>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: PER-APP VOLUME MIXER */}
      {subTab === "mixer" && (
        <div className="flex min-h-0 flex-1 flex-col gap-1.5">
          <div className="flex shrink-0 items-center justify-between px-0.5 text-[11px] font-medium text-white/60">
            <span className="truncate">
              Volume aplikasi{defaultOutput ? ` · ${defaultOutput.name}` : ""}
            </span>
            <div className="flex shrink-0 items-center gap-2">
              {hasAdjustedMixer && (
                <button
                  type="button"
                  onClick={() => void handleResetAllApps()}
                  className="inline-flex items-center gap-1 rounded-full bg-white/[0.08] px-2 py-0.5 text-[10px] font-semibold text-white/80 transition-colors hover:bg-white/[0.16] hover:text-white"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  Reset
                </button>
              )}
              <span className="tabular-nums">{audio.sessions.length} app</span>
            </div>
          </div>

          {audio.sessions.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-[14px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-5 text-center">
              <Volume2 className="h-5 w-5 text-white/45" />
              <div className="text-[12.5px] font-semibold text-white/85">
                Belum ada aplikasi bersuara
              </div>
              <p className="text-[11px] leading-relaxed text-white/58">
                Putar Spotify, browser, video, atau game untuk mengatur volumenya satu per satu di sini.
              </p>
            </div>
          ) : (
            <div className="orbit-scroll flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
              {audio.sessions.map((session) => {
                const shownVol = session.muted ? 0 : session.volume;
                const peakPct = session.muted
                  ? 0
                  : Math.min(100, Math.round(session.peak * 100));
                return (
                  <div
                    key={session.id}
                    onWheel={(e) =>
                      handleWheelAdjust(e, shownVol, (next) =>
                        handleAppVolumeChange(session, next)
                      )
                    }
                    className="flex shrink-0 items-center gap-2.5 rounded-[12px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-2.5 py-2 transition-colors hover:border-white/18"
                  >
                    <button
                      type="button"
                      onClick={() => void handleAppMuteToggle(session)}
                      title={session.muted ? `Suarakan ${session.name}` : `Bisukan ${session.name}`}
                      aria-label={
                        session.muted ? `Suarakan ${session.name}` : `Bisukan ${session.name}`
                      }
                      className={`grid h-7 w-7 shrink-0 place-items-center rounded-[9px] transition-all active:scale-90 ${
                        session.muted
                          ? "bg-rose-500/20 ring-1 ring-rose-400/35"
                          : "bg-white/[0.07] hover:bg-white/[0.14]"
                      }`}
                    >
                      <AppSessionIcon session={session} />
                    </button>

                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-[12px] font-semibold text-white">
                            {session.name}
                          </span>
                          {session.active && !session.muted && (
                            <span
                              title="Sedang mengeluarkan suara"
                              className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400"
                            />
                          )}
                        </div>
                        <span className="shrink-0 text-[11px] font-semibold text-white/80 tabular-nums">
                          {session.muted ? "Bisu" : `${shownVol}%`}
                        </span>
                      </div>

                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={shownVol}
                        aria-label={`Volume ${session.name}`}
                        onChange={(e) =>
                          handleAppVolumeChange(session, Number(e.target.value))
                        }
                        className="notch-slider"
                        style={{ background: sliderBackground(shownVol) }}
                      />

                      {session.active && (
                        <div className="h-[2px] w-full overflow-hidden rounded-full bg-white/[0.07]">
                          <div
                            className="h-full rounded-full transition-[width] duration-150"
                            style={{
                              width: `${peakPct}%`,
                              background:
                                "linear-gradient(to right, var(--t-accent-deep), var(--t-accent-soft))",
                            }}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MICROPHONE INPUT & QUICK MUTE */}
      {subTab === "mic" && (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          {!audio.hasMic || !defaultInput ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2.5 rounded-[14px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-5 text-center">
              <div className="grid h-10 w-10 place-items-center rounded-full bg-white/[0.07]">
                <MicOff className="h-5 w-5 text-white/60" />
              </div>
              <div>
                <div className="text-[13px] font-semibold text-white">
                  Mikrofon tidak terdeteksi
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-white/60">
                  Sambungkan headset atau mikrofon USB, lalu muat ulang untuk kontrol mute cepat.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void openWindowsSettings("sound")}
                className="rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 text-[11.5px] font-semibold text-white transition-colors hover:bg-white/[0.15]"
              >
                Buka Pengaturan Suara
              </button>
            </div>
          ) : (
            <>
              {/* Quick Hardware Mic Mute + Live Level Hero */}
              <div
                onWheel={(e) =>
                  handleWheelAdjust(e, displayedMicVol, (next) =>
                    handleDeviceVolumeChange(defaultInput, next, true)
                  )
                }
                className={`flex shrink-0 flex-col gap-2 rounded-[14px] border px-3 py-2.5 transition-colors ${
                  audio.micMuted
                    ? "border-rose-400/40 bg-rose-500/15"
                    : "border-[var(--notch-border)] bg-[var(--notch-surface)]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        audio.micMuted ? "bg-rose-400" : "bg-emerald-400"
                      }`}
                    />
                    <span className="truncate text-[12px] font-semibold text-white">
                      {audio.micMuted ? "Mikrofon Dibisukan" : "Mikrofon Aktif"}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleDeviceMuteToggle(defaultInput, true)}
                    style={
                      !audio.micMuted
                        ? {
                            backgroundColor: "var(--t-accent-bg)",
                            color: "var(--t-accent-text)",
                            boxShadow: "inset 0 0 0 1px var(--t-accent-ring)",
                          }
                        : undefined
                    }
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-all active:scale-95 ${
                      audio.micMuted
                        ? "bg-rose-500 text-white hover:bg-rose-400"
                        : "hover:brightness-110"
                    }`}
                  >
                    {audio.micMuted ? (
                      <>
                        <Mic className="h-3 w-3" />
                        <span>Aktifkan</span>
                      </>
                    ) : (
                      <>
                        <MicOff className="h-3 w-3" />
                        <span>Bisukan</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="flex items-center gap-2.5">
                  <span className="text-[11px] font-medium text-white/65">Level</span>
                  <div className="flex flex-1 flex-col gap-1">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={displayedMicVol}
                      aria-label="Level mikrofon"
                      onChange={(e) =>
                        handleDeviceVolumeChange(defaultInput, Number(e.target.value), true)
                      }
                      className="notch-slider"
                      style={{
                        background: sliderBackground(displayedMicVol, audio.micMuted),
                      }}
                    />
                    {/* Real-time mic input peak indicator */}
                    <div className="h-[2.5px] w-full overflow-hidden rounded-full bg-white/[0.08]">
                      <div
                        className="h-full rounded-full bg-emerald-400 transition-[width] duration-120 ease-out"
                        style={{ width: `${micPeakPct}%` }}
                      />
                    </div>
                  </div>
                  <span className="w-8 text-right text-[11.5px] font-semibold text-white tabular-nums">
                    {displayedMicVol}%
                  </span>
                </div>
              </div>

              {/* Input Devices Switcher List */}
              <div className="flex min-h-0 flex-1 flex-col gap-1.5">
                <div className="flex items-center justify-between px-0.5 text-[11px] font-medium text-white/60">
                  <span>Perangkat input</span>
                  <span className="tabular-nums">{audio.inputs.length} tersedia</span>
                </div>

                <div className="orbit-scroll flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
                  {audio.inputs.map((dev) => {
                    const busy = switchingId === dev.id;
                    return (
                      <button
                        key={dev.id}
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSelectDevice(dev, true)}
                        title={dev.fullName}
                        style={
                          dev.isDefault
                            ? {
                                borderColor: "var(--t-accent-ring)",
                                backgroundColor: "var(--t-accent-bg)",
                              }
                            : undefined
                        }
                        className={`group flex w-full shrink-0 items-center justify-between gap-2.5 rounded-[12px] border px-2.5 py-2 text-left transition-all active:scale-[0.99] ${
                          dev.isDefault
                            ? ""
                            : "border-[var(--notch-border)] bg-[var(--notch-surface)] hover:border-white/20 hover:bg-white/[0.08]"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <div
                            className={`grid h-8 w-8 shrink-0 place-items-center rounded-[10px] ${
                              dev.isDefault ? "bg-white/[0.14]" : "bg-white/[0.07]"
                            }`}
                          >
                            <Mic
                              className={`h-4 w-4 ${
                                dev.isDefault ? "text-[var(--t-accent-text)]" : "text-white/75"
                              }`}
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-[12.5px] font-semibold leading-tight text-white">
                              {dev.name}
                            </div>
                            <div className="mt-0.5 truncate text-[10.5px] text-white/60">
                              {dev.detail}
                            </div>
                          </div>
                        </div>

                        {dev.isDefault ? (
                          <span
                            style={{
                              backgroundColor: "rgba(255,255,255,0.14)",
                              color: "var(--t-accent-text)",
                            }}
                            className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                          >
                            <Check className="h-3 w-3 stroke-[2.7]" />
                            Aktif
                          </span>
                        ) : (
                          <span className="shrink-0 rounded-full bg-white/[0.08] px-2 py-0.5 text-[10.5px] font-semibold text-white/80 group-hover:bg-white/[0.18] group-hover:text-white">
                            {busy ? "..." : "Pilih"}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
