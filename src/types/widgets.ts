export type WidgetId = "bluetooth" | "now-playing" | "notes-tasks";

export type BluetoothDeviceKind = "headphones" | "keyboard" | "mouse" | "speaker" | "other";

export interface BluetoothDevice {
  id: string;
  name: string;
  kind: BluetoothDeviceKind;
  categoryLabel: string;
  connected: boolean;
  battery: number | null;
}

export interface BluetoothState {
  enabled: boolean;
  devices: BluetoothDevice[];
}

export type RepeatMode = "none" | "list" | "track";

export interface NowPlayingState {
  hasSession: boolean;
  title: string;
  artist: string;
  album: string;
  sourceApp: string;
  outputDevice: string;
  outputDeviceFull: string;
  thumbnail: string | null;
  isPlaying: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  positionSec: number;
  positionMs: number;
  capturedAtMs: number;
  playbackRateX100: number;
  durationSec: number;
  volume: number;
  muted: boolean;
  sessionCount: number;
  sessionIndex: number;
  videoId?: string | null;
}

export type WeatherIconKind =
  | "clear-day"
  | "clear-night"
  | "partly-cloudy"
  | "cloudy"
  | "fog"
  | "rain"
  | "storm";

export type TempUnit = "C" | "F";

export interface WeatherLocation {
  id: string;
  city: string;
  region?: string;
  country?: string;
  lat: number;
  lon: number;
  isAuto?: boolean;
}

export interface HourlyForecastItem {
  timeIso: string;
  label: string;
  temp: number;
  icon: WeatherIconKind;
  rainChance: number;
  condition: string;
  isNow?: boolean;
}

export interface DailyForecastItem {
  dateIso: string;
  dayLabel: string;
  minTemp: number;
  maxTemp: number;
  icon: WeatherIconKind;
  condition: string;
  rainChance: number;
}

export interface WeatherState {
  locationId: string;
  city: string;
  region?: string;
  temp: number;
  feelsLike: number;
  tempMin: number;
  tempMax: number;
  humidity: number;
  windKmh: number;
  windDir: string;
  rainChance: number;
  uvIndex: number;
  sunrise: string | null;
  sunset: string | null;
  isDay: boolean;
  condition: string;
  icon: WeatherIconKind;
  advice: string;
  hourly: HourlyForecastItem[];
  daily: DailyForecastItem[];
  updatedAt: string | null;
  isLive: boolean;
  error?: string | null;
}

export type AudioDeviceKind =
  | "headphones"
  | "headset"
  | "speakers"
  | "hdmi"
  | "digital"
  | "microphone"
  | "bluetooth"
  | "usb"
  | "other";

export interface AudioDevice {
  id: string;
  name: string;
  detail: string;
  fullName: string;
  kind: AudioDeviceKind;
  isDefault: boolean;
  isDefaultComm: boolean;
  volume: number;
  muted: boolean;
}

export interface AudioAppSession {
  id: string;
  name: string;
  exeName: string;
  pid: number;
  isSystemSounds: boolean;
  volume: number;
  muted: boolean;
  active: boolean;
  peak: number;
}

export interface AudioState {
  outputs: AudioDevice[];
  inputs: AudioDevice[];
  sessions: AudioAppSession[];
  masterVolume: number;
  masterMuted: boolean;
  masterPeak: number;
  micVolume: number;
  micMuted: boolean;
  micPeak: number;
  hasMic: boolean;
}

export type WorkspaceTab = "notes" | "tasks" | "clipboard" | "memos";

export interface TaskItem {
  id: string;
  text: string;
  done: boolean;
  dueAt?: number | null;
}

export interface SnippetItem {
  id: string;
  title: string;
  content: string;
}

export interface MemoItem {
  id: string;
  text: string;
  createdAt: string;
}

export interface WorkspaceData {
  notes: string;
  tasks: TaskItem[];
  clipboard: string[];
  snippets: SnippetItem[];
  memos: MemoItem[];
}

export type WindowsSettingsPage = "bluetooth" | "connecteddevices" | "sound";

export interface DiskStat {
  letter: string;
  usedGb: number;
  totalGb: number;
  freeGb: number;
  percent: number;
}

export interface SystemStats {
  cpuPercent: number;
  cpuName: string;
  cpuThreads: number;
  cpuTempC: number | null;

  memPercent: number;
  memUsedGb: number;
  memTotalGb: number;

  disks: DiskStat[];

  gpuName: string;
  gpuPercent: number | null;
  gpuTempC: number | null;
  gpuMemUsedMb: number | null;
  gpuMemTotalMb: number | null;

  netInterface: string;
  netConnected: boolean;
  netDownBps: number;
  netUpBps: number;

  uptimeSec: number;
}

export interface DownloadState {
  active: boolean;
  completed: boolean;
  filename: string;
  filePath: string;
  receivedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  speedBps: number;
  activeCount: number;
}

export interface YoutubeTrack {
  videoId: string;
  title: string;
  artist: string;
  durationText: string;
  durationSec: number;
  thumbnail: string;
}

export type WhatsappConnectionStatus =
  | "disconnected"
  | "connecting"
  | "qr"
  | "connected";

export interface WhatsappChat {
  jid: string;
  name: string;
  isGroup: boolean;
  unreadCount: number;
  lastMessage: string;
  lastTimestamp: number;
  lastFromMe: boolean;
  avatarUrl: string | null;
  muted?: boolean;
  archived?: boolean;
}

export interface WhatsappMedia {
  kind: "image" | "video" | "sticker" | "audio";
  url: string;
  previewUrl?: string | null;
  mimeType?: string | null;
  width?: number | null;
  height?: number | null;
  durationSec?: number | null;
  isGif?: boolean;
  isPtt?: boolean;
  waveform?: number[] | null;
  caption?: string | null;
}

export interface WhatsappMessage {
  id: string;
  jid: string;
  fromMe: boolean;
  senderName: string;
  text: string;
  timestamp: number;
  status: string;
  media?: WhatsappMedia | null;
}

export interface WhatsappState {
  status: WhatsappConnectionStatus;
  accountName: string;
  phoneNumber: string;
  qrDataUrl: string | null;
  chats: WhatsappChat[];
  unreadTotal: number;
  error: string | null;
}

export interface WhatsappIncomingMessage {
  id: string;
  jid: string;
  senderName: string;
  chatName: string;
  isGroup: boolean;
  avatarUrl: string | null;
  text: string;
  timestamp: number;
}

export interface WhatsappIncomingCall {
  callId: string;
  jid: string;
  rawFrom: string;
  callerName: string;
  avatarUrl: string | null;
  isVideo: boolean;
  isGroup: boolean;
  status: string;
  timestamp: number;
}
