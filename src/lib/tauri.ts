import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import type {
  AudioState,
  BluetoothState,
  DownloadState,
  NowPlayingState,
  RepeatMode,
  SystemStats,
  WhatsappIncomingCall,
  WhatsappIncomingMessage,
  WhatsappMessage,
  WhatsappState,
  WindowsSettingsPage,
  WorkspaceData,
  YoutubeTrack,
} from "../types/widgets";

const STORAGE_KEY = "orbit_notch_workspace_v1";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const DEFAULT_BLUETOOTH_STATE: BluetoothState = {
  enabled: true,
  devices: [
    {
      id: "bt-earbuds",
      name: "Earbuds",
      kind: "headphones",
      categoryLabel: "Headphones",
      connected: true,
      battery: 85,
    },
    {
      id: "bt-keyboard",
      name: "Keyboard",
      kind: "keyboard",
      categoryLabel: "Keyboard",
      connected: true,
      battery: 60,
    },
    {
      id: "bt-mouse",
      name: "Mouse",
      kind: "mouse",
      categoryLabel: "Mouse",
      connected: true,
      battery: 72,
    },
  ],
};

export const DEFAULT_MEDIA_STATE: NowPlayingState = {
  hasSession: true,
  title: "Senja di Sudirman",
  artist: "Kolektif Senja",
  album: "Lampu Kota",
  sourceApp: "Musik",
  outputDevice: "Earbuds",
  outputDeviceFull: "Earbuds",
  thumbnail: null,
  isPlaying: true,
  shuffle: false,
  repeatMode: "none",
  positionSec: 74,
  positionMs: 74000,
  capturedAtMs: 0,
  playbackRateX100: 100,
  durationSec: 214,
  volume: 42,
  muted: false,
  sessionCount: 1,
  sessionIndex: 0,
};

export const DEFAULT_WORKSPACE_DATA: WorkspaceData = {
  notes: "",
  tasks: [],
  clipboard: [],
  snippets: [],
  memos: [],
};

function isUntouchedLegacySeed(data: WorkspaceData): boolean {
  const legacyTaskTexts = new Set([
    "Pick up the film",
    "Water the plants",
    "Send the trail map",
    "Book the picnic table",
    "Ambil roll film",
    "Siram tanaman di balkon",
    "Kirim peta jalur",
    "Booking meja piknik",
  ]);
  const legacyClip = new Set([
    "npm run tauri dev",
    "ms-settings:bluetooth",
    "https://v2.tauri.app/start/",
  ]);
  const legacyNotesPrefixes = [
    "Quick scratchpad for today:",
    "Catatan cepat hari ini:",
  ];

  const tasksAreLegacy =
    data.tasks.length > 0 &&
    data.tasks.every((t) => /^t-[1-4]$/.test(t.id) && legacyTaskTexts.has(t.text));
  const clipIsLegacy =
    data.clipboard.length > 0 && data.clipboard.every((c) => legacyClip.has(c));
  const notesAreLegacy =
    data.notes.trim().length > 0 &&
    legacyNotesPrefixes.some((p) => data.notes.trim().startsWith(p));

  return tasksAreLegacy && (clipIsLegacy || notesAreLegacy);
}

function sanitizeLoadedWorkspace(raw: Partial<WorkspaceData> | null | undefined): WorkspaceData {
  const normalized: WorkspaceData = {
    notes: typeof raw?.notes === "string" ? raw.notes : "",
    tasks: Array.isArray(raw?.tasks) ? raw.tasks : [],
    clipboard: Array.isArray(raw?.clipboard) ? raw.clipboard : [],
    snippets: Array.isArray(raw?.snippets) ? raw.snippets : [],
    memos: Array.isArray(raw?.memos) ? raw.memos : [],
  };
  if (isUntouchedLegacySeed(normalized)) {
    return { ...DEFAULT_WORKSPACE_DATA };
  }
  return normalized;
}

// --- Dynamic Notch native controls ---

export async function listenNotchState(
  onChange: (expanded: boolean) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<boolean>("notch-state", (event) => {
    onChange(Boolean(event.payload));
  });
}

export async function listenNotchTucked(
  onChange: (tucked: boolean) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<boolean>("notch-tucked", (event) => {
    onChange(Boolean(event.payload));
  });
}

export async function listenMediaState(
  onChange: (media: NowPlayingState) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<NowPlayingState>("media-state", (event) => {
    onChange(event.payload);
  });
}

export async function setNotchExpanded(expanded: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_notch_expanded", { expanded });
}

export async function setNotchTucked(tucked: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_notch_tucked", { tucked });
}

export async function setNotchAutoHideTop(enabled: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_notch_auto_hide_top", { enabled });
}

export async function setNotchPinned(pinned: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_notch_pinned", { pinned });
}

export async function setNotchInputLock(locked: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_notch_input_lock", { locked });
}

export async function setNotchHoverAutoOpen(enabled: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_notch_hover_auto_open", { enabled });
}

export async function setNotchPanelHeight(height: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_notch_panel_height", { height: Math.round(height) });
}

export async function setNotchAlertHeight(height: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_notch_alert_height", { height: Math.max(0, Math.round(height)) });
}

export async function recenterNotch(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("recenter_notch");
}

export async function setWidgetAlwaysOnTop(enabled: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_widget_always_on_top", { enabled });
}

export async function setWidgetSize(width: number, height: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_widget_size", { width, height });
}

export async function hideCurrentWidget(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("hide_widget");
}

export async function openNowPlayingPopout(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("open_now_playing_popout");
}

export async function openWhatsappPopout(jid?: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("open_whatsapp_popout", { jid: jid ?? null });
}

export async function listenWaPopoutSelect(
  onSelect: (jid: string) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<string>("wa-popout-select", (event) => {
    if (typeof event.payload === "string" && event.payload) {
      onSelect(event.payload);
    }
  });
}

export async function toggleNowPlayingPopout(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("toggle_now_playing_popout");
}

export async function openWindowsSettings(page: WindowsSettingsPage): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("open_windows_settings", { page });
}

// --- Real Windows Core Audio (WASAPI) Devices, Switcher, Mic & Per-App Mixer ---

export const DEFAULT_AUDIO_STATE: AudioState = {
  outputs: [
    {
      id: "preview-speakers",
      name: "Speaker Laptop",
      detail: "Realtek Audio",
      fullName: "Speakers (Realtek(R) Audio)",
      kind: "speakers",
      isDefault: true,
      isDefaultComm: true,
      volume: 42,
      muted: false,
    },
    {
      id: "preview-earbuds",
      name: "Sony WH-1000XM5",
      detail: "Headphones",
      fullName: "Headphones (Sony WH-1000XM5 Stereo)",
      kind: "bluetooth",
      isDefault: false,
      isDefaultComm: false,
      volume: 64,
      muted: false,
    },
    {
      id: "preview-hdmi",
      name: "Monitor HDMI",
      detail: "NVIDIA HD Audio",
      fullName: "Monitor HDMI (NVIDIA High Definition Audio)",
      kind: "hdmi",
      isDefault: false,
      isDefaultComm: false,
      volume: 80,
      muted: false,
    },
  ],
  inputs: [
    {
      id: "preview-mic-internal",
      name: "Mikrofon Internal",
      detail: "Realtek Audio",
      fullName: "Microphone Array (Realtek(R) Audio)",
      kind: "microphone",
      isDefault: true,
      isDefaultComm: true,
      volume: 82,
      muted: false,
    },
  ],
  sessions: [
    {
      id: "exe:spotify.exe",
      name: "Spotify",
      exeName: "spotify.exe",
      pid: 4120,
      isSystemSounds: false,
      volume: 85,
      muted: false,
      active: true,
      peak: 0.42,
    },
    {
      id: "exe:brave.exe",
      name: "Brave",
      exeName: "brave.exe",
      pid: 2816,
      isSystemSounds: false,
      volume: 70,
      muted: false,
      active: true,
      peak: 0.24,
    },
    {
      id: "exe:discord.exe",
      name: "Discord",
      exeName: "discord.exe",
      pid: 5510,
      isSystemSounds: false,
      volume: 100,
      muted: false,
      active: false,
      peak: 0.0,
    },
    {
      id: "system",
      name: "Suara Sistem",
      exeName: "",
      pid: 0,
      isSystemSounds: true,
      volume: 60,
      muted: false,
      active: false,
      peak: 0.0,
    },
  ],
  masterVolume: 42,
  masterMuted: false,
  masterPeak: 0.36,
  micVolume: 82,
  micMuted: false,
  micPeak: 0.14,
  hasMic: true,
};

let previewAudioState: AudioState = structuredClone(DEFAULT_AUDIO_STATE);

export async function getAudioState(): Promise<AudioState> {
  if (!isTauriRuntime()) return structuredClone(previewAudioState);
  return invoke<AudioState>("get_audio_state");
}

export async function setDefaultAudioDevice(deviceId: string): Promise<AudioState> {
  if (!isTauriRuntime()) {
    const isOut = previewAudioState.outputs.some((d) => d.id === deviceId);
    if (isOut) {
      previewAudioState.outputs = previewAudioState.outputs
        .map((d) => ({ ...d, isDefault: d.id === deviceId, isDefaultComm: d.id === deviceId }))
        .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
      const def = previewAudioState.outputs.find((d) => d.isDefault);
      if (def) {
        previewAudioState.masterVolume = def.volume;
        previewAudioState.masterMuted = def.muted;
      }
    } else {
      previewAudioState.inputs = previewAudioState.inputs
        .map((d) => ({ ...d, isDefault: d.id === deviceId, isDefaultComm: d.id === deviceId }))
        .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
      const def = previewAudioState.inputs.find((d) => d.isDefault);
      if (def) {
        previewAudioState.micVolume = def.volume;
        previewAudioState.micMuted = def.muted;
      }
    }
    return structuredClone(previewAudioState);
  }
  return invoke<AudioState>("set_default_audio_device", { deviceId });
}

export async function setAudioDeviceVolume(
  deviceId: string,
  volume: number
): Promise<AudioState> {
  const clamped = Math.max(0, Math.min(100, Math.round(volume)));
  if (!isTauriRuntime()) {
    for (const d of previewAudioState.outputs) {
      if (d.id === deviceId) {
        d.volume = clamped;
        if (clamped > 0) d.muted = false;
        if (d.isDefault) {
          previewAudioState.masterVolume = clamped;
          previewAudioState.masterMuted = d.muted;
        }
      }
    }
    for (const d of previewAudioState.inputs) {
      if (d.id === deviceId) {
        d.volume = clamped;
        if (clamped > 0) d.muted = false;
        if (d.isDefault) {
          previewAudioState.micVolume = clamped;
          previewAudioState.micMuted = d.muted;
        }
      }
    }
    return structuredClone(previewAudioState);
  }
  return invoke<AudioState>("set_audio_device_volume", { deviceId, volume: clamped });
}

export async function setAudioDeviceMute(
  deviceId: string,
  muted: boolean
): Promise<AudioState> {
  if (!isTauriRuntime()) {
    for (const d of previewAudioState.outputs) {
      if (d.id === deviceId) {
        d.muted = muted;
        if (d.isDefault) previewAudioState.masterMuted = muted;
      }
    }
    for (const d of previewAudioState.inputs) {
      if (d.id === deviceId) {
        d.muted = muted;
        if (d.isDefault) previewAudioState.micMuted = muted;
      }
    }
    return structuredClone(previewAudioState);
  }
  return invoke<AudioState>("set_audio_device_mute", { deviceId, muted });
}

export async function setAppSessionVolume(
  sessionId: string,
  volume: number
): Promise<AudioState> {
  const clamped = Math.max(0, Math.min(100, Math.round(volume)));
  if (!isTauriRuntime()) {
    for (const s of previewAudioState.sessions) {
      if (s.id === sessionId) {
        s.volume = clamped;
        if (clamped > 0) s.muted = false;
      }
    }
    return structuredClone(previewAudioState);
  }
  return invoke<AudioState>("set_app_session_volume", { sessionId, volume: clamped });
}

export async function setAppSessionMute(
  sessionId: string,
  muted: boolean
): Promise<AudioState> {
  if (!isTauriRuntime()) {
    for (const s of previewAudioState.sessions) {
      if (s.id === sessionId) s.muted = muted;
    }
    return structuredClone(previewAudioState);
  }
  return invoke<AudioState>("set_app_session_mute", { sessionId, muted });
}

// --- Bluetooth commands ---

export async function getBluetoothState(): Promise<BluetoothState> {
  if (!isTauriRuntime()) return DEFAULT_BLUETOOTH_STATE;
  return invoke<BluetoothState>("get_bluetooth_state");
}

export async function toggleBluetoothPower(enabled: boolean): Promise<BluetoothState> {
  if (!isTauriRuntime()) {
    return {
      ...DEFAULT_BLUETOOTH_STATE,
      enabled,
      devices: DEFAULT_BLUETOOTH_STATE.devices.map((d) => ({
        ...d,
        connected: enabled ? d.connected : false,
      })),
    };
  }
  return invoke<BluetoothState>("toggle_bluetooth_power", { enabled });
}

export async function toggleBluetoothDevice(deviceId: string): Promise<BluetoothState> {
  if (!isTauriRuntime()) {
    return DEFAULT_BLUETOOTH_STATE;
  }
  return invoke<BluetoothState>("toggle_bluetooth_device", { deviceId });
}

// --- Media & Volume commands (Real Windows SMTC + WASAPI) ---

export async function getMediaState(): Promise<NowPlayingState> {
  if (!isTauriRuntime()) return DEFAULT_MEDIA_STATE;
  return invoke<NowPlayingState>("get_media_state");
}

export async function mediaPlayPause(): Promise<NowPlayingState> {
  if (!isTauriRuntime()) return DEFAULT_MEDIA_STATE;
  return invoke<NowPlayingState>("media_play_pause");
}

export async function mediaNextTrack(): Promise<NowPlayingState> {
  if (!isTauriRuntime()) return DEFAULT_MEDIA_STATE;
  return invoke<NowPlayingState>("media_next_track");
}

export async function mediaPrevTrack(): Promise<NowPlayingState> {
  if (!isTauriRuntime()) return DEFAULT_MEDIA_STATE;
  return invoke<NowPlayingState>("media_prev_track");
}

export async function mediaSetVolume(volume: number): Promise<NowPlayingState> {
  if (!isTauriRuntime()) return DEFAULT_MEDIA_STATE;
  return invoke<NowPlayingState>("media_set_volume", { volume });
}

export async function mediaSetMute(muted: boolean): Promise<NowPlayingState> {
  if (!isTauriRuntime()) return DEFAULT_MEDIA_STATE;
  return invoke<NowPlayingState>("media_set_mute", { muted });
}

export async function mediaSeek(positionSec: number): Promise<NowPlayingState> {
  if (!isTauriRuntime()) return DEFAULT_MEDIA_STATE;
  return invoke<NowPlayingState>("media_seek", { positionSec });
}

export async function mediaSetShuffle(enabled: boolean): Promise<NowPlayingState> {
  if (!isTauriRuntime()) return DEFAULT_MEDIA_STATE;
  return invoke<NowPlayingState>("media_set_shuffle", { enabled });
}

export async function mediaSetRepeat(mode: RepeatMode): Promise<NowPlayingState> {
  if (!isTauriRuntime()) return DEFAULT_MEDIA_STATE;
  return invoke<NowPlayingState>("media_set_repeat", { mode });
}

export async function mediaCycleSession(): Promise<NowPlayingState> {
  if (!isTauriRuntime()) return DEFAULT_MEDIA_STATE;
  return invoke<NowPlayingState>("media_cycle_session");
}

export async function setAutoShowPopout(enabled: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_auto_show_popout", { enabled });
}

export async function getAutoShowPopout(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("get_auto_show_popout");
}

export async function dismissNowPlayingPopout(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("dismiss_now_playing_popout");
}

export async function isPopoutVisible(): Promise<boolean> {
  if (!isTauriRuntime()) return true;
  return invoke<boolean>("is_popout_visible");
}

export async function listenPopoutVisibility(
  callback: (visible: boolean) => void
): Promise<UnlistenFn | undefined> {
  if (!isTauriRuntime()) return undefined;
  return listen<boolean>("popout-visibility", (event) => {
    callback(Boolean(event.payload));
  });
}

export type VideoCropMode = "youtube" | "theater" | "full";

export interface VideoPreviewStatus {
  active: boolean;
  minimized: boolean;
  sourceTitle: string;
  message: string | null;
}

export async function syncVideoPreview(params: {
  enabled: boolean;
  sourceApp: string;
  mediaTitle: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  cropMode: VideoCropMode;
}): Promise<VideoPreviewStatus> {
  if (!isTauriRuntime()) {
    return {
      active: false,
      minimized: false,
      sourceTitle: "",
      message: "Live DWM video hanya aktif di mode desktop Tauri",
    };
  }
  return invoke<VideoPreviewStatus>("sync_video_preview", params);
}

export async function stopVideoPreview(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("stop_video_preview");
}

export async function resolveYoutubeVideoId(
  title: string,
  artist: string
): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("resolve_youtube_video_id", { title, artist });
}

export async function searchYoutubeTracks(query: string): Promise<YoutubeTrack[]> {
  if (!isTauriRuntime()) {
    const q = query.trim();
    if (!q) return [];
    return [
      {
        videoId: "jfKfPfyJRdk",
        title: `${q} — Lofi Radio`,
        artist: "Lofi Girl",
        durationText: "LIVE",
        durationSec: 0,
        thumbnail: "https://i.ytimg.com/vi/jfKfPfyJRdk/hqdefault.jpg",
      },
      {
        videoId: "5qap5aO4i9A",
        title: `${q} (Chill Beats)`,
        artist: "Chillhop Music",
        durationText: "3:42",
        durationSec: 222,
        thumbnail: "https://i.ytimg.com/vi/5qap5aO4i9A/hqdefault.jpg",
      },
    ];
  }
  return invoke<YoutubeTrack[]>("search_youtube_tracks", { query });
}

export const DEFAULT_SYSTEM_STATS: SystemStats = {
  cpuPercent: 18,
  cpuName: "Intel Core i7",
  cpuThreads: 16,
  cpuTempC: 44,
  memPercent: 52,
  memUsedGb: 8.3,
  memTotalGb: 16.0,
  disks: [
    {
      letter: "C:",
      usedGb: 248.4,
      totalGb: 476.9,
      freeGb: 228.5,
      percent: 52.1,
    },
  ],
  gpuName: "RTX 3060 Laptop",
  gpuPercent: 9,
  gpuTempC: 42,
  gpuMemUsedMb: 1180,
  gpuMemTotalMb: 6144,
  netInterface: "Wi-Fi",
  netConnected: true,
  netDownBps: 425_000,
  netUpBps: 68_000,
  uptimeSec: 12_845,
};

export async function getSystemStats(): Promise<SystemStats> {
  if (!isTauriRuntime()) {
    return {
      ...DEFAULT_SYSTEM_STATS,
      cpuPercent: Math.max(4, Math.min(96, DEFAULT_SYSTEM_STATS.cpuPercent + (Math.random() * 8 - 4))),
      netDownBps: Math.round(180_000 + Math.random() * 640_000),
      netUpBps: Math.round(24_000 + Math.random() * 95_000),
    };
  }
  return invoke<SystemStats>("get_system_stats");
}

// --- Active Windows Downloads Live Activity ---

export const DEFAULT_DOWNLOAD_STATE: DownloadState = {
  active: false,
  completed: false,
  filename: "",
  filePath: "",
  receivedBytes: 0,
  totalBytes: null,
  percent: null,
  speedBps: 0,
  activeCount: 0,
};

export async function getDownloadState(): Promise<DownloadState> {
  if (!isTauriRuntime()) return DEFAULT_DOWNLOAD_STATE;
  return invoke<DownloadState>("get_download_state");
}

export async function listenDownloadState(
  onChange: (state: DownloadState) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<DownloadState>("download-state", (event) => {
    onChange(event.payload);
  });
}

export async function openDownloadsFolder(path?: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("open_downloads_folder", { path: path || null });
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriRuntime()) {
    await openUrl(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

// --- Real WhatsApp Linked Device (QR) Bridge Commands & Events ---

export const DEFAULT_WHATSAPP_STATE: WhatsappState = {
  status: "disconnected",
  accountName: "",
  phoneNumber: "",
  qrDataUrl: null,
  chats: [],
  unreadTotal: 0,
  error: null,
};

export async function waGetState(): Promise<WhatsappState> {
  if (!isTauriRuntime()) return DEFAULT_WHATSAPP_STATE;
  return invoke<WhatsappState>("wa_get_state");
}

export async function waConnect(): Promise<WhatsappState> {
  if (!isTauriRuntime()) return DEFAULT_WHATSAPP_STATE;
  return invoke<WhatsappState>("wa_connect");
}

export async function waDisconnect(logout: boolean): Promise<WhatsappState> {
  if (!isTauriRuntime()) return DEFAULT_WHATSAPP_STATE;
  return invoke<WhatsappState>("wa_disconnect", { logout });
}

export async function waGetMessages(jid: string): Promise<WhatsappMessage[]> {
  if (!isTauriRuntime()) return [];
  return invoke<WhatsappMessage[]>("wa_get_messages", { jid });
}

export async function waSendMessage(jid: string, text: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("wa_send_message", { jid, text });
}

export async function waMarkRead(jid: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("wa_mark_read", { jid });
}

export async function waRejectCall(callId: string, from: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("wa_reject_call", { callId, from });
}

export async function waSetMute(jid: string, muted: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("wa_set_mute", { jid, muted });
}

export async function waSyncMutes(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("wa_sync_mutes");
}

export async function waResyncChat(jid: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("wa_resync_chat", { jid });
}

export async function waOpenDesktop(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("wa_open_desktop");
}

export async function listenWaState(
  onChange: (state: WhatsappState) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<WhatsappState>("wa-state", (event) => {
    onChange(event.payload);
  });
}

export async function listenWaMessages(
  onMessages: (payload: { jid: string; messages: WhatsappMessage[] }) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<{ jid: string; messages: WhatsappMessage[] }>("wa-messages", (event) => {
    onMessages(event.payload);
  });
}

export async function listenWaIncomingMessage(
  onMessage: (msg: WhatsappIncomingMessage) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<WhatsappIncomingMessage>("wa-incoming-message", (event) => {
    onMessage(event.payload);
  });
}

export async function listenWaIncomingCall(
  onCall: (call: WhatsappIncomingCall) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<WhatsappIncomingCall>("wa-incoming-call", (event) => {
    onCall(event.payload);
  });
}

export async function listenWaError(
  onError: (message: string) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<string>("wa-error", (event) => {
    onError(event.payload);
  });
}

// --- Workspace persistence ---

export async function loadWorkspaceData(): Promise<WorkspaceData> {
  if (isTauriRuntime()) {
    try {
      const loaded = await invoke<WorkspaceData>("load_workspace_data");
      return sanitizeLoadedWorkspace(loaded);
    } catch {
      return { ...DEFAULT_WORKSPACE_DATA };
    }
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_WORKSPACE_DATA };
    return sanitizeLoadedWorkspace(JSON.parse(raw) as Partial<WorkspaceData>);
  } catch {
    return { ...DEFAULT_WORKSPACE_DATA };
  }
}

export async function saveWorkspaceData(data: WorkspaceData): Promise<void> {
  if (isTauriRuntime()) {
    await invoke("save_workspace_data", { data });
    return;
  }

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors in preview mode
  }
}
