import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  BellRing,
  Bluetooth,
  Calculator,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudSun,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Headphones,
  Keyboard,
  LayoutGrid,
  Moon,
  Mouse,
  Music,
  Music2,
  Pin,
  Settings,
  SkipBack,
  SkipForward,
  Smartphone,
  Timer,
  Video,
  Volume2,
  VolumeX,
} from "lucide-react";
import { CalculatorWidget } from "./CalculatorWidget";
import { NowPlayingCard } from "./NowPlayingCard";
import {
  PhoneNotificationBanner,
  type PhoneFloatingAlert,
} from "./PhoneNotificationBanner";
import { PhoneWidget } from "./PhoneWidget";
import { SettingsWidget } from "./SettingsWidget";
import { SystemWidget } from "./SystemWidget";
import { TasksNotesWidget, type NotifyOptions } from "./TasksNotesWidget";
import { TimerWidget } from "./TimerWidget";
import { WeatherGlyph, WeatherWidget } from "./WeatherWidget";
import { YouTubeSearchPanel } from "./YouTubeSearchPanel";
import {
  extractAdaptivePalette,
  getThemePresetPalette,
  loadSavedThemeId,
  saveThemeId,
  THEME_PRESETS,
  type AdaptiveGlassPalette,
  type ThemePresetId,
} from "../lib/albumColor";
import {
  DEFAULT_BLUETOOTH_STATE,
  DEFAULT_DOWNLOAD_STATE,
  DEFAULT_MEDIA_STATE,
  DEFAULT_WHATSAPP_STATE,
  DEFAULT_WORKSPACE_DATA,
  getBluetoothState,
  getDownloadState,
  getMediaState,
  isTauriRuntime,
  listenDownloadState,
  listenMediaState,
  listenNotchState,
  listenNotchTucked,
  listenWaError,
  listenWaIncomingCall,
  listenWaIncomingMessage,
  listenWaMessages,
  listenWaState,
  loadWorkspaceData,
  mediaNextTrack,
  mediaPlayPause,
  mediaPrevTrack,
  mediaSeek,
  mediaSetMute,
  mediaSetRepeat,
  mediaSetShuffle,
  mediaSetVolume,
  openDownloadsFolder,
  openExternalUrl,
  openNowPlayingPopout,
  openWhatsappPopout,
  openWindowsSettings,
  recenterNotch,
  saveWorkspaceData,
  setAutoShowPopout,
  setNotchAlertHeight,
  setNotchAutoHideTop,
  setNotchExpanded,
  setNotchHoverAutoOpen,
  setNotchInputLock,
  setNotchPanelHeight,
  setNotchPinned,
  setNotchTucked,
  toggleBluetoothDevice,
  toggleBluetoothPower,
  waConnect,
  waDisconnect,
  waGetMessages,
  waGetState,
  waMarkRead,
  waOpenDesktop,
  waRejectCall,
  waSendMessage,
  waSetMute,
  waSyncMutes,
} from "../lib/tauri";
import {
  formatCountdownMs,
  formatStopwatchParts,
} from "../lib/timerEngine";
import { useTimerEngine } from "../lib/useTimer";
import { useYouTubePlayer } from "../lib/useYouTubePlayer";
import {
  broadcastBuiltInMedia,
  subscribeBuiltInMediaControl,
} from "../lib/ytBridge";
import {
  detectCurrentLocation,
  fetchLiveWeather,
  formatTempValue,
  loadActiveLocation,
  loadSavedLocations,
  loadTempUnit,
  makeFallbackWeather,
  playFocusDoneChime,
  playIncomingCallRing,
  playMessagePing,
  saveActiveLocation,
  saveSavedLocations,
  saveTempUnit,
} from "../lib/weather";
import type {
  BluetoothDeviceKind,
  BluetoothState,
  DownloadState,
  NowPlayingState,
  TaskItem,
  TempUnit,
  WeatherLocation,
  WeatherState,
  WhatsappIncomingCall,
  WhatsappIncomingMessage,
  WhatsappMessage,
  WhatsappState,
  WorkspaceData,
  WorkspaceTab,
} from "../types/widgets";

type DockTab =
  | "ringkasan"
  | "musik"
  | "timer"
  | "tugas"
  | "sistem"
  | "phone"
  | "bluetooth"
  | "kalkulator"
  | "cuaca"
  | "pengaturan";

const TAB_TITLES: Record<DockTab, string> = {
  ringkasan: "Ringkasan",
  musik: "Musik",
  timer: "Timer",
  tugas: "Catatan & Tugas",
  sistem: "Sistem",
  phone: "HP & WhatsApp",
  bluetooth: "Bluetooth",
  kalkulator: "Kalkulator",
  cuaca: "Cuaca",
  pengaturan: "Pengaturan",
};

const PREVIEW_TRACKS = [
  { title: "Senja di Sudirman", artist: "Kolektif Senja", album: "Lampu Kota", durationSec: 214 },
  { title: "Velvet Orbit", artist: "Slow Planets", album: "Moonroof", durationSec: 201 },
  { title: "Hujan di Kemang", artist: "Ruang Teduh", album: "Sore Ini", durationSec: 196 },
];

function formatClockId(date: Date): string {
  const hh = date.getHours().toString().padStart(2, "0");
  const mm = date.getMinutes().toString().padStart(2, "0");
  return `${hh}.${mm}`;
}

function formatDateId(date: Date): string {
  return new Intl.DateTimeFormat("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(date);
}

function formatBytesCompact(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function formatSpeedCompact(bps: number): string {
  if (bps < 1024) return `${bps} B/s`;
  const kb = bps / 1024;
  if (kb < 1024) return `${kb >= 100 ? kb.toFixed(0) : kb.toFixed(1)} KB/s`;
  return `${(kb / 1024).toFixed(1)} MB/s`;
}

function parseTaskLiveInfo(task: TaskItem): {
  title: string;
  url: string | null;
  isMeeting: boolean;
} {
  const match = task.text.match(/https?:\/\/[^\s]+/i);
  if (!match) {
    return { title: task.text, url: null, isMeeting: false };
  }
  const url = match[0];
  const stripped = task.text.replace(url, "").replace(/\s+/g, " ").trim();
  const isMeeting = /meet\.google\.com|zoom\.us|teams\.microsoft\.com|discord\.gg|webex|whereby/i.test(
    url
  );
  return {
    title: stripped || (isMeeting ? "Meeting" : "Buka tautan"),
    url,
    isMeeting,
  };
}

function formatReminderCountdown(diffMs: number): string {
  if (diffMs <= 0) {
    const lateMin = Math.floor(Math.abs(diffMs) / 60_000);
    return lateMin >= 1 ? `telat ${lateMin}m` : "sekarang";
  }
  const totalSec = Math.ceil(diffMs / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function EqualizerBars({ active, compact = false }: { active: boolean; compact?: boolean }) {
  const barW = compact ? "w-[2px]" : "w-[2.5px]";
  const animClasses = ["eq-scale-1", "eq-scale-2", "eq-scale-3", "eq-scale-4", "eq-scale-5"];
  const idleScales = [0.35, 0.62, 0.28, 0.72, 0.38];

  return (
    <span className="inline-flex h-4 items-center gap-[2.5px]" aria-hidden="true">
      {animClasses.map((cls, i) => (
        <span
          key={i}
          className={`eq-bar ${barW} ${active ? cls : ""}`}
          style={{
            backgroundColor: "var(--t-accent-soft)",
            ...(active ? {} : { transform: `scaleY(${idleScales[i]})` }),
          }}
        />
      ))}
    </span>
  );
}

function AlbumArtwork({
  thumbnail,
  isPlaying,
  sizeClass,
  roundedClass,
}: {
  thumbnail: string | null;
  isPlaying: boolean;
  sizeClass: string;
  roundedClass: string;
}) {
  if (thumbnail) {
    return (
      <img
        src={thumbnail}
        alt="Album cover"
        draggable={false}
        className={`${sizeClass} ${roundedClass} shrink-0 object-cover ring-1 ring-white/15 ${
          isPlaying ? "notch-orb-playing" : ""
        }`}
      />
    );
  }
  return (
    <div
      className={`notch-album-orb ${sizeClass} ${roundedClass} shrink-0 ${
        isPlaying ? "notch-orb-playing" : ""
      }`}
    />
  );
}

function BtIcon({ kind }: { kind: BluetoothDeviceKind }) {
  const cls = "h-3.5 w-3.5 text-[var(--t-accent-soft)]";
  if (kind === "headphones") return <Headphones className={cls} />;
  if (kind === "keyboard") return <Keyboard className={cls} />;
  return <Mouse className={cls} />;
}

export function DynamicNotch({ onPreviewPopout }: { onPreviewPopout?: () => void } = {}) {
  const [expanded, setExpanded] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [tucked, setTucked] = useState(false);
  const [autoHideTop, setAutoHideTop] = useState<boolean>(() => {
    try {
      return localStorage.getItem("sela_notch_auto_hide_top_v1") === "1";
    } catch {
      return false;
    }
  });
  const [hoverAutoOpen, setHoverAutoOpen] = useState(true);
  const [privacyMode, setPrivacyMode] = useState(false);
  const [glassMode, setGlassMode] = useState(false);
  const [themeId, setThemeId] = useState<ThemePresetId>(() => loadSavedThemeId());
  const [adaptiveTheme, setAdaptiveTheme] = useState<boolean>(() => {
    try {
      return localStorage.getItem("orbit_notch_adaptive_theme_v1") === "1";
    } catch {
      return false;
    }
  });
  const [autoShowPopout, setAutoShowPopoutState] = useState(false);
  const [themePalette, setThemePalette] = useState<AdaptiveGlassPalette>(() =>
    getThemePresetPalette(loadSavedThemeId())
  );
  const [activeTab, setActiveTab] = useState<DockTab>("ringkasan");
  const [hoveredDock, setHoveredDock] = useState<DockTab | null>(null);
  const [timerSettingsOpen, setTimerSettingsOpen] = useState(false);
  const [musicSearchOpen, setMusicSearchOpen] = useState(false);

  const [now, setNow] = useState(() => new Date());

  // Real SMTC + WASAPI media state
  const [media, setMedia] = useState<NowPlayingState>(DEFAULT_MEDIA_STATE);
  const [previewTrackIdx, setPreviewTrackIdx] = useState(0);

  // Real Open-Meteo live weather (supports city search, saved cities, auto-detect, °C/°F)
  const [activeLocation, setActiveLocation] = useState<WeatherLocation>(() =>
    loadActiveLocation()
  );
  const [savedLocations, setSavedLocations] = useState<WeatherLocation[]>(() =>
    loadSavedLocations()
  );
  const [tempUnit, setTempUnit] = useState<TempUnit>(() => loadTempUnit());
  const [weather, setWeather] = useState<WeatherState>(() =>
    makeFallbackWeather(loadActiveLocation())
  );
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [detectingLocation, setDetectingLocation] = useState(false);

  // Bluetooth, Downloads, WhatsApp & Workspace state
  const [bt, setBt] = useState<BluetoothState>(DEFAULT_BLUETOOTH_STATE);
  const [download, setDownload] = useState<DownloadState>(DEFAULT_DOWNLOAD_STATE);
  const [downloadNotifEnabled, setDownloadNotifEnabled] = useState(true);
  const [reminderNotifEnabled, setReminderNotifEnabled] = useState(true);
  const [wa, setWa] = useState<WhatsappState>(DEFAULT_WHATSAPP_STATE);
  const [waMessagesByJid, setWaMessagesByJid] = useState<Record<string, WhatsappMessage[]>>({});
  const [waSelectedJid, setWaSelectedJid] = useState<string | null>(null);
  const [waNotifEnabled, setWaNotifEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem("orbit_notch_wa_notif_v1") !== "0";
    } catch {
      return true;
    }
  });
  const [waMuteGroups, setWaMuteGroups] = useState<boolean>(() => {
    try {
      return localStorage.getItem("orbit_notch_wa_mute_groups_v1") === "1";
    } catch {
      return false;
    }
  });
  const [phoneAlert, setPhoneAlert] = useState<PhoneFloatingAlert | null>(null);
  const [waReplyFocusNonce, setWaReplyFocusNonce] = useState(0);
  const [workspace, setWorkspace] = useState<WorkspaceData>(DEFAULT_WORKSPACE_DATA);
  const [workspaceSubTab, setWorkspaceSubTab] = useState<WorkspaceTab>("tasks");
  const [toast, setToast] = useState<{
    message: string;
    undoLabel?: string;
    onUndo?: () => void;
  } | null>(null);

  const browserCloseTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const volumeLockUntilRef = useRef<number>(0);
  const seekLockUntilRef = useRef<number>(0);
  const volumeWriteTimerRef = useRef<number | null>(null);
  const chimedRemindersRef = useRef<Set<string>>(new Set());
  const prevSystemPlayingRef = useRef<boolean>(false);
  const waViewStateRef = useRef({
    expanded: false,
    activeTab: "ringkasan" as DockTab,
    selectedJid: null as string | null,
    notifEnabled: true,
    muteGroups: false,
  });
  waViewStateRef.current = {
    expanded,
    activeTab,
    selectedJid: waSelectedJid,
    notifEnabled: waNotifEnabled,
    muteGroups: waMuteGroups,
  };
  const inTauri = isTauriRuntime();

  const showToast = useCallback((msg: string, options?: NotifyOptions) => {
    setToast({ message: msg, undoLabel: options?.undoLabel, onUndo: options?.onUndo });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    const duration = options?.onUndo ? 4200 : 1800;
    toastTimerRef.current = window.setTimeout(() => setToast(null), duration);
  }, []);

  const timer = useTimerEngine({ onNotify: showToast });
  const ytPlayer = useYouTubePlayer({ onNotify: showToast });
  const focusMode = timer.snapshot.focusRunning;

  // Automatically pause built-in YouTube audio if user starts Spotify / browser media
  useEffect(() => {
    const sysPlaying = media.hasSession && media.isPlaying;
    if (sysPlaying && !prevSystemPlayingRef.current) {
      ytPlayer.pauseQuietly();
    }
    prevSystemPlayingRef.current = sysPlaying;
  }, [media.hasSession, media.isPlaying, ytPlayer.pauseQuietly]);

  // Unified active media: Built-in YouTube player OR Windows SMTC (Spotify / Browser / VLC)
  const usingBuiltInYt =
    ytPlayer.currentTrack !== null &&
    (ytPlayer.isPlaying || !media.hasSession || !media.isPlaying);

  const activeMedia: NowPlayingState =
    usingBuiltInYt && ytPlayer.currentTrack
      ? {
          hasSession: true,
          title: ytPlayer.currentTrack.title,
          artist: ytPlayer.currentTrack.artist,
          album: "YouTube Notch",
          sourceApp: ytPlayer.loading ? "YouTube · Memuat" : "YouTube Notch",
          outputDevice: media.outputDevice,
          outputDeviceFull: media.outputDeviceFull,
          thumbnail: ytPlayer.currentTrack.thumbnail,
          isPlaying: ytPlayer.isPlaying,
          shuffle: ytPlayer.shuffle,
          repeatMode: ytPlayer.repeatMode,
          positionSec: Math.floor(ytPlayer.positionSec),
          positionMs: Math.floor(ytPlayer.positionSec * 1000),
          capturedAtMs: ytPlayer.capturedAtMs,
          playbackRateX100: 100,
          durationSec: ytPlayer.durationSec || ytPlayer.currentTrack.durationSec,
          volume: media.volume,
          muted: media.muted,
          sessionCount: 1,
          sessionIndex: 0,
          videoId: ytPlayer.currentTrack.videoId,
        }
      : media;

  // Keep standalone Now Playing pop-out window 100% synced with built-in YouTube player
  const builtInBroadcastRef = useRef<NowPlayingState | null>(null);
  builtInBroadcastRef.current = usingBuiltInYt ? activeMedia : null;

  useEffect(() => {
    broadcastBuiltInMedia(usingBuiltInYt ? activeMedia : null);
  }, [
    usingBuiltInYt,
    activeMedia.title,
    activeMedia.artist,
    activeMedia.sourceApp,
    activeMedia.thumbnail,
    activeMedia.isPlaying,
    activeMedia.shuffle,
    activeMedia.repeatMode,
    activeMedia.positionSec,
    activeMedia.durationSec,
    activeMedia.volume,
    activeMedia.muted,
    activeMedia.videoId,
  ]);

  // Clear stale stored state when Notch unmounts
  useEffect(() => {
    return () => {
      broadcastBuiltInMedia(null);
    };
  }, []);

  // Accept transport controls (Play/Pause, Next, Prev, Seek, Shuffle, Repeat) from Pop-out window
  useEffect(() => {
    return subscribeBuiltInMediaControl((cmd) => {
      switch (cmd.type) {
        case "requestSync":
          broadcastBuiltInMedia(builtInBroadcastRef.current);
          break;
        case "playPause":
          ytPlayer.togglePlayPause();
          break;
        case "next":
          ytPlayer.next();
          break;
        case "prev":
          ytPlayer.prev();
          break;
        case "seek":
          ytPlayer.seek(cmd.sec);
          break;
        case "shuffle":
          ytPlayer.toggleShuffle();
          break;
        case "repeat":
          ytPlayer.cycleRepeat();
          break;
      }
    });
  }, [
    ytPlayer.togglePlayPause,
    ytPlayer.next,
    ytPlayer.prev,
    ytPlayer.seek,
    ytPlayer.toggleShuffle,
    ytPlayer.cycleRepeat,
  ]);

  const isWorkspaceDockTab = activeTab === "tugas";
  const showYtSearch =
    activeTab === "musik" && (musicSearchOpen || (!activeMedia.hasSession && !ytPlayer.currentTrack));
  const isLargePanelTab =
    isWorkspaceDockTab ||
    activeTab === "sistem" ||
    activeTab === "phone" ||
    activeTab === "kalkulator" ||
    activeTab === "cuaca" ||
    activeTab === "pengaturan" ||
    showYtSearch;

  // Pick most urgent open task with a reminder (overdue or due within 30 minutes)
  const nowMs = now.getTime();
  const urgentTask = reminderNotifEnabled
    ? workspace.tasks
        .filter(
          (t) =>
            !t.done &&
            typeof t.dueAt === "number" &&
            t.dueAt > 0 &&
            t.dueAt - nowMs <= 30 * 60_000
        )
        .sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0))[0] ?? null
    : null;

  const hasLiveDownload = downloadNotifEnabled && (download.active || download.completed);
  const hasLiveRingkasanBanner = hasLiveDownload || urgentTask !== null;
  const isLiveRingkasanExpanded = expanded && activeTab === "ringkasan" && hasLiveRingkasanBanner;

  // Keep native Win32 cursor hit-test height in sync with taller panels
  useEffect(() => {
    const nextHeight =
      activeTab === "phone"
        ? 548
        : isLargePanelTab
        ? 412
        : activeTab === "timer"
        ? 386
        : activeTab === "ringkasan" && hasLiveRingkasanBanner
        ? 370
        : 316;
    void setNotchPanelHeight(nextHeight);
    if (activeTab !== "timer") {
      setTimerSettingsOpen(false);
    }
    if (activeTab !== "musik") {
      setMusicSearchOpen(false);
    }
  }, [activeTab, isLargePanelTab, hasLiveRingkasanBanner]);

  // Listen to native Windows Downloads watcher
  useEffect(() => {
    void getDownloadState().then(setDownload).catch(() => {});
    if (!inTauri) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void listenDownloadState((fresh) => {
      if (active) setDownload(fresh);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, [inTauri]);

  // Listen to real WhatsApp Linked Device bridge events (state, messages, incoming message & call alerts)
  useEffect(() => {
    if (!inTauri) return;
    void waGetState().then(setWa).catch(() => {});

    let active = true;
    const unlisteners: Array<() => void> = [];

    void listenWaState((fresh) => {
      if (!active) return;
      setWa(fresh);
      if (fresh.status === "qr" || fresh.chats.length === 0) {
        setWaSelectedJid(null);
      }
    }).then((fn) => {
      if (active) unlisteners.push(fn);
      else fn();
    });

    void listenWaMessages(({ jid, messages }) => {
      if (!active) return;
      setWaMessagesByJid((prev) => ({ ...prev, [jid]: messages }));
    }).then((fn) => {
      if (active) unlisteners.push(fn);
      else fn();
    });

    void listenWaIncomingMessage((msg) => {
      if (!active) return;
      const v = waViewStateRef.current;
      const alreadyViewingChat =
        v.expanded && v.activeTab === "phone" && v.selectedJid === msg.jid;
      if (alreadyViewingChat) {
        void waMarkRead(msg.jid).catch(() => {});
        return;
      }
      if (!v.notifEnabled) return;
      if (msg.isGroup && v.muteGroups) return;
      setPhoneAlert({ kind: "message", data: msg });
      playMessagePing();
    }).then((fn) => {
      if (active) unlisteners.push(fn);
      else fn();
    });

    void listenWaIncomingCall((call) => {
      if (!active) return;
      const v = waViewStateRef.current;
      const isRinging = call.status === "offer" || call.status === "ringing";
      const isEnded =
        call.status === "timeout" ||
        call.status === "reject" ||
        call.status === "accept" ||
        call.status === "terminate";

      if (isEnded) {
        setPhoneAlert((prev) =>
          prev?.kind === "call" && prev.data.callId === call.callId ? null : prev
        );
        return;
      }

      if (isRinging && v.notifEnabled) {
        setPhoneAlert({ kind: "call", data: call });
        playIncomingCallRing();
      }
    }).then((fn) => {
      if (active) unlisteners.push(fn);
      else fn();
    });

    void listenWaError((errMsg) => {
      if (active && errMsg) showToast(errMsg);
    }).then((fn) => {
      if (active) unlisteners.push(fn);
      else fn();
    });

    return () => {
      active = false;
      unlisteners.forEach((fn) => fn());
    };
  }, [inTauri, showToast]);

  // Global reminder chime watcher (fires even when Dynamic Notch is collapsed!)
  useEffect(() => {
    if (!reminderNotifEnabled) return;
    for (const task of workspace.tasks) {
      if (task.done || !task.dueAt) continue;
      const key = `${task.id}:${task.dueAt}`;
      if (task.dueAt <= nowMs && nowMs - task.dueAt < 90_000) {
        if (!chimedRemindersRef.current.has(key)) {
          chimedRemindersRef.current.add(key);
          playFocusDoneChime();
          showToast(`Pengingat: ${parseTaskLiveInfo(task).title}`);
        }
      }
    }
  }, [workspace.tasks, nowMs, reminderNotifEnabled, showToast]);

  // Listen to native Rust 25ms cursor hit-test events in Tauri runtime
  useEffect(() => {
    if (!inTauri) return;
    let active = true;
    const unlisteners: Array<() => void> = [];

    void listenNotchState((nextExpanded) => {
      if (active) setExpanded(nextExpanded);
    }).then((fn) => {
      if (active) unlisteners.push(fn);
      else fn();
    });

    void listenNotchTucked((nextTucked) => {
      if (!active) return;
      setTucked(nextTucked);
      if (nextTucked) {
        setPinned(false);
        setExpanded(false);
      }
    }).then((fn) => {
      if (active) unlisteners.push(fn);
      else fn();
    });

    return () => {
      active = false;
      unlisteners.forEach((fn) => fn());
    };
  }, [inTauri]);

  useEffect(() => {
    void setNotchPinned(pinned);
  }, [pinned]);

  useEffect(() => {
    void setNotchHoverAutoOpen(hoverAutoOpen);
  }, [hoverAutoOpen]);

  useEffect(() => {
    void setNotchAutoHideTop(autoHideTop);
  }, [autoHideTop]);

  useEffect(() => {
    void setAutoShowPopout(autoShowPopout);
  }, [autoShowPopout]);

  // Sync Dynamic Notch palette to selected Theme Preset (or subtle album cover art tint if enabled)
  useEffect(() => {
    const basePalette = getThemePresetPalette(themeId);
    if (!adaptiveTheme || !activeMedia.hasSession) {
      setThemePalette(basePalette);
      return;
    }
    let alive = true;
    void extractAdaptivePalette(activeMedia.thumbnail, 0.96, basePalette).then((pal) => {
      if (alive) setThemePalette(pal);
    });
    return () => {
      alive = false;
    };
  }, [themeId, adaptiveTheme, activeMedia.hasSession, activeMedia.thumbnail]);

  // Real-time Windows SMTC + WASAPI push events (from dedicated Rust MTA worker) + initial snapshot
  const applyMediaUpdate = useCallback((fresh: NowPlayingState) => {
    const nowMs = Date.now();
    setMedia((prev) => ({
      ...fresh,
      volume: nowMs < volumeLockUntilRef.current ? prev.volume : fresh.volume,
      muted: nowMs < volumeLockUntilRef.current ? prev.muted : fresh.muted,
      positionSec: nowMs < seekLockUntilRef.current ? prev.positionSec : fresh.positionSec,
      positionMs: nowMs < seekLockUntilRef.current ? prev.positionMs : fresh.positionMs,
      capturedAtMs: nowMs < seekLockUntilRef.current ? prev.capturedAtMs : fresh.capturedAtMs,
    }));
  }, []);

  const syncMediaFromWindows = useCallback(async () => {
    if (!inTauri) return;
    try {
      const fresh = await getMediaState();
      applyMediaUpdate(fresh);
    } catch {
      // Ignore transient IPC errors
    }
  }, [inTauri, applyMediaUpdate]);

  useEffect(() => {
    void syncMediaFromWindows();
    if (!inTauri) return;
    let active = true;
    let unlisten: (() => void) | undefined;

    void listenMediaState((fresh) => {
      if (active) applyMediaUpdate(fresh);
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, [inTauri, syncMediaFromWindows, applyMediaUpdate]);

  // Smooth local 1s tick ONLY in browser preview mode (in Tauri, SMTC returns exact extrapolated time!)
  useEffect(() => {
    if (inTauri || !media.isPlaying) return;
    const id = window.setInterval(() => {
      setMedia((prev) => {
        if (!prev.isPlaying) return prev;
        const next = prev.positionSec + 1;
        return { ...prev, positionSec: next >= prev.durationSec ? 0 : next };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [inTauri, media.isPlaying]);

  // Real Live Weather loader (Open-Meteo, auto-refreshes every 15 min)
  const refreshWeather = useCallback(
    async (loc: WeatherLocation, notify = false) => {
      setWeatherLoading(true);
      try {
        const live = await fetchLiveWeather(loc);
        setWeather(live);
        if (notify) showToast(`Cuaca ${loc.city} diperbarui`);
      } catch {
        setWeather((prev) => {
          const base = prev.locationId === loc.id ? prev : makeFallbackWeather(loc);
          return {
            ...base,
            isLive: false,
            error: "Gagal memuat cuaca live · periksa koneksi internet",
          };
        });
        if (notify) showToast("Gagal memuat cuaca live");
      } finally {
        setWeatherLoading(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    void refreshWeather(activeLocation, false);
    const id = window.setInterval(() => {
      void refreshWeather(activeLocation, false);
    }, 15 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [activeLocation, refreshWeather]);

  // Hydrate Bluetooth & Workspace
  useEffect(() => {
    void getBluetoothState().then(setBt).catch(() => {});
    void loadWorkspaceData().then((loaded) => {
      setWorkspace(loaded);
    });
  }, []);

  const updateWorkspace = useCallback((updater: (prev: WorkspaceData) => WorkspaceData) => {
    setWorkspace((prev) => {
      const next = updater(prev);
      void saveWorkspaceData(next);
      return next;
    });
  }, []);

  // Live Clock
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    return () => {
      if (browserCloseTimerRef.current) window.clearTimeout(browserCloseTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (volumeWriteTimerRef.current) window.clearTimeout(volumeWriteTimerRef.current);
    };
  }, []);

  // Browser preview hover handlers
  const isTucked = !expanded && (tucked || autoHideTop);

  const handleContainerMouseEnter = () => {
    if (inTauri) return;
    if (browserCloseTimerRef.current) {
      window.clearTimeout(browserCloseTimerRef.current);
      browserCloseTimerRef.current = null;
    }
    // If manually tucked (autoHideTop off), wait for click on the top handle instead of popping open on brush
    if (tucked && !autoHideTop) return;
    if (hoverAutoOpen) setExpanded(true);
  };

  const handleContainerMouseLeave = () => {
    if (inTauri) return;
    if (pinned) return;
    const activeEl = document.activeElement;
    if (activeEl && (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA")) return;

    if (browserCloseTimerRef.current) window.clearTimeout(browserCloseTimerRef.current);
    browserCloseTimerRef.current = window.setTimeout(() => {
      setExpanded(false);
    }, 220);
  };

  const handlePillClick = () => {
    setTucked(false);
    setExpanded(true);
    if (inTauri) {
      void setNotchTucked(false);
      void setNotchExpanded(true);
    }
  };

  const handleCollapseNow = () => {
    setPinned(false);
    setExpanded(false);
    if (inTauri) {
      void setNotchPinned(false);
      void setNotchExpanded(false);
    }
  };

  const handleTuckUp = () => {
    setPinned(false);
    setExpanded(false);
    setTucked(true);
    if (inTauri) {
      void setNotchPinned(false);
      void setNotchExpanded(false);
      void setNotchTucked(true);
    }
  };

  const handleToggleAutoHideTop = () => {
    setAutoHideTop((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("sela_notch_auto_hide_top_v1", next ? "1" : "0");
      } catch {
        // ignore
      }
      if (!next) {
        setTucked(false);
        if (inTauri) void setNotchTucked(false);
      }
      showToast(next ? "Otomatis sembunyi ke atas aktif" : "Otomatis sembunyi ke atas mati");
      return next;
    });
  };

  const handleFocusCapture = (e: React.FocusEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") {
      void setNotchInputLock(true);
    }
  };

  const handleBlurCapture = () => {
    window.setTimeout(() => {
      const tag = document.activeElement?.tagName;
      if (tag !== "INPUT" && tag !== "TEXTAREA") {
        void setNotchInputLock(false);
      }
    }, 40);
  };

  // --- REAL Media & Volume Handlers (routes seamlessly between Built-in YouTube & Windows SMTC) ---

  const handlePlayPause = async () => {
    if (usingBuiltInYt) {
      ytPlayer.togglePlayPause();
      return;
    }
    if (inTauri) {
      if (!media.hasSession) {
        if (ytPlayer.queue.length > 0) {
          ytPlayer.playTrack(ytPlayer.queue[0]);
        } else {
          setActiveTab("musik");
          setMusicSearchOpen(true);
          showToast("Cari lagu YouTube untuk langsung putar");
        }
        return;
      }
      setMedia((prev) => ({ ...prev, isPlaying: !prev.isPlaying }));
      try {
        const fresh = await mediaPlayPause();
        setMedia(fresh);
      } catch {
        void syncMediaFromWindows();
      }
    } else {
      setMedia((prev) => ({ ...prev, isPlaying: !prev.isPlaying }));
    }
  };

  const handleStepTrack = async (dir: 1 | -1) => {
    if (usingBuiltInYt) {
      if (dir === 1) ytPlayer.next();
      else ytPlayer.prev();
      return;
    }
    if (inTauri) {
      if (!media.hasSession) return;
      try {
        const fresh = dir === 1 ? await mediaNextTrack() : await mediaPrevTrack();
        setMedia(fresh);
      } catch {
        void syncMediaFromWindows();
      }
    } else {
      const nextIdx = (previewTrackIdx + dir + PREVIEW_TRACKS.length) % PREVIEW_TRACKS.length;
      setPreviewTrackIdx(nextIdx);
      const t = PREVIEW_TRACKS[nextIdx];
      setMedia((prev) => ({
        ...prev,
        hasSession: true,
        title: t.title,
        artist: t.artist,
        album: t.album,
        durationSec: t.durationSec,
        positionSec: 0,
        isPlaying: true,
      }));
    }
  };

  const handleVolumeChange = (val: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(val)));
    volumeLockUntilRef.current = Date.now() + 550;
    setMedia((prev) => ({
      ...prev,
      volume: clamped,
      muted: clamped === 0 ? true : false,
    }));

    if (!inTauri) return;
    if (volumeWriteTimerRef.current) window.clearTimeout(volumeWriteTimerRef.current);
    volumeWriteTimerRef.current = window.setTimeout(() => {
      void mediaSetVolume(clamped).catch(() => {});
    }, 28);
  };

  const handleToggleMute = async () => {
    const nextMuted = !media.muted;
    volumeLockUntilRef.current = Date.now() + 600;
    setMedia((prev) => ({ ...prev, muted: nextMuted }));

    if (inTauri) {
      try {
        const fresh = await mediaSetMute(nextMuted);
        setMedia(fresh);
      } catch {
        void syncMediaFromWindows();
      }
    }
  };

  const handleSeek = (sec: number) => {
    if (usingBuiltInYt) {
      ytPlayer.seek(sec);
      return;
    }
    if (!media.hasSession || media.durationSec <= 0) return;
    seekLockUntilRef.current = Date.now() + 1300;
    setMedia((prev) => ({
      ...prev,
      positionSec: sec,
      positionMs: sec * 1000,
      capturedAtMs: prev.isPlaying ? Date.now() : 0,
    }));
    if (inTauri) {
      void mediaSeek(sec)
        .then((fresh) => setMedia(fresh))
        .catch(() => {});
    }
  };

  const handleToggleShuffle = async () => {
    if (usingBuiltInYt) {
      ytPlayer.toggleShuffle();
      return;
    }
    if (!media.hasSession) return;
    const next = !media.shuffle;
    setMedia((prev) => ({ ...prev, shuffle: next }));
    if (inTauri) {
      try {
        applyMediaUpdate(await mediaSetShuffle(next));
      } catch {
        void syncMediaFromWindows();
      }
    }
  };

  const handleCycleRepeat = async () => {
    if (usingBuiltInYt) {
      ytPlayer.cycleRepeat();
      return;
    }
    if (!media.hasSession) return;
    const next =
      media.repeatMode === "none"
        ? "list"
        : media.repeatMode === "list"
        ? "track"
        : "none";
    setMedia((prev) => ({ ...prev, repeatMode: next }));
    if (inTauri) {
      try {
        applyMediaUpdate(await mediaSetRepeat(next));
      } catch {
        void syncMediaFromWindows();
      }
    }
  };

  // --- Bluetooth / Workspace / Focus Handlers ---

  const handleBtPower = async () => {
    const next = !bt.enabled;
    if (inTauri) {
      setBt(await toggleBluetoothPower(next));
    } else {
      setBt((prev) => ({
        ...prev,
        enabled: next,
        devices: prev.devices.map((d, i) => ({
          ...d,
          connected: next ? i === 0 || d.connected : false,
        })),
      }));
    }
  };

  const handleBtDevice = async (id: string) => {
    if (!bt.enabled) return;
    if (inTauri) {
      setBt(await toggleBluetoothDevice(id));
    } else {
      setBt((prev) => ({
        ...prev,
        devices: prev.devices.map((d) =>
          d.id === id ? { ...d, connected: !d.connected } : d
        ),
      }));
    }
  };

  const toggleFocus = () => {
    timer.onToggleFocus();
  };

  const handleSelectWeatherLocation = useCallback(
    (loc: WeatherLocation) => {
      setActiveLocation(loc);
      saveActiveLocation(loc);
      setWeather(makeFallbackWeather(loc));
      setSavedLocations((prev) => {
        const exists = prev.some(
          (item) =>
            item.id === loc.id ||
            (item.city.toLowerCase() === loc.city.toLowerCase() &&
              Math.abs(item.lat - loc.lat) < 0.25 &&
              Math.abs(item.lon - loc.lon) < 0.25)
        );
        const next = exists ? prev : [loc, ...prev].slice(0, 6);
        saveSavedLocations(next);
        return next;
      });
    },
    []
  );

  const handleRemoveSavedLocation = useCallback(
    (id: string) => {
      setSavedLocations((prev) => {
        if (prev.length <= 1) return prev;
        const next = prev.filter((item) => item.id !== id);
        saveSavedLocations(next);
        if (activeLocation.id === id && next[0]) {
          setActiveLocation(next[0]);
          saveActiveLocation(next[0]);
          setWeather(makeFallbackWeather(next[0]));
        }
        return next;
      });
    },
    [activeLocation.id]
  );

  const handleDetectWeatherLocation = useCallback(async () => {
    setDetectingLocation(true);
    try {
      const detected = await detectCurrentLocation();
      handleSelectWeatherLocation(detected);
      showToast(`Lokasi terdeteksi: ${detected.city}`);
    } catch {
      showToast("Gagal mendeteksi lokasi otomatis");
    } finally {
      setDetectingLocation(false);
    }
  }, [handleSelectWeatherLocation, showToast]);

  const handleToggleTempUnit = useCallback(() => {
    setTempUnit((prev) => {
      const next: TempUnit = prev === "C" ? "F" : "C";
      saveTempUnit(next);
      return next;
    });
  }, []);

  // --- WhatsApp Linked Device & Floating Notification Handlers ---

  const handleToggleWaNotif = useCallback(() => {
    setWaNotifEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("orbit_notch_wa_notif_v1", next ? "1" : "0");
      } catch {
        // ignore
      }
      showToast(next ? "Notifikasi WhatsApp aktif" : "Notifikasi WhatsApp dimatikan");
      return next;
    });
  }, [showToast]);

  const handleToggleWaMuteGroups = useCallback(() => {
    setWaMuteGroups((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("orbit_notch_wa_mute_groups_v1", next ? "1" : "0");
      } catch {
        // ignore
      }
      showToast(next ? "Semua notif grup dibisukan" : "Notif grup ikut setting WA");
      return next;
    });
  }, [showToast]);

  const handleWaSetMute = useCallback(
    (jid: string, muted: boolean, chatName?: string) => {
      setWa((prev) => {
        const chats = prev.chats.map((c) =>
          c.jid === jid ? { ...c, muted } : c
        );
        return {
          ...prev,
          chats,
          unreadTotal: chats.reduce(
            (sum, c) => sum + (c.muted || c.archived ? 0 : c.unreadCount),
            0
          ),
        };
      });
      if (inTauri) {
        void waSetMute(jid, muted).catch(() => {
          showToast("Gagal sinkron mute ke WhatsApp");
        });
      }
      const label = chatName || "Chat";
      showToast(muted ? `${label} dibisukan (sinkron WA)` : `Notif ${label} diaktifkan`);
    },
    [inTauri, showToast]
  );

  const handleWaSyncMutes = useCallback(() => {
    if (inTauri) {
      void waSyncMutes().catch(() => {});
    }
    showToast("Menyinkronkan daftar mute dari WhatsApp...");
  }, [inTauri, showToast]);

  const handleWaConnect = useCallback(async () => {
    if (!inTauri) {
      showToast("Gunakan mode desktop Tauri untuk QR WhatsApp asli");
      return;
    }
    try {
      setWa((prev) => ({ ...prev, status: "connecting", error: null }));
      const next = await waConnect();
      setWa(next);
    } catch (e) {
      const msg = typeof e === "string" ? e : "Gagal memulai koneksi WhatsApp";
      setWa((prev) => ({ ...prev, status: "disconnected", error: msg }));
      showToast(msg);
    }
  }, [inTauri, showToast]);

  const handleWaDisconnect = useCallback(
    async (logout: boolean) => {
      setWaSelectedJid(null);
      setPhoneAlert(null);
      if (!inTauri) {
        setWa(DEFAULT_WHATSAPP_STATE);
        setWaMessagesByJid({});
        return;
      }
      try {
        const next = await waDisconnect(logout);
        setWa(next);
        if (logout) {
          setWaMessagesByJid({});
          showToast("Perangkat WhatsApp diputuskan");
        }
      } catch {
        showToast("Gagal memutuskan WhatsApp");
      }
    },
    [inTauri, showToast]
  );

  const handleWaMarkRead = useCallback(
    (jid: string) => {
      setWa((prev) => {
        const chats = prev.chats.map((c) =>
          c.jid === jid ? { ...c, unreadCount: 0 } : c
        );
        return {
          ...prev,
          chats,
          unreadTotal: chats.reduce((sum, c) => sum + c.unreadCount, 0),
        };
      });
      if (inTauri) {
        void waMarkRead(jid).catch(() => {});
      }
    },
    [inTauri]
  );

  const handleWaSelectChat = useCallback(
    (jid: string | null) => {
      setWaSelectedJid(jid);
      if (!jid) return;
      handleWaMarkRead(jid);
      if (inTauri) {
        void waGetMessages(jid)
          .then((msgs) => {
            if (msgs.length > 0) {
              setWaMessagesByJid((prev) => ({ ...prev, [jid]: msgs }));
            }
          })
          .catch(() => {});
      }
    },
    [inTauri, handleWaMarkRead]
  );

  const handleWaSendMessage = useCallback(
    (jid: string, text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const nowTs = Date.now();
      const optimistic: WhatsappMessage = {
        id: `opt-${nowTs}-${Math.random().toString(36).slice(2, 5)}`,
        jid,
        fromMe: true,
        senderName: "Anda",
        text: trimmed,
        timestamp: nowTs,
        status: "sending",
      };
      setWaMessagesByJid((prev) => ({
        ...prev,
        [jid]: [...(prev[jid] ?? []), optimistic],
      }));
      setWa((prev) => ({
        ...prev,
        chats: prev.chats
          .map((c) =>
            c.jid === jid
              ? {
                  ...c,
                  lastMessage: trimmed,
                  lastTimestamp: nowTs,
                  lastFromMe: true,
                  unreadCount: 0,
                }
              : c
          )
          .sort((a, b) => b.lastTimestamp - a.lastTimestamp),
      }));

      if (inTauri) {
        void waSendMessage(jid, trimmed).catch(() => {
          showToast("Gagal mengirim pesan WhatsApp");
        });
      }
    },
    [inTauri, showToast]
  );

  const handleReplyFromAlert = useCallback(
    (msg: WhatsappIncomingMessage) => {
      setPhoneAlert(null);
      // Ensure chat entry exists immediately in local state even before next bridge state tick
      setWa((prev) => {
        if (prev.chats.some((c) => c.jid === msg.jid)) return prev;
        return {
          ...prev,
          chats: [
            {
              jid: msg.jid,
              name: msg.isGroup ? msg.chatName : msg.senderName,
              isGroup: msg.isGroup,
              unreadCount: 0,
              lastMessage: msg.text,
              lastTimestamp: msg.timestamp,
              lastFromMe: false,
              avatarUrl: msg.avatarUrl,
            },
            ...prev.chats,
          ],
        };
      });
      setActiveTab("phone");
      handleWaSelectChat(msg.jid);
      setWaReplyFocusNonce((n) => n + 1);
      setExpanded(true);
      if (inTauri) void setNotchExpanded(true);
    },
    [handleWaSelectChat, inTauri]
  );

  const handleMarkReadFromAlert = useCallback(
    (msg: WhatsappIncomingMessage) => {
      handleWaMarkRead(msg.jid);
      setPhoneAlert(null);
    },
    [handleWaMarkRead]
  );

  const handleMuteFromAlert = useCallback(
    (msg: WhatsappIncomingMessage) => {
      handleWaSetMute(msg.jid, true, msg.isGroup ? msg.chatName : msg.senderName);
      setPhoneAlert(null);
    },
    [handleWaSetMute]
  );

  const handleOpenCallFromAlert = useCallback(
    (_call: WhatsappIncomingCall) => {
      setPhoneAlert(null);
      if (inTauri) {
        void waOpenDesktop().catch(() => {
          void openExternalUrl("https://web.whatsapp.com");
        });
      } else {
        showToast("Membuka WhatsApp Desktop");
      }
    },
    [inTauri, showToast]
  );

  const handleRejectCallFromAlert = useCallback(
    (call: WhatsappIncomingCall) => {
      setPhoneAlert(null);
      if (inTauri) {
        void waRejectCall(call.callId, call.rawFrom).catch(() => {});
      }
      showToast(`Panggilan dari ${call.callerName} ditolak`);
    },
    [inTauri, showToast]
  );

  const handleAlertHeightChange = useCallback((height: number) => {
    void setNotchAlertHeight(height);
  }, []);

  // Browser-preview-only simulation helper (hidden in Tauri desktop app)
  const handleSimulateWaPreview = useCallback(
    (kind: "connect" | "message" | "call") => {
      if (inTauri) return;
      const nowTs = Date.now();
      if (kind === "connect") {
        const anaJid = "628120000111@s.whatsapp.net";
        const mayaJid = "628120000222@s.whatsapp.net";
        setWa({
          status: "connected",
          accountName: "iPhone Terhubung",
          phoneNumber: "+62 812-3456-7890",
          qrDataUrl: null,
          unreadTotal: 1,
          error: null,
          chats: [
            {
              jid: anaJid,
              name: "Ana Soto",
              isGroup: false,
              unreadCount: 1,
              lastMessage: "Jadi ketemu jam enam? Aku bisa bawa board game sama camilan.",
              lastTimestamp: nowTs - 120_000,
              lastFromMe: false,
              avatarUrl: null,
            },
            {
              jid: mayaJid,
              name: "Maya Patel",
              isGroup: false,
              unreadCount: 0,
              lastMessage: "Oke sip, sampai ketemu nanti!",
              lastTimestamp: nowTs - 3_600_000,
              lastFromMe: true,
              avatarUrl: null,
            },
          ],
        });
        setWaMessagesByJid({
          [anaJid]: [
            {
              id: "demo-1",
              jid: anaJid,
              fromMe: false,
              senderName: "Ana Soto",
              text: "Makan malam kemarin seru banget, makasih ya!",
              timestamp: nowTs - 86_400_000,
              status: "received",
            },
            {
              id: "demo-2",
              jid: anaJid,
              fromMe: true,
              senderName: "Anda",
              text: "Sama-sama!",
              timestamp: nowTs - 86_100_000,
              status: "sent",
            },
            {
              id: "demo-3",
              jid: anaJid,
              fromMe: false,
              senderName: "Ana Soto",
              text: "Jadi ketemu jam enam? Aku bisa bawa board game sama camilan.",
              timestamp: nowTs - 120_000,
              status: "received",
            },
          ],
          [mayaJid]: [
            {
              id: "demo-4",
              jid: mayaJid,
              fromMe: true,
              senderName: "Anda",
              text: "Oke sip, sampai ketemu nanti!",
              timestamp: nowTs - 3_600_000,
              status: "sent",
            },
          ],
        });
        return;
      }

      if (kind === "message") {
        const mayaJid = "628120000222@s.whatsapp.net";
        const incoming: WhatsappIncomingMessage = {
          id: `demo-inc-${nowTs}`,
          jid: mayaJid,
          senderName: "Maya Patel",
          chatName: "Maya Patel",
          isGroup: false,
          avatarUrl: null,
          text: "Aku telat 10 menit ya, tolong simpenin kursi!",
          timestamp: nowTs,
        };
        setWaMessagesByJid((prev) => ({
          ...prev,
          [mayaJid]: [
            ...(prev[mayaJid] ?? []),
            {
              id: incoming.id,
              jid: mayaJid,
              fromMe: false,
              senderName: incoming.senderName,
              text: incoming.text,
              timestamp: nowTs,
              status: "received",
            },
          ],
        }));
        setPhoneAlert({ kind: "message", data: incoming });
        playMessagePing();
        return;
      }

      if (kind === "call") {
        setPhoneAlert({
          kind: "call",
          data: {
            callId: `demo-call-${nowTs}`,
            jid: "628120000111@s.whatsapp.net",
            rawFrom: "628120000111@s.whatsapp.net",
            callerName: "Ana Soto",
            avatarUrl: null,
            isVideo: false,
            isGroup: false,
            status: "offer",
            timestamp: nowTs,
          },
        });
        playIncomingCallRing();
      }
    },
    [inTauri]
  );

  const progressPct =
    activeMedia.durationSec > 0
      ? Math.min(100, (activeMedia.positionSec / activeMedia.durationSec) * 100)
      : 0;
  const displayedVolume = media.muted ? 0 : media.volume;
  const pillClockLabel = timer.snapshot.focusRunning
    ? formatCountdownMs(timer.focusRemainingMs)
    : timer.snapshot.countdownRunning
    ? formatCountdownMs(timer.countdownRemainingMs)
    : timer.snapshot.stopwatchRunning
    ? formatStopwatchParts(timer.stopwatchElapsedMs).main
    : formatClockId(now);
  const isPhoneExpanded = expanded && activeTab === "phone";
  const isTallExpanded = expanded && activeTab === "timer";
  const isWorkspaceExpanded = expanded && isLargePanelTab && !isPhoneExpanded;
  const openTasksCount = workspace.tasks.filter((t) => !t.done).length;

  const waHasActionableUnread = wa.chats.some(
    (c) => c.unreadCount > 0 && !c.muted && !c.archived && !(waMuteGroups && c.isGroup)
  );

  const dockItems: { id: DockTab; label: string; icon: typeof LayoutGrid; badgeDot?: boolean }[] = [
    { id: "ringkasan", label: "Ringkasan", icon: LayoutGrid },
    { id: "musik", label: "Musik", icon: Music },
    { id: "timer", label: "Timer", icon: Timer, badgeDot: timer.anyRunning },
    { id: "tugas", label: "Catatan & Tugas", icon: CheckCircle2, badgeDot: openTasksCount > 0 },
    { id: "sistem", label: "Sistem", icon: Activity },
    { id: "phone", label: "WhatsApp", icon: Smartphone, badgeDot: waHasActionableUnread },
    { id: "bluetooth", label: "Bluetooth", icon: Bluetooth },
    { id: "kalkulator", label: "Kalkulator", icon: Calculator },
    { id: "cuaca", label: "Cuaca", icon: CloudSun },
  ];

  const notchThemeVars = {
    "--t-top": themePalette.surfaceTop,
    "--t-mid": themePalette.surfaceMid,
    "--t-bottom": themePalette.surfaceBottom,
    "--t-top-glass": themePalette.surfaceTopGlass,
    "--t-mid-glass": themePalette.surfaceMidGlass,
    "--t-bottom-glass": themePalette.surfaceBottomGlass,
    "--t-dock": themePalette.dockBg,
    "--t-glow": themePalette.glow,
    "--t-rim": themePalette.rim,
    "--t-rim-top": themePalette.rimTop,
    "--t-accent": themePalette.accent,
    "--t-accent-deep": themePalette.accentDeep,
    "--t-accent-soft": themePalette.accentSoft,
    "--t-accent-bg": themePalette.accentBg,
    "--t-accent-ring": themePalette.accentRing,
    "--t-accent-text": themePalette.accentText,
  } as React.CSSProperties;

  const hasTuckActivity =
    (activeMedia.hasSession && activeMedia.isPlaying) ||
    timer.anyRunning ||
    hasLiveDownload ||
    urgentTask !== null ||
    waHasActionableUnread;

  return (
    <div
      style={notchThemeVars}
      className={`flex w-full flex-col items-center bg-transparent transition-[padding] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        isTucked ? "pt-0" : "pt-[14px]"
      }`}
    >
      {/* Persistent hidden YouTube Audio host (keeps playing across tab switches & collapsed pill!) */}
      {ytPlayer.iframeSrc && (
        <iframe
          ref={ytPlayer.iframeRef}
          key={`${ytPlayer.currentTrack?.videoId}-${ytPlayer.playNonce}`}
          title="Sela Notch YouTube Audio"
          src={ytPlayer.iframeSrc}
          allow="autoplay; encrypted-media"
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={() => {
            const win = ytPlayer.iframeRef.current?.contentWindow;
            if (win) {
              win.postMessage(
                JSON.stringify({
                  event: "listening",
                  id: ytPlayer.widgetId,
                  channel: "widget",
                }),
                "*"
              );
            }
          }}
          aria-hidden="true"
          tabIndex={-1}
          className="pointer-events-none fixed right-0 bottom-0 -z-10 h-[112px] w-[200px] border-0 opacity-[0.001]"
        />
      )}

      {/* Single persistent morphing Floating Dynamic Island capsule */}
      <div
        onMouseEnter={handleContainerMouseEnter}
        onMouseLeave={handleContainerMouseLeave}
        onFocusCapture={handleFocusCapture}
        onBlurCapture={handleBlurCapture}
        className={`notch-morph ${
          expanded
            ? `${
                isPhoneExpanded
                  ? "notch-morph--expanded notch-morph--expanded-phone"
                  : isWorkspaceExpanded
                  ? "notch-morph--expanded notch-morph--expanded-workspace"
                  : isTallExpanded
                  ? "notch-morph--expanded notch-morph--expanded-tall"
                  : isLiveRingkasanExpanded
                  ? "notch-morph--expanded notch-morph--expanded-live"
                  : "notch-morph--expanded"
              }${glassMode ? " notch-morph--expanded-glass" : ""}`
            : isTucked
            ? "notch-morph--tucked"
            : "notch-morph--collapsed"
        }`}
      >
        {/* Ultra-slim Top-Bezel Grab Handle when tucked upward */}
        {isTucked && (
          <button
            type="button"
            onClick={handlePillClick}
            title="Klik untuk memunculkan Sela Notch"
            aria-label="Munculkan Sela Notch"
            className="relative z-[4] flex h-full w-full cursor-pointer items-center justify-center bg-transparent"
          >
            <span
              style={
                hasTuckActivity
                  ? {
                      backgroundColor: "var(--t-accent-soft)",
                      boxShadow: "0 0 8px var(--t-accent)",
                    }
                  : undefined
              }
              className={`notch-tuck-idle h-[2.5px] w-9 rounded-full ${
                hasTuckActivity ? "animate-pulse" : "bg-white/35"
              }`}
            />
            <span className="notch-tuck-hover pointer-events-none absolute inset-0 flex items-center justify-center gap-1 text-[10px] font-semibold tracking-[0.02em] text-white/90">
              <ChevronDown className="h-3 w-3 text-[var(--t-accent-soft)]" />
              <span>Sela Notch</span>
            </span>
          </button>
        )}

        {/* Collapsed Floating Capsule Content — Live Activity (Download / Task Reminder) or Media + Clock */}
        <div
          role="button"
          onClick={handlePillClick}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") handlePillClick();
          }}
          aria-label="Buka Ringkasan Notch"
          tabIndex={expanded || isTucked ? -1 : 0}
          className={`notch-pill-layer cursor-pointer ${
            expanded || isTucked ? "notch-pill-layer--hidden" : "notch-pill-layer--visible"
          }`}
        >
          {hasLiveDownload ? (
            /* Live Activity 1: Active / Completed Download Pill */
            <div
              onClick={(e) => {
                if (download.completed) {
                  e.stopPropagation();
                  void openDownloadsFolder(download.filePath);
                }
              }}
              title={
                download.completed
                  ? `Selesai: ${download.filename} · Klik untuk buka folder`
                  : `${download.filename}${
                      download.speedBps > 0 ? ` · ${formatSpeedCompact(download.speedBps)}` : ""
                    }${
                      download.totalBytes
                        ? ` · ${formatBytesCompact(download.receivedBytes)} / ${formatBytesCompact(
                            download.totalBytes
                          )}`
                        : ""
                    }`
              }
              className="flex w-full items-center justify-between gap-3"
            >
              <div className="flex min-w-0 items-center gap-2">
                {download.completed ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" />
                ) : (
                  <Download className="h-4 w-4 shrink-0 text-[var(--t-accent-soft)]" />
                )}
                <span
                  style={!download.completed ? { color: "var(--t-accent-soft)" } : undefined}
                  className={`truncate text-[12.5px] font-bold tracking-[-0.01em] tabular-nums ${
                    download.completed ? "text-emerald-200" : ""
                  }`}
                >
                  {download.completed
                    ? `Selesai · ${download.filename}`
                    : download.percent !== null
                    ? `Download ${download.percent}%`
                    : `Download ${formatBytesCompact(download.receivedBytes)}`}
                </span>
              </div>

              <div className="h-[6px] w-[96px] shrink-0 overflow-hidden rounded-full bg-white/[0.14]">
                {download.completed ? (
                  <div className="h-full w-full rounded-full bg-emerald-400" />
                ) : download.percent !== null ? (
                  <div
                    className="h-full rounded-full transition-[width] duration-300 ease-out"
                    style={{
                      width: `${Math.max(4, download.percent)}%`,
                      background:
                        "linear-gradient(to right, var(--t-accent-deep), var(--t-accent), var(--t-accent-soft))",
                    }}
                  />
                ) : (
                  <div
                    className="timer-sw-sweep h-full w-1/3 rounded-full"
                    style={{
                      background:
                        "linear-gradient(to right, var(--t-accent-deep), var(--t-accent), var(--t-accent-soft))",
                    }}
                  />
                )}
              </div>
            </div>
          ) : urgentTask ? (
            /* Live Activity 2: Upcoming / Due Task Reminder Pill */
            (() => {
              const info = parseTaskLiveInfo(urgentTask);
              const diffMs = (urgentTask.dueAt ?? nowMs) - nowMs;
              const isOverdue = diffMs <= 0;
              return (
                <div className="flex w-full items-center justify-between gap-2">
                  <div
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveTab("tugas");
                      setWorkspaceSubTab("tasks");
                      handlePillClick();
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2"
                  >
                    {isOverdue ? (
                      <BellRing className="h-3.5 w-3.5 shrink-0 animate-pulse text-[var(--t-accent-soft)]" />
                    ) : (
                      <CalendarClock className="h-3.5 w-3.5 shrink-0 text-[var(--t-accent-soft)]" />
                    )}
                    <span
                      className={`truncate text-[12px] font-semibold tracking-[-0.01em] text-white/95 ${
                        privacyMode ? "blur-[4px]" : ""
                      }`}
                    >
                      {info.title}
                    </span>
                    <span
                      style={{ color: "var(--t-accent-soft)" }}
                      className="shrink-0 text-[11.5px] font-bold tabular-nums"
                    >
                      {isOverdue
                        ? formatReminderCountdown(diffMs)
                        : `dlm ${formatReminderCountdown(diffMs)}`}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {info.url ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void openExternalUrl(info.url as string);
                        }}
                        style={{
                          background:
                            "linear-gradient(135deg, var(--t-accent) 0%, var(--t-accent-deep) 100%)",
                        }}
                        className="flex h-[24px] items-center gap-1 rounded-full px-2.5 text-[11px] font-bold text-white shadow-[0_2px_10px_var(--t-glow)] transition-all hover:brightness-110 active:scale-95"
                      >
                        {info.isMeeting ? (
                          <Video className="h-3 w-3" />
                        ) : (
                          <ExternalLink className="h-2.5 w-2.5" />
                        )}
                        <span>{info.isMeeting ? "Gabung" : "Buka"}</span>
                      </button>
                    ) : isOverdue ? (
                      <>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const snoozedDue = Date.now() + 10 * 60_000;
                            updateWorkspace((prev) => ({
                              ...prev,
                              tasks: prev.tasks.map((t) =>
                                t.id === urgentTask.id ? { ...t, dueAt: snoozedDue } : t
                              ),
                            }));
                            showToast("Pengingat ditunda +10 mnt");
                          }}
                          className="h-[24px] rounded-full border border-white/15 bg-white/10 px-2 text-[10px] font-semibold text-white/90 hover:bg-white/18 active:scale-95"
                        >
                          +10m
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            updateWorkspace((prev) => ({
                              ...prev,
                              tasks: prev.tasks.map((t) =>
                                t.id === urgentTask.id ? { ...t, done: true } : t
                              ),
                            }));
                            showToast("Tugas selesai");
                          }}
                          aria-label="Tandai tugas selesai"
                          style={{
                            background:
                              "linear-gradient(135deg, var(--t-accent) 0%, var(--t-accent-deep) 100%)",
                          }}
                          className="grid h-[24px] w-[24px] place-items-center rounded-full text-white hover:brightness-110 active:scale-95"
                        >
                          <Check className="h-3 w-3 stroke-[3]" />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          updateWorkspace((prev) => ({
                            ...prev,
                            tasks: prev.tasks.map((t) =>
                              t.id === urgentTask.id ? { ...t, done: true } : t
                            ),
                          }));
                          showToast("Tugas selesai");
                        }}
                        style={{
                          background:
                            "linear-gradient(135deg, var(--t-accent) 0%, var(--t-accent-deep) 100%)",
                        }}
                        className="flex h-[24px] items-center gap-1 rounded-full px-2.5 text-[10.5px] font-bold text-white shadow-[0_2px_10px_var(--t-glow)] transition-all hover:brightness-110 active:scale-95"
                      >
                        <Check className="h-3 w-3 stroke-[3]" />
                        <span>Selesai</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })()
          ) : (
            /* Default Collapsed Capsule: Now Playing / Weather + Equalizer + Clock / Timer */
            <>
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {activeMedia.hasSession && activeMedia.thumbnail ? (
                  <img
                    src={activeMedia.thumbnail}
                    alt=""
                    draggable={false}
                    className="h-5 w-5 shrink-0 rounded-full object-cover ring-1 ring-white/20"
                  />
                ) : (
                  <Music2 className="h-3.5 w-3.5 shrink-0 text-[var(--t-accent-soft)]" />
                )}
                <span
                  className={`truncate text-[12px] font-semibold tracking-[-0.01em] text-white/92 ${
                    privacyMode ? "blur-[4px]" : ""
                  }`}
                >
                  {activeMedia.hasSession ? (
                    <>
                      {activeMedia.title}
                      {activeMedia.artist && activeMedia.artist !== activeMedia.title && (
                        <>
                          <span className="mx-1 text-white/45">-</span>
                          <span className="font-medium text-white/75">{activeMedia.artist}</span>
                        </>
                      )}
                    </>
                  ) : (
                    <span className="font-medium text-white/65">
                      {weather.city} {formatTempValue(weather.temp, tempUnit)}° · {weather.condition}
                    </span>
                  )}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-2.5">
                {activeMedia.hasSession && <EqualizerBars active={activeMedia.isPlaying} compact />}

                <span
                  onClick={(e) => {
                    if (timer.anyRunning) {
                      e.stopPropagation();
                      setActiveTab("timer");
                      handlePillClick();
                    }
                  }}
                  title={timer.anyRunning ? "Klik untuk buka Timer" : undefined}
                  className="flex items-center gap-1.5 text-[12px] font-semibold text-white/92 tabular-nums"
                >
                  {timer.anyRunning ? (
                    <span
                      style={{ backgroundColor: "var(--t-accent-soft)" }}
                      className="h-2 w-2 animate-pulse rounded-full"
                    />
                  ) : (
                    <Clock className="h-3.5 w-3.5 text-[var(--t-accent-soft)]" />
                  )}
                  {pillClockLabel}
                </span>
              </div>
            </>
          )}
        </div>

        {/* Expanded Panel Content */}
        <section
          aria-hidden={!expanded}
          className={`notch-expanded-layer flex flex-col ${
            expanded ? "notch-expanded-layer--visible" : "notch-expanded-layer--hidden"
          }`}
        >
          {/* Top Header */}
          <header className="mb-2.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h1 className="text-[13.5px] font-semibold tracking-[-0.012em] text-white/95">
                {TAB_TITLES[activeTab]}
              </h1>
              {isWorkspaceDockTab && !toast && (
                <span className="text-[11px] font-medium text-white/50 tabular-nums">
                  {openTasksCount} tugas aktif
                </span>
              )}
              {activeTab === "sistem" && !toast && (
                <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.07] px-2 py-0.5 text-[10px] font-medium text-white/65">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                  Live
                </span>
              )}
              {activeTab === "phone" && !toast && (
                wa.status === "connected" ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.07] px-2 py-0.5 text-[10px] font-medium text-white/70">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    Terhubung
                  </span>
                ) : wa.chats.length > 0 && wa.status !== "qr" ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
                    Offline
                  </span>
                ) : null
              )}
              {toast && (
                <span
                  style={{
                    backgroundColor: "var(--t-accent-bg)",
                    color: "var(--t-accent-text)",
                    boxShadow: "inset 0 0 0 1px var(--t-accent-ring)",
                  }}
                  className="notch-tab-enter inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                >
                  <span>{toast.message}</span>
                  {toast.onUndo && (
                    <button
                      type="button"
                      onClick={() => {
                        toast.onUndo?.();
                        setToast(null);
                      }}
                      className="rounded-full bg-white/18 px-1.5 py-px text-[10px] font-bold text-white transition-colors hover:bg-white/28"
                    >
                      {toast.undoLabel ?? "Urungkan"}
                    </button>
                  )}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1">
              {activeTab === "timer" ? (
                <button
                  type="button"
                  onClick={() => setTimerSettingsOpen((v) => !v)}
                  title="Pengaturan Timer"
                  aria-label="Pengaturan Timer"
                  aria-pressed={timerSettingsOpen}
                  style={
                    timerSettingsOpen
                      ? { backgroundColor: "var(--t-accent-bg)", color: "var(--t-accent-text)" }
                      : undefined
                  }
                  className={`grid h-6 w-6 place-items-center rounded-md transition-all active:scale-90 ${
                    timerSettingsOpen ? "" : "text-white/60 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  <Settings className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setPrivacyMode((v) => !v)}
                  title={privacyMode ? "Matikan mode privasi" : "Mode privasi"}
                  aria-label="Mode privasi"
                  style={
                    privacyMode
                      ? { backgroundColor: "var(--t-accent-bg)", color: "var(--t-accent-text)" }
                      : undefined
                  }
                  className={`grid h-6 w-6 place-items-center rounded-md transition-all active:scale-90 ${
                    privacyMode ? "" : "text-white/60 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  {privacyMode ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const next = !pinned;
                  setPinned(next);
                  showToast(next ? "Disematkan" : "Semat dilepas");
                }}
                title={pinned ? "Lepas sematan" : "Sematkan agar tetap terbuka"}
                aria-label="Sematkan notch"
                aria-pressed={pinned}
                style={
                  pinned
                    ? {
                        backgroundColor: "var(--t-accent-bg)",
                        color: "var(--t-accent-text)",
                        boxShadow: "inset 0 0 0 1px var(--t-accent-ring)",
                      }
                    : undefined
                }
                className={`grid h-6 w-6 place-items-center rounded-md transition-all active:scale-90 ${
                  pinned ? "" : "text-white/60 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Pin className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={handleTuckUp}
                title="Sembunyikan ke tepi atas layar"
                aria-label="Sembunyikan ke atas"
                className="grid h-6 w-6 place-items-center rounded-md text-white/60 transition-all hover:bg-white/10 hover:text-white active:scale-90"
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
            </div>
          </header>

          {/* Animated Tab Content Area */}
          <div key={activeTab} className="notch-tab-enter min-h-[182px]">
            {/* 1. RINGKASAN (Live Clock + Live Weather + Real SMTC Music + Focus + Real WASAPI Volume) */}
            {activeTab === "ringkasan" && (
              <div className="flex flex-col gap-2.5">
                {/* Clock + Live Weather Hero */}
                <div className="flex items-start justify-between px-0.5 pt-0.5 pb-1">
                  <div>
                    <div className="text-[38px] leading-none font-bold tracking-[-0.035em] text-white tabular-nums">
                      {formatClockId(now)}
                    </div>
                    <div className="mt-1.5 text-[11.5px] font-medium text-white/55">
                      {formatDateId(now)}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab("cuaca")}
                    className="group text-right transition-transform active:scale-95"
                  >
                    <div className="flex items-center justify-end gap-1.5">
                      <WeatherGlyph
                        kind={weather.icon}
                        className="h-6 w-6 transition-transform duration-200 group-hover:scale-110"
                      />
                      <span className="text-[27px] leading-none font-bold tracking-[-0.02em] text-white tabular-nums">
                        {formatTempValue(weather.temp, tempUnit)}°
                      </span>
                    </div>
                    <div className="mt-1.5 text-[11.5px] font-medium text-white/55 transition-colors group-hover:text-white/85">
                      {weather.city} · {weather.condition}
                    </div>
                  </button>
                </div>

                {/* Live Activity Banner inside Ringkasan (Active Download or Upcoming Task Reminder) */}
                {hasLiveDownload ? (
                  <div
                    style={{
                      borderColor: download.completed
                        ? "rgba(52, 211, 153, 0.4)"
                        : "var(--t-accent-ring)",
                      backgroundColor: download.completed
                        ? "rgba(16, 185, 129, 0.16)"
                        : "var(--t-accent-bg)",
                    }}
                    className="flex flex-col gap-1.5 rounded-[13px] border px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        {download.completed ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                        ) : (
                          <Download className="h-3.5 w-3.5 shrink-0 text-[var(--t-accent-soft)]" />
                        )}
                        <span className="truncate text-[11.5px] font-semibold text-white">
                          {download.completed
                            ? `Unduhan selesai · ${download.filename}`
                            : `${download.filename}`}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <span className="text-[11px] font-bold text-white/90 tabular-nums">
                          {download.completed
                            ? "100%"
                            : download.percent !== null
                            ? `${download.percent}%`
                            : formatBytesCompact(download.receivedBytes)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void openDownloadsFolder(download.filePath)}
                          title="Buka di Explorer"
                          className="flex items-center gap-1 rounded-full bg-white/12 px-2 py-0.5 text-[10px] font-semibold text-white/90 hover:bg-white/20"
                        >
                          <FolderOpen className="h-2.5 w-2.5" />
                          Folder
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="h-[4px] flex-1 overflow-hidden rounded-full bg-black/25">
                        {download.completed ? (
                          <div className="h-full w-full rounded-full bg-emerald-400" />
                        ) : download.percent !== null ? (
                          <div
                            className="h-full rounded-full transition-[width] duration-300"
                            style={{
                              width: `${Math.max(3, download.percent)}%`,
                              background:
                                "linear-gradient(to right, var(--t-accent-deep), var(--t-accent), var(--t-accent-soft))",
                            }}
                          />
                        ) : (
                          <div
                            className="timer-sw-sweep h-full w-1/3 rounded-full"
                            style={{
                              background:
                                "linear-gradient(to right, var(--t-accent-deep), var(--t-accent), var(--t-accent-soft))",
                            }}
                          />
                        )}
                      </div>
                      {!download.completed && download.speedBps > 0 && (
                        <span className="shrink-0 text-[10px] font-medium text-white/70 tabular-nums">
                          {formatSpeedCompact(download.speedBps)}
                        </span>
                      )}
                    </div>
                  </div>
                ) : urgentTask ? (
                  (() => {
                    const info = parseTaskLiveInfo(urgentTask);
                    const diffMs = (urgentTask.dueAt ?? nowMs) - nowMs;
                    const isOverdue = diffMs <= 0;
                    return (
                      <div
                        style={{
                          borderColor: "var(--t-accent-ring)",
                          backgroundColor: "var(--t-accent-bg)",
                        }}
                        className="flex items-center justify-between gap-2 rounded-[13px] border px-3 py-2"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab("tugas");
                            setWorkspaceSubTab("tasks");
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          {isOverdue ? (
                            <BellRing className="h-3.5 w-3.5 shrink-0 animate-pulse text-[var(--t-accent-soft)]" />
                          ) : (
                            <CalendarClock className="h-3.5 w-3.5 shrink-0 text-[var(--t-accent-soft)]" />
                          )}
                          <div className="min-w-0">
                            <div
                              className={`truncate text-[12px] font-semibold text-white ${
                                privacyMode ? "blur-[4px]" : ""
                              }`}
                            >
                              {info.title}
                            </div>
                            <div className="text-[10px] font-medium text-[var(--t-accent-text)] tabular-nums">
                              {isOverdue
                                ? `Pengingat ${formatReminderCountdown(diffMs)}`
                                : `Dalam ${formatReminderCountdown(diffMs)}`}
                            </div>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {info.url && (
                            <button
                              type="button"
                              onClick={() => void openExternalUrl(info.url as string)}
                              style={{
                                background:
                                  "linear-gradient(135deg, var(--t-accent) 0%, var(--t-accent-deep) 100%)",
                              }}
                              className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] font-bold text-white hover:brightness-110 active:scale-95"
                            >
                              {info.isMeeting ? (
                                <Video className="h-3 w-3" />
                              ) : (
                                <ExternalLink className="h-2.5 w-2.5" />
                              )}
                              <span>{info.isMeeting ? "Gabung" : "Buka"}</span>
                            </button>
                          )}
                          {isOverdue && (
                            <button
                              type="button"
                              onClick={() => {
                                const snoozedDue = Date.now() + 10 * 60_000;
                                updateWorkspace((prev) => ({
                                  ...prev,
                                  tasks: prev.tasks.map((t) =>
                                    t.id === urgentTask.id ? { ...t, dueAt: snoozedDue } : t
                                  ),
                                }));
                                showToast("Ditunda +10 mnt");
                              }}
                              className="rounded-full bg-white/12 px-2 py-1 text-[10px] font-semibold text-white/90 hover:bg-white/20"
                            >
                              +10 mnt
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              updateWorkspace((prev) => ({
                                ...prev,
                                tasks: prev.tasks.map((t) =>
                                  t.id === urgentTask.id ? { ...t, done: true } : t
                                ),
                              }));
                              showToast("Tugas selesai");
                            }}
                            className="rounded-full bg-white/14 px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-white/22"
                          >
                            Selesai
                          </button>
                        </div>
                      </div>
                    );
                  })()
                ) : null}

                {/* Inline Real Now Playing Bar */}
                <div
                  onClick={() => setActiveTab("musik")}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") setActiveTab("musik");
                  }}
                  className="notch-music-bar group relative flex cursor-pointer items-center justify-between gap-3 overflow-hidden rounded-[14px] px-2.5 py-2.5 transition-all duration-200 hover:border-[var(--t-accent-ring)]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <AlbumArtwork
                      thumbnail={activeMedia.thumbnail}
                      isPlaying={activeMedia.isPlaying}
                      sizeClass="h-9 w-9 transition-transform duration-200 group-hover:scale-105"
                      roundedClass="rounded-[9px]"
                    />
                    <div className={`min-w-0 transition-all ${privacyMode ? "blur-[4px]" : ""}`}>
                      <div className="truncate text-[13px] font-semibold leading-tight text-white">
                        {activeMedia.hasSession ? activeMedia.title : "Putar Musik"}
                      </div>
                      <div className="mt-0.5 truncate text-[11.5px] text-white/55">
                        {activeMedia.hasSession
                          ? activeMedia.artist || activeMedia.sourceApp
                          : "Klik untuk cari lagu YouTube langsung"}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {activeMedia.hasSession && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleStepTrack(-1);
                        }}
                        aria-label="Lagu sebelumnya"
                        className="grid h-7 w-7 place-items-center rounded-lg text-white/60 opacity-0 transition-all duration-150 group-hover:opacity-100 hover:bg-white/10 hover:text-white active:scale-90"
                      >
                        <SkipBack className="h-3.5 w-3.5 fill-current" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handlePlayPause();
                      }}
                      title={activeMedia.isPlaying ? "Jeda musik" : "Putar musik"}
                      aria-label={activeMedia.isPlaying ? "Jeda musik" : "Putar musik"}
                      className="grid h-8 w-8 place-items-center rounded-lg transition-all hover:bg-white/10 active:scale-90"
                    >
                      <EqualizerBars active={activeMedia.isPlaying} />
                    </button>

                    {activeMedia.hasSession && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleStepTrack(1);
                        }}
                        aria-label="Lagu berikutnya"
                        className="grid h-7 w-7 place-items-center rounded-lg text-white/60 opacity-0 transition-all duration-150 group-hover:opacity-100 hover:bg-white/10 hover:text-white active:scale-90"
                      >
                        <SkipForward className="h-3.5 w-3.5 fill-current" />
                      </button>
                    )}
                  </div>

                  {/* Whisper-thin live progress hairline */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-white/[0.05]">
                    <div
                      className="h-full transition-[width] duration-500 ease-linear"
                      style={{
                        width: `${progressPct}%`,
                        background:
                          "linear-gradient(to right, var(--t-accent-deep), var(--t-accent-soft), #ffffff)",
                      }}
                    />
                  </div>
                </div>

                {/* Fokus + Real Windows Master Volume Row */}
                <div className="grid grid-cols-[152px_1fr] gap-2.5">
                  <div
                    style={
                      focusMode
                        ? {
                            borderColor: "var(--t-accent-ring)",
                            backgroundColor: "var(--t-accent-bg)",
                          }
                        : undefined
                    }
                    className={`flex items-center justify-between rounded-[14px] border px-3 py-2.5 transition-all duration-200 ${
                      focusMode
                        ? ""
                        : "border-[var(--notch-border)] bg-[var(--notch-surface)] hover:border-white/18"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        timer.setActiveMode("focus");
                        setActiveTab("timer");
                      }}
                      className="flex items-center gap-2 text-left"
                    >
                      <Moon className="h-4 w-4 text-[var(--t-accent-soft)] transition-colors" />
                      <div>
                        <div className="text-[12.5px] font-semibold leading-tight text-white">
                          Fokus
                        </div>
                        <div className="text-[10.5px] text-white/55 tabular-nums">
                          {focusMode ? formatCountdownMs(timer.focusRemainingMs) : "Mati"}
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={focusMode}
                      aria-label="Toggle mode Fokus"
                      onClick={toggleFocus}
                      style={
                        focusMode
                          ? {
                              backgroundColor: "var(--t-accent)",
                              borderColor: "var(--t-accent-soft)",
                            }
                          : undefined
                      }
                      className={`relative h-[20px] w-[36px] shrink-0 rounded-full border transition-all duration-200 ${
                        focusMode ? "" : "border-white/25 bg-white/[0.04]"
                      }`}
                    >
                      <span
                        className={`absolute top-[2px] left-[2px] h-[14px] w-[14px] rounded-full transition-transform duration-200 ease-[cubic-bezier(0.22,1.15,0.36,1)] ${
                          focusMode
                            ? "translate-x-[16px] bg-white"
                            : "translate-x-0 bg-white/65"
                        }`}
                      />
                    </button>
                  </div>

                  {/* Real Windows Master Volume (WASAPI) */}
                  <div
                    title={`Output: ${media.outputDeviceFull || media.outputDevice}`}
                    className="flex items-center gap-3 rounded-[14px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3.5 py-2.5 transition-colors hover:border-white/18"
                  >
                    <button
                      type="button"
                      onClick={() => void handleToggleMute()}
                      aria-label={media.muted ? "Suarakan Windows" : "Bisukan Windows"}
                      className="text-[var(--t-accent-soft)] transition-all hover:text-white active:scale-90"
                    >
                      {media.muted || media.volume === 0 ? (
                        <VolumeX className="h-4 w-4 text-rose-300" />
                      ) : (
                        <Volume2 className="h-4 w-4" />
                      )}
                    </button>

                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={displayedVolume}
                      aria-label="Volume master Windows"
                      onChange={(e) => handleVolumeChange(Number(e.target.value))}
                      className="notch-slider flex-1"
                      style={{
                        background: `linear-gradient(to right, var(--t-accent-deep) 0%, var(--t-accent) ${Math.max(
                          0,
                          displayedVolume * 0.6
                        )}%, var(--t-accent-soft) ${displayedVolume}%, rgba(255,255,255,0.16) ${displayedVolume}%)`,
                      }}
                    />

                    <span className="w-6 text-right text-[12px] font-medium text-white/80 tabular-nums">
                      {displayedVolume}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* 2. MUSIK (Now Playing + Built-in YouTube Search & Audio Player) */}
            {activeTab === "musik" &&
              (showYtSearch ? (
                <YouTubeSearchPanel
                  player={ytPlayer}
                  showBackButton={activeMedia.hasSession}
                  onClose={() => setMusicSearchOpen(false)}
                  onNotify={showToast}
                />
              ) : (
                <NowPlayingCard
                  variant="embedded"
                  media={activeMedia}
                  privacyMode={privacyMode}
                  onPlayPause={() => void handlePlayPause()}
                  onPrev={() => void handleStepTrack(-1)}
                  onNext={() => void handleStepTrack(1)}
                  onToggleShuffle={() => void handleToggleShuffle()}
                  onCycleRepeat={() => void handleCycleRepeat()}
                  onSeek={handleSeek}
                  onVolumeChange={handleVolumeChange}
                  onToggleMute={() => void handleToggleMute()}
                  onSearchClick={() => setMusicSearchOpen(true)}
                  onPopoutClick={() => {
                    broadcastBuiltInMedia(builtInBroadcastRef.current);
                    if (inTauri) {
                      void openNowPlayingPopout();
                      showToast("Now Playing dibuka terpisah");
                    } else if (onPreviewPopout) {
                      onPreviewPopout();
                    }
                  }}
                />
              ))}

            {/* 3. TIMER (Timer / Stopwatch / Focus) */}
            {activeTab === "timer" && (
              <TimerWidget
                engine={timer}
                showSettings={timerSettingsOpen}
                onToggleSettings={() => setTimerSettingsOpen((v) => !v)}
              />
            )}

            {/* 4. CATATAN, TUGAS, CLIPBOARD & MEMO (Unified Adaptive Workspace) */}
            {isWorkspaceDockTab && (
              <TasksNotesWidget
                workspace={workspace}
                onChangeWorkspace={updateWorkspace}
                activeTab={workspaceSubTab}
                onTabChange={setWorkspaceSubTab}
                privacyMode={privacyMode}
                onNotify={showToast}
              />
            )}

            {/* 5. SISTEM (CPU, GPU, Suhu, Memori, Disk, Jaringan & Uptime) */}
            {activeTab === "sistem" && <SystemWidget />}

            {/* 6. HP & WHATSAPP (Linked Device via QR, Chat & Incoming Call/Message Alerts) */}
            {activeTab === "phone" && (
              <PhoneWidget
                wa={wa}
                selectedJid={waSelectedJid}
                messages={waSelectedJid ? waMessagesByJid[waSelectedJid] ?? [] : []}
                privacyMode={privacyMode}
                notifEnabled={waNotifEnabled}
                muteGroups={waMuteGroups}
                autoFocusReplyNonce={waReplyFocusNonce}
                onToggleNotif={handleToggleWaNotif}
                onToggleMuteGroups={handleToggleWaMuteGroups}
                onSyncMutes={handleWaSyncMutes}
                onSetChatMute={handleWaSetMute}
                onConnect={() => void handleWaConnect()}
                onDisconnect={(logout) => void handleWaDisconnect(logout)}
                onSelectChat={handleWaSelectChat}
                onSendMessage={handleWaSendMessage}
                onMarkRead={handleWaMarkRead}
                onPopoutClick={
                  inTauri
                    ? () => {
                        void openWhatsappPopout(waSelectedJid ?? undefined);
                        showToast("WhatsApp dibuka di jendela terpisah");
                      }
                    : undefined
                }
                onSimulatePreview={handleSimulateWaPreview}
              />
            )}

            {/* 7. BLUETOOTH */}
            {activeTab === "bluetooth" && (
              <div className="flex h-[178px] flex-col gap-2">
                <div className="flex items-center justify-between rounded-xl border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3 py-2">
                  <div className="flex items-center gap-2 text-[12.5px] font-semibold">
                    <Bluetooth className="h-4 w-4 text-[var(--t-accent-soft)]" />
                    <span>Bluetooth {bt.enabled ? "Aktif" : "Mati"}</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={bt.enabled}
                    aria-label="Aktifkan atau matikan Bluetooth"
                    onClick={() => void handleBtPower()}
                    style={bt.enabled ? { backgroundColor: "var(--t-accent)" } : undefined}
                    className={`relative h-[18px] w-[34px] rounded-full transition-colors ${
                      bt.enabled ? "" : "bg-white/15"
                    }`}
                  >
                    <span
                      className={`absolute top-[2px] left-[2px] h-[14px] w-[14px] rounded-full bg-white transition-transform duration-200 ${
                        bt.enabled ? "translate-x-[16px]" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                <div className="orbit-scroll flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
                  {bt.devices.map((dev) => (
                    <div
                      key={dev.id}
                      className="flex items-center justify-between rounded-xl bg-[var(--notch-surface)] px-3 py-1.5"
                    >
                      <div className="flex items-center gap-2">
                        <BtIcon kind={dev.kind} />
                        <div>
                          <div className="text-[12px] font-medium text-white">{dev.name}</div>
                          <div className="text-[10px] text-white/45">
                            {dev.connected ? "Terhubung" : "Dipasangkan"}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {dev.battery !== null && (
                          <span className="text-[11px] text-[#86efac] tabular-nums">
                            {dev.battery}%
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={!bt.enabled}
                          onClick={() => void handleBtDevice(dev.id)}
                          className="rounded-full border border-white/15 px-2.5 py-0.5 text-[10.5px] text-white/85 transition-colors hover:border-[var(--t-accent-ring)] hover:text-white disabled:opacity-40"
                        >
                          {dev.connected ? "Putus" : "Hubung"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Quick Windows Bluetooth & Audio action pills */}
                <div className="grid shrink-0 grid-cols-[1.08fr_1.15fr_0.92fr] gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      void openWindowsSettings("connecteddevices");
                      showToast("Membuka Tambah Perangkat");
                    }}
                    style={{
                      background:
                        "linear-gradient(135deg, var(--t-accent) 0%, var(--t-accent-deep) 100%)",
                      boxShadow:
                        "inset 0 1px 0 rgba(255,255,255,0.22), 0 4px 12px -4px var(--t-glow)",
                    }}
                    className="h-[30px] whitespace-nowrap rounded-full px-3 text-[11px] font-semibold text-white transition-all hover:brightness-110 active:scale-[0.97]"
                  >
                    Tambah perangkat
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      void openWindowsSettings("bluetooth");
                      showToast("Membuka Setelan Bluetooth");
                    }}
                    className="h-[30px] whitespace-nowrap rounded-full border border-white/[0.1] bg-white/[0.07] px-3 text-[11px] font-semibold text-white/90 transition-all hover:border-white/[0.18] hover:bg-white/[0.14] hover:text-white active:scale-[0.97]"
                  >
                    Setelan Bluetooth
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      void openWindowsSettings("sound");
                      showToast("Membuka Output Suara");
                    }}
                    className="h-[30px] whitespace-nowrap rounded-full border border-white/[0.1] bg-white/[0.07] px-3 text-[11px] font-semibold text-white/90 transition-all hover:border-white/[0.18] hover:bg-white/[0.14] hover:text-white active:scale-[0.97]"
                  >
                    Output suara
                  </button>
                </div>
              </div>
            )}

            {/* 8. KALKULATOR (Standar & Ilmiah + Riwayat + Keyboard Support) */}
            {activeTab === "kalkulator" && <CalculatorWidget onNotify={showToast} />}

            {/* 9. CUACA LIVE (Open-Meteo Hourly, 5-Day Forecast, City Search & Auto-Detect) */}
            {activeTab === "cuaca" && (
              <WeatherWidget
                weather={weather}
                activeLocation={activeLocation}
                savedLocations={savedLocations}
                tempUnit={tempUnit}
                loading={weatherLoading}
                detectingLocation={detectingLocation}
                onSelectLocation={handleSelectWeatherLocation}
                onRemoveSavedLocation={handleRemoveSavedLocation}
                onToggleUnit={handleToggleTempUnit}
                onRefresh={() => void refreshWeather(activeLocation, true)}
                onDetectLocation={() => void handleDetectWeatherLocation()}
              />
            )}

            {/* 10. PENGATURAN (Redesigned 3-Tab Settings with Visual Theme Cards & Pill Switches) */}
            {activeTab === "pengaturan" && (
              <SettingsWidget
                themeId={themeId}
                glassMode={glassMode}
                adaptiveTheme={adaptiveTheme}
                hoverAutoOpen={hoverAutoOpen}
                autoHideTop={autoHideTop}
                autoShowPopout={autoShowPopout}
                livePillNotif={downloadNotifEnabled && reminderNotifEnabled}
                waNotifEnabled={waNotifEnabled}
                waMuteGroups={waMuteGroups}
                waConnected={wa.status === "connected"}
                onSelectTheme={(id) => {
                  setThemeId(id);
                  saveThemeId(id);
                  const found = THEME_PRESETS.find((p) => p.id === id);
                  showToast(`Tema: ${found?.label ?? id}`);
                }}
                onToggleGlassMode={() => setGlassMode((v) => !v)}
                onToggleAdaptiveTheme={() => {
                  setAdaptiveTheme((prev) => {
                    const next = !prev;
                    try {
                      localStorage.setItem("orbit_notch_adaptive_theme_v1", next ? "1" : "0");
                    } catch {
                      // ignore
                    }
                    return next;
                  });
                }}
                onToggleHoverAutoOpen={() => setHoverAutoOpen((v) => !v)}
                onToggleAutoHideTop={handleToggleAutoHideTop}
                onToggleAutoShowPopout={() => setAutoShowPopoutState((v) => !v)}
                onToggleLivePillNotif={() => {
                  const next = !(downloadNotifEnabled && reminderNotifEnabled);
                  setDownloadNotifEnabled(next);
                  setReminderNotifEnabled(next);
                }}
                onToggleWaNotif={handleToggleWaNotif}
                onToggleWaMuteGroups={handleToggleWaMuteGroups}
                onRecenterNotch={() => {
                  setTucked(false);
                  void recenterNotch();
                  showToast("Posisi direset ke tengah atas");
                }}
                onCollapseNow={handleCollapseNow}
                onTuckUp={handleTuckUp}
                onNotify={showToast}
              />
            )}
          </div>

          {/* Bottom Floating Icon Dock */}
          <nav
            aria-label="Menu notch"
            className="relative z-10 mt-3 flex items-center justify-center"
            onMouseLeave={() => setHoveredDock(null)}
          >
            <div
              style={{ backgroundColor: "var(--t-dock)" }}
              className="flex items-center gap-0.5 rounded-[15px] border border-white/[0.11] px-1.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-colors duration-500"
            >
              {dockItems.map(({ id, label, icon: Icon, badgeDot }) => {
                const active = activeTab === id;
                const isHovered = hoveredDock === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveTab(id)}
                    onMouseEnter={() => setHoveredDock(id)}
                    aria-label={label}
                    aria-current={active ? "page" : undefined}
                    style={
                      active
                        ? {
                            backgroundColor: "var(--t-accent-bg)",
                            color: "var(--t-accent-text)",
                            boxShadow: "inset 0 0 0 1px var(--t-accent-ring)",
                          }
                        : undefined
                    }
                    className={`relative grid h-8 w-8 place-items-center rounded-[10px] transition-all duration-150 active:scale-90 ${
                      active ? "" : "text-white/55 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    {isHovered && (
                      <span
                        style={{ backgroundColor: "var(--t-dock)" }}
                        className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md border border-white/15 px-2 py-0.5 text-[10px] font-medium text-white shadow-lg"
                      >
                        {label}
                      </span>
                    )}
                    <Icon className="h-[15px] w-[15px]" />
                    {badgeDot && !active && (
                      <span
                        style={{ backgroundColor: "var(--t-accent-soft)" }}
                        className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full"
                      />
                    )}
                    <span
                      style={{ backgroundColor: "var(--t-accent-soft)" }}
                      className={`absolute bottom-[3px] h-[2px] rounded-full transition-all duration-200 ${
                        active ? "w-3.5 opacity-100" : "w-0 opacity-0"
                      }`}
                    />
                  </button>
                );
              })}

              <span className="mx-1 h-4 w-px bg-white/12" aria-hidden="true" />

              <button
                type="button"
                onClick={() => setActiveTab("pengaturan")}
                onMouseEnter={() => setHoveredDock("pengaturan")}
                aria-label="Pengaturan"
                aria-current={activeTab === "pengaturan" ? "page" : undefined}
                style={
                  activeTab === "pengaturan"
                    ? {
                        backgroundColor: "var(--t-accent-bg)",
                        color: "var(--t-accent-text)",
                        boxShadow: "inset 0 0 0 1px var(--t-accent-ring)",
                      }
                    : undefined
                }
                className={`relative grid h-8 w-8 place-items-center rounded-[10px] transition-all duration-150 active:scale-90 ${
                  activeTab === "pengaturan" ? "" : "text-white/55 hover:bg-white/10 hover:text-white"
                }`}
              >
                {hoveredDock === "pengaturan" && (
                  <span
                    style={{ backgroundColor: "var(--t-dock)" }}
                    className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md border border-white/15 px-2 py-0.5 text-[10px] font-medium text-white shadow-lg"
                  >
                    Pengaturan
                  </span>
                )}
                <Settings className="h-[15px] w-[15px]" />
                <span
                  style={{ backgroundColor: "var(--t-accent-soft)" }}
                  className={`absolute bottom-[3px] h-[2px] rounded-full transition-all duration-200 ${
                    activeTab === "pengaturan" ? "w-3.5 opacity-100" : "w-0 opacity-0"
                  }`}
                />
              </button>
            </div>
          </nav>
        </section>
      </div>

      {/* Floating WhatsApp Incoming Message / Call Alert Card directly below the Notch */}
      <PhoneNotificationBanner
        alert={phoneAlert}
        privacyMode={privacyMode}
        onReplyMessage={handleReplyFromAlert}
        onMarkReadMessage={handleMarkReadFromAlert}
        onMuteMessageChat={handleMuteFromAlert}
        onOpenCallApp={handleOpenCallFromAlert}
        onRejectCall={handleRejectCallFromAlert}
        onDismiss={() => setPhoneAlert(null)}
        onHeightChange={handleAlertHeightChange}
      />
    </div>
  );
}
