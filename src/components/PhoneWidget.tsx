import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Bell,
  BellOff,
  CheckCheck,
  ChevronLeft,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Loader2,
  LogOut,
  Maximize2,
  MessageSquare,
  Mic,
  Pause,
  PhoneIncoming,
  Play,
  QrCode,
  RefreshCw,
  Search,
  Smartphone,
  User,
  Users,
  WifiOff,
  X,
} from "lucide-react";
import { isTauriRuntime, waOpenDesktop, waResyncChat } from "../lib/tauri";
import type { WhatsappChat, WhatsappMedia, WhatsappMessage, WhatsappState } from "../types/widgets";

interface PhoneWidgetProps {
  wa: WhatsappState;
  selectedJid: string | null;
  messages: WhatsappMessage[];
  privacyMode?: boolean;
  notifEnabled: boolean;
  muteGroups: boolean;
  heightClass?: string;
  autoFocusReplyNonce?: number;
  onToggleNotif: () => void;
  onToggleMuteGroups: () => void;
  onSyncMutes: () => void;
  onSetChatMute: (jid: string, muted: boolean, chatName?: string) => void;
  onConnect: () => void;
  onDisconnect: (logout: boolean) => void;
  onSelectChat: (jid: string | null) => void;
  onSendMessage: (jid: string, text: string) => void;
  onMarkRead: (jid: string) => void;
  onPopoutClick?: () => void;
  onSimulatePreview?: (kind: "connect" | "message" | "call") => void;
}

function initialsFromName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed || /^\+?[\d\s\-().]+$/.test(trimmed)) return null;
  const cleaned = trimmed.replace(/[^\p{L}\s]/gu, " ").trim();
  if (!cleaned) return null;
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return cleaned.slice(0, 2).toUpperCase();
}

const AVATAR_TINTS = [
  "bg-sky-500/20 text-sky-200 ring-sky-400/25",
  "bg-indigo-500/22 text-indigo-200 ring-indigo-400/25",
  "bg-emerald-500/20 text-emerald-200 ring-emerald-400/25",
  "bg-amber-500/20 text-amber-200 ring-amber-400/25",
  "bg-violet-500/22 text-violet-200 ring-violet-400/25",
  "bg-cyan-500/20 text-cyan-200 ring-cyan-400/25",
];

function avatarTintForName(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return AVATAR_TINTS[Math.abs(hash) % AVATAR_TINTS.length];
}

function formatMediaDuration(sec?: number | null): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec) || sec < 0) return "";
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

const DEFAULT_VOICE_WAVEFORM = [
  24, 42, 68, 52, 84, 92, 64, 38, 76, 88, 56, 44, 72, 95, 80, 48, 62, 78, 54, 36, 66, 50, 34, 22,
];

function VoiceNotePlayer({
  media,
  privacyMode,
}: {
  media: WhatsappMedia;
  privacyMode: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [retry, setRetry] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(media.durationSec ?? 0);
  const [rate, setRate] = useState<1 | 1.5 | 2>(1);

  const src = useMemo(() => withRetryParam(media.url, retry), [media.url, retry]);
  const bars =
    media.waveform && media.waveform.length >= 8 ? media.waveform : DEFAULT_VOICE_WAVEFORM;

  useEffect(() => {
    setFailed(false);
    setPlaying(false);
    setLoading(false);
    setCurrentTime(0);
    setDuration(media.durationSec ?? 0);
  }, [src, media.durationSec]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = rate;
    }
  }, [rate]);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || !src) return;
    if (playing) {
      el.pause();
      return;
    }
    setFailed(false);
    setLoading(true);
    el.playbackRate = rate;
    void el.play().catch(() => {
      setLoading(false);
      setPlaying(false);
      setFailed(true);
    });
  };

  const handleSeekBar = (idx: number) => {
    const el = audioRef.current;
    if (!el || !src) return;
    const total = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
    if (total > 0) {
      const target = (idx / bars.length) * total;
      try {
        el.currentTime = target;
        setCurrentTime(target);
      } catch {
        // ignore if metadata not yet loaded
      }
    }
    if (!playing) {
      togglePlay();
    }
  };

  const cycleRate = () => {
    setRate((r) => (r === 1 ? 1.5 : r === 1.5 ? 2 : 1));
  };

  const effectiveDuration = duration > 0 ? duration : media.durationSec ?? 0;
  const progress = effectiveDuration > 0 ? Math.min(1, currentTime / effectiveDuration) : 0;
  const timeText = playing || currentTime > 0
    ? formatMediaDuration(currentTime)
    : effectiveDuration > 0
    ? formatMediaDuration(effectiveDuration)
    : "0:00";

  return (
    <div
      className={`flex w-[226px] items-center gap-2.5 px-1.5 py-1 ${
        privacyMode ? "blur-[4px]" : ""
      }`}
    >
      {src && (
        <audio
          ref={audioRef}
          src={src}
          preload="none"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onPlaying={() => {
            setLoading(false);
            setPlaying(true);
            setFailed(false);
          }}
          onPause={() => {
            setPlaying(false);
            setLoading(false);
          }}
          onEnded={() => {
            setPlaying(false);
            setLoading(false);
            setCurrentTime(0);
          }}
          onTimeUpdate={(e) => {
            setCurrentTime(e.currentTarget.currentTime);
          }}
          onError={() => {
            setLoading(false);
            setPlaying(false);
            setFailed(true);
          }}
        />
      )}

      {/* Circular Play / Pause / Retry Button */}
      <button
        type="button"
        disabled={!src}
        onClick={() => {
          if (failed) {
            setFailed(false);
            setRetry((n) => n + 1);
            window.setTimeout(() => togglePlay(), 50);
          } else {
            togglePlay();
          }
        }}
        aria-label={playing ? "Jeda pesan suara" : "Putar pesan suara"}
        style={{
          background:
            "linear-gradient(135deg, var(--t-accent) 0%, var(--t-accent-deep) 100%)",
        }}
        className="grid h-8.5 w-8.5 shrink-0 place-items-center rounded-full text-white shadow-[0_3px_10px_-2px_var(--t-glow)] transition-transform hover:brightness-110 active:scale-92 disabled:opacity-45"
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : failed ? (
          <RefreshCw className="h-3.5 w-3.5" />
        ) : playing ? (
          <Pause className="h-3.5 w-3.5 fill-current" />
        ) : (
          <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
        )}
      </button>

      {/* Interactive Waveform + Time + Speed Pill */}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex h-6 items-center gap-[2.5px]">
          {bars.map((amp, idx) => {
            const filled = idx / bars.length <= progress;
            const heightPct = Math.max(22, Math.min(100, amp));
            return (
              <button
                key={idx}
                type="button"
                onClick={() => handleSeekBar(idx)}
                aria-label={`Lompat ke bagian ${idx + 1}`}
                style={{
                  height: `${heightPct}%`,
                  backgroundColor: filled ? "var(--t-accent-soft)" : undefined,
                }}
                className={`min-w-[2.5px] flex-1 rounded-full transition-colors ${
                  filled ? "" : "bg-white/32 hover:bg-white/55"
                }`}
              />
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-1 text-[10px] text-white/65 tabular-nums">
          <span className="inline-flex items-center gap-1">
            <Mic className="h-2.5 w-2.5 text-[var(--t-accent-soft)]" />
            <span>{failed ? "Gagal muat · Coba lagi" : timeText}</span>
          </span>
          <button
            type="button"
            onClick={cycleRate}
            title="Ubah kecepatan putar"
            className="rounded-full bg-white/[0.12] px-1.5 py-px text-[9.5px] font-bold text-white/85 transition-colors hover:bg-white/[0.22]"
          >
            {rate}x
          </button>
        </div>
      </div>
    </div>
  );
}

function withRetryParam(url: string, retry: number): string {
  if (!url || retry <= 0) return url;
  return `${url}${url.includes("?") ? "&" : "?"}r=${retry}`;
}

function formatClockShort(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  return `${d.getHours().toString().padStart(2, "0")}.${d
    .getMinutes()
    .toString()
    .padStart(2, "0")}`;
}

function formatChatListTime(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startMsg = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startToday - startMsg) / 86_400_000);
  if (dayDiff <= 0) return formatClockShort(ts);
  if (dayDiff === 1) return "Kemarin";
  return new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short" }).format(d);
}

function formatDayDivider(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startMsg = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startToday - startMsg) / 86_400_000);
  if (dayDiff <= 0) return "Hari ini";
  if (dayDiff === 1) return "Kemarin";
  return new Intl.DateTimeFormat("id-ID", {
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(d);
}

function ChatAvatar({
  chat,
  sizeClass = "h-8 w-8",
}: {
  chat: Pick<WhatsappChat, "name" | "avatarUrl" | "isGroup">;
  sizeClass?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [chat.avatarUrl]);

  if (chat.avatarUrl && !failed) {
    return (
      <img
        src={chat.avatarUrl}
        alt=""
        draggable={false}
        onError={() => setFailed(true)}
        className={`${sizeClass} shrink-0 rounded-full object-cover ring-1 ring-white/15`}
      />
    );
  }
  const initials = initialsFromName(chat.name);
  const tint = avatarTintForName(chat.name || "wa");
  return (
    <div
      className={`${sizeClass} grid shrink-0 place-items-center rounded-full text-[11px] font-bold ring-1 ${tint}`}
    >
      {chat.isGroup ? (
        <Users className="h-3.5 w-3.5" />
      ) : initials ? (
        initials
      ) : (
        <User className="h-3.5 w-3.5" />
      )}
    </div>
  );
}

interface LightboxMedia {
  media: WhatsappMedia;
  senderName: string;
  timestamp: number;
}

function MediaMessageContent({
  media,
  privacyMode,
  onOpenLightbox,
}: {
  media: WhatsappMedia;
  privacyMode: boolean;
  onOpenLightbox: () => void;
}) {
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [playingVideo, setPlayingVideo] = useState(false);
  const [videoReady, setVideoReady] = useState(false);

  const fullUrl = useMemo(() => withRetryParam(media.url, retry), [media.url, retry]);
  const hasFullUrl = Boolean(fullUrl);

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [fullUrl]);

  // 0) VOICE NOTE / AUDIO
  if (media.kind === "audio") {
    return <VoiceNotePlayer media={media} privacyMode={privacyMode} />;
  }

  // 1) STICKER (frameless crisp WebP)
  if (media.kind === "sticker") {
    const src = !failed && hasFullUrl ? fullUrl : media.previewUrl || "";
    return (
      <button
        type="button"
        onClick={onOpenLightbox}
        title="Perbesar stiker"
        className={`group relative block overflow-hidden rounded-[12px] p-1 transition-transform active:scale-95 ${
          privacyMode ? "blur-[8px]" : ""
        }`}
      >
        {src ? (
          <img
            src={src}
            alt="Stiker WhatsApp"
            draggable={false}
            onError={() => setFailed(true)}
            className="h-[108px] w-[108px] object-contain drop-shadow-[0_4px_12px_rgba(0,0,0,0.35)]"
          />
        ) : (
          <div className="flex h-[84px] w-[84px] items-center justify-center rounded-[12px] bg-white/[0.08] text-[11px] text-white/60">
            [Stiker]
          </div>
        )}
      </button>
    );
  }

  // 2) IMAGE / PHOTO (instant thumbnail -> smooth HD fade-in + click for Lightbox!)
  if (media.kind === "image") {
    return (
      <div className="flex flex-col gap-1.5">
        <div
          className={`group relative overflow-hidden rounded-[13px] bg-black/35 ${
            privacyMode ? "blur-[8px]" : ""
          }`}
        >
          {/* Blurred thumbnail shown immediately while HD photo downloads */}
          {media.previewUrl && (!loaded || failed || !hasFullUrl) && (
            <img
              src={media.previewUrl}
              alt="Pratinjau foto"
              draggable={false}
              className={`block max-h-[210px] w-[224px] object-cover ${
                !failed && hasFullUrl ? "scale-[1.03] blur-[2px] brightness-90" : ""
              }`}
            />
          )}

          {hasFullUrl && !failed && (
            <img
              src={fullUrl}
              alt={media.caption || "Foto WhatsApp"}
              draggable={false}
              onLoad={() => setLoaded(true)}
              onError={() => setFailed(true)}
              onClick={onOpenLightbox}
              className={`block max-h-[220px] w-full max-w-[244px] cursor-pointer object-cover transition-opacity duration-200 ${
                loaded
                  ? "relative opacity-100"
                  : media.previewUrl
                  ? "absolute inset-0 h-full w-full opacity-0"
                  : "min-h-[120px] w-[220px] opacity-0"
              }`}
            />
          )}

          {/* Subtle loading spinner while HD photo decrypts */}
          {hasFullUrl && !loaded && !failed && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20">
              <Loader2 className="h-5 w-5 animate-spin text-white/90 drop-shadow" />
            </div>
          )}

          {/* Hover expand badge */}
          {(loaded || media.previewUrl) && !failed && (
            <button
              type="button"
              onClick={onOpenLightbox}
              aria-label="Perbesar foto"
              className="absolute top-2 right-2 grid h-7 w-7 place-items-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100 hover:bg-black/75"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          )}

          {/* Fallback retry pill if HD photo failed to download */}
          {(failed || !hasFullUrl) && (
            <div
              className={`${
                media.previewUrl
                  ? "absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/45 to-transparent p-2"
                  : "flex min-h-[96px] w-[210px] flex-col items-center justify-center gap-1.5 p-3"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-white/80">
                  <ImageIcon className="h-3 w-3 shrink-0" />
                  <span>{media.previewUrl ? "Pratinjau foto" : "Foto gagal dimuat"}</span>
                </span>
                {hasFullUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setFailed(false);
                      setLoaded(false);
                      setRetry((n) => n + 1);
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-white/18 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-white/28"
                  >
                    <RefreshCw className="h-2.5 w-2.5" />
                    <span>Muat</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {media.caption && (
          <div className="px-1 text-[12.5px] leading-[1.42] break-words text-white/95">
            {media.caption}
          </div>
        )}
      </div>
    );
  }

  // 3) VIDEO / GIF (thumbnail + play overlay -> inline Range-streaming MP4 + Lightbox!)
  const durationLabel = media.isGif ? "GIF" : formatMediaDuration(media.durationSec);

  return (
    <div className="flex flex-col gap-1.5">
      <div
        className={`group relative overflow-hidden rounded-[13px] bg-black/55 ${
          privacyMode ? "blur-[8px]" : ""
        }`}
      >
        {playingVideo && hasFullUrl && !failed ? (
          <div className="relative w-[244px]">
            <video
              key={fullUrl}
              src={fullUrl}
              controls
              autoPlay
              playsInline
              loop={Boolean(media.isGif)}
              muted={Boolean(media.isGif)}
              onLoadedData={() => setVideoReady(true)}
              onError={() => {
                setFailed(true);
                setVideoReady(false);
              }}
              className="block max-h-[224px] w-full rounded-[13px] bg-black object-contain"
            />
            {!videoReady && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/45">
                <Loader2 className="h-5 w-5 animate-spin text-white" />
              </div>
            )}
            <button
              type="button"
              onClick={onOpenLightbox}
              title="Buka layar penuh"
              aria-label="Perbesar video"
              className="absolute top-2 right-2 grid h-7 w-7 place-items-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-colors hover:bg-black/80"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div className="relative h-[148px] w-[232px]">
            {media.previewUrl ? (
              <img
                src={media.previewUrl}
                alt="Pratinjau video"
                draggable={false}
                className="h-full w-full object-cover brightness-90"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-gradient-to-br from-white/[0.08] to-black/60 text-white/55">
                <Film className="h-6 w-6" />
                <span className="text-[11px]">{media.isGif ? "GIF" : "Video WhatsApp"}</span>
              </div>
            )}

            {/* Center Play Button */}
            {hasFullUrl && !failed ? (
              <button
                type="button"
                onClick={() => {
                  setVideoReady(false);
                  setPlayingVideo(true);
                }}
                aria-label="Putar video"
                className="absolute inset-0 flex items-center justify-center bg-black/22 transition-colors hover:bg-black/35"
              >
                <span className="grid h-11 w-11 place-items-center rounded-full border border-white/25 bg-black/60 text-white shadow-lg backdrop-blur-md transition-transform group-hover:scale-105">
                  <Play className="ml-0.5 h-4.5 w-4.5 fill-current" />
                </span>
              </button>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/55 px-3 text-center">
                <span className="text-[11px] font-medium text-white/85">
                  Video gagal dimuat
                </span>
                {hasFullUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setFailed(false);
                      setVideoReady(false);
                      setRetry((n) => n + 1);
                      setPlayingVideo(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-0.5 text-[10.5px] font-semibold text-white hover:bg-white/30"
                  >
                    <RefreshCw className="h-2.5 w-2.5" />
                    <span>Coba lagi</span>
                  </button>
                )}
              </div>
            )}

            {durationLabel && (
              <span className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-semibold text-white tabular-nums backdrop-blur-sm">
                {durationLabel}
              </span>
            )}

            {hasFullUrl && (
              <button
                type="button"
                onClick={onOpenLightbox}
                title="Perbesar video"
                aria-label="Perbesar video"
                className="absolute top-2 right-2 grid h-7 w-7 place-items-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100 hover:bg-black/80"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {media.caption && (
        <div className="px-1 text-[12.5px] leading-[1.42] break-words text-white/95">
          {media.caption}
        </div>
      )}
    </div>
  );
}

export function PhoneWidget({
  wa,
  selectedJid,
  messages,
  privacyMode = false,
  notifEnabled,
  muteGroups,
  heightClass = "h-[414px]",
  autoFocusReplyNonce = 0,
  onToggleNotif,
  onToggleMuteGroups,
  onSyncMutes,
  onSetChatMute,
  onConnect,
  onDisconnect,
  onSelectChat,
  onSendMessage,
  onMarkRead,
  onPopoutClick,
  onSimulatePreview,
}: PhoneWidgetProps) {
  const inTauri = isTauriRuntime();
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [draft, setDraft] = useState("");
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [syncingMutes, setSyncingMutes] = useState(false);
  const [syncingChat, setSyncingChat] = useState(false);
  const [lightbox, setLightbox] = useState<LightboxMedia | null>(null);

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Close media lightbox on Escape or when switching chats
  useEffect(() => {
    setLightbox(null);
  }, [selectedJid]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightbox(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox]);

  const activeChat = useMemo(
    () => (selectedJid ? wa.chats.find((c) => c.jid === selectedJid) ?? null : null),
    [wa.chats, selectedJid]
  );

  const filteredChats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return wa.chats;
    return wa.chats.filter(
      (c) =>
        c.name.toLowerCase().includes(q) || c.lastMessage.toLowerCase().includes(q)
    );
  }, [wa.chats, searchQuery]);

  // Auto-scroll chat thread to newest message
  useEffect(() => {
    if (!selectedJid) return;
    threadEndRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
  }, [selectedJid, messages.length]);

  // Focus composer when jumping in from a "Balas" notification click
  useEffect(() => {
    if (!selectedJid || autoFocusReplyNonce === 0) return;
    const t = window.setTimeout(() => composerRef.current?.focus(), 80);
    return () => window.clearTimeout(t);
  }, [selectedJid, autoFocusReplyNonce]);

  useEffect(() => {
    if (searchOpen) {
      window.setTimeout(() => searchInputRef.current?.focus(), 40);
    } else {
      setSearchQuery("");
    }
  }, [searchOpen]);

  const isOnline = wa.status === "connected";
  const showQrScreen = wa.status === "qr" || (!isOnline && wa.chats.length === 0);

  const handleSubmitDraft = () => {
    if (!selectedJid || !isOnline) return;
    const text = draft.trim();
    if (!text) return;
    onSendMessage(selectedJid, text);
    setDraft("");
    composerRef.current?.focus();
  };

  // --- STATE 1: NOT LINKED / QR SCAN SCREEN ---
  if (showQrScreen) {
    const isQr = wa.status === "qr" && Boolean(wa.qrDataUrl);
    const isConnecting = wa.status === "connecting";

    return (
      <div
        className={`flex ${heightClass} w-full flex-col justify-between overflow-hidden rounded-[16px] border border-[var(--notch-border)] bg-[var(--notch-surface)] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]`}
      >
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
          {/* Bigger, easy-to-scan QR Code Frame */}
          <div className="flex h-[184px] w-[184px] flex-col items-center justify-center overflow-hidden rounded-[18px] border border-white/[0.14] bg-white/[0.04] shadow-[0_8px_24px_-8px_rgba(0,0,0,0.45)]">
            {isQr && wa.qrDataUrl ? (
              <div className="h-full w-full bg-white p-2.5">
                <img
                  src={wa.qrDataUrl}
                  alt="Kode QR Perangkat Tertaut WhatsApp"
                  draggable={false}
                  className="h-full w-full object-contain"
                />
              </div>
            ) : isConnecting ? (
              <div className="flex flex-col items-center gap-2 text-center">
                <Loader2 className="h-7 w-7 animate-spin text-[var(--t-accent-soft)]" />
                <span className="text-[11.5px] font-medium text-white/75">
                  Menyiapkan QR...
                </span>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2.5 px-4 text-center">
                <div className="grid h-12 w-12 place-items-center rounded-2xl bg-white/[0.08]">
                  <QrCode className="h-6 w-6 text-[var(--t-accent-soft)]" />
                </div>
                <span className="text-[11px] leading-snug text-white/60">
                  Scan QR dari HP untuk baca &amp; balas chat langsung
                </span>
              </div>
            )}
          </div>

          <div className="flex max-w-[330px] flex-col items-center gap-2">
            <div className="flex items-center gap-1.5 text-[14.5px] font-bold text-white">
              <Smartphone className="h-4 w-4 text-[var(--t-accent-soft)]" />
              <span>Tautkan WhatsApp HP</span>
            </div>

            <ol className="flex flex-col gap-1 text-left text-[11.5px] leading-snug text-white/80">
              <li>
                <span className="font-semibold text-[var(--t-accent-soft)]">1.</span> Buka{" "}
                <strong className="font-semibold text-white">WhatsApp</strong> di HP kamu
              </li>
              <li>
                <span className="font-semibold text-[var(--t-accent-soft)]">2.</span> Masuk ke{" "}
                <strong className="font-semibold text-white">Perangkat Tertaut</strong> (Linked Devices)
              </li>
              <li>
                <span className="font-semibold text-[var(--t-accent-soft)]">3.</span> Ketuk{" "}
                <strong className="font-semibold text-white">Tautkan Perangkat</strong> lalu scan QR
              </li>
            </ol>

            {wa.error && (
              <div className="w-full rounded-[10px] border border-amber-400/30 bg-amber-500/12 px-3 py-1.5 text-[11px] leading-snug text-amber-100">
                {wa.error}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {wa.status === "disconnected" ? (
                <button
                  type="button"
                  onClick={onConnect}
                  style={{
                    background:
                      "linear-gradient(135deg, var(--t-accent) 0%, var(--t-accent-deep) 100%)",
                    boxShadow: "0 4px 12px -3px var(--t-glow)",
                  }}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-full px-4 text-[12px] font-bold text-white transition-all hover:brightness-110 active:scale-95"
                >
                  <QrCode className="h-3.5 w-3.5" />
                  <span>Tampilkan Kode QR</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onDisconnect(false)}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-full border border-white/[0.12] bg-white/[0.08] px-4 text-[12px] font-semibold text-white/90 transition-colors hover:bg-white/[0.15]"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Batal</span>
                </button>
              )}

              {!inTauri && onSimulatePreview && (
                <button
                  type="button"
                  onClick={() => onSimulatePreview("connect")}
                  className="inline-flex h-8.5 items-center rounded-full border border-white/[0.12] bg-white/[0.06] px-3.5 text-[11.5px] font-semibold text-white/80 hover:bg-white/[0.14] hover:text-white"
                >
                  Coba Demo
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Footer Privacy Note */}
        <div className="flex items-center justify-between border-t border-white/[0.08] pt-2 text-[10.5px] text-white/55">
          <span>Sesi tersimpan lokal di PC · scan cukup sekali</span>
          <span className="font-medium text-white/70">Linked Device</span>
        </div>
      </div>
    );
  }

  // --- STATE 2: CONNECTED -> ACTIVE CHAT THREAD (Spacious Phone Reference Style) ---
  if (selectedJid && activeChat) {
    return (
      <div
        className={`relative flex ${heightClass} w-full flex-col overflow-hidden rounded-[16px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3.5 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]`}
      >
        {/* Contact Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => onSelectChat(null)}
              aria-label="Kembali ke daftar chat"
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white active:scale-90"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <ChatAvatar chat={activeChat} sizeClass="h-8.5 w-8.5" />

            <div className="min-w-0">
              <div
                className={`truncate text-[14px] font-bold leading-tight text-white ${
                  privacyMode ? "blur-[4px]" : ""
                }`}
              >
                {activeChat.name}
              </div>
              <div className="mt-0.5 text-[10.5px] text-white/55">
                {!isOnline ? (
                  <span className="text-amber-200/85">Offline · hanya baca</span>
                ) : activeChat.isGroup ? (
                  "Grup WhatsApp"
                ) : (
                  "WhatsApp terhubung"
                )}
                {activeChat.muted ? " · Dibisukan" : ""}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setSyncingChat(true);
                void waResyncChat(activeChat.jid).catch(() => {});
                window.setTimeout(() => setSyncingChat(false), 1200);
              }}
              title="Sinkron ulang foto, video & profil chat ini dari HP"
              aria-label="Sinkron ulang chat ini"
              className="grid h-7 w-7 place-items-center rounded-[9px] text-white/65 transition-colors hover:bg-white/10 hover:text-white active:scale-95"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingChat ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() =>
                onSetChatMute(activeChat.jid, !activeChat.muted, activeChat.name)
              }
              title={
                activeChat.muted
                  ? "Aktifkan notifikasi chat ini (sinkron ke WA)"
                  : "Bisukan notifikasi chat ini (sinkron ke WA)"
              }
              aria-label={activeChat.muted ? "Suarakan chat" : "Bisukan chat"}
              className={`grid h-7 w-7 place-items-center rounded-[9px] transition-colors ${
                activeChat.muted
                  ? "bg-white/[0.1] text-amber-200 hover:bg-white/[0.16]"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              {activeChat.muted ? (
                <BellOff className="h-3.5 w-3.5" />
              ) : (
                <Bell className="h-3.5 w-3.5" />
              )}
            </button>
            {activeChat.unreadCount > 0 && (
              <button
                type="button"
                onClick={() => onMarkRead(activeChat.jid)}
                title="Tandai sudah dibaca"
                aria-label="Tandai sudah dibaca"
                className="grid h-7 w-7 place-items-center rounded-[9px] text-white/65 transition-colors hover:bg-white/10 hover:text-white"
              >
                <CheckCheck className="h-3.5 w-3.5" />
              </button>
            )}
            {onPopoutClick && (
              <button
                type="button"
                onClick={onPopoutClick}
                title="Buka di jendela terpisah yang lebih besar"
                aria-label="Buka di jendela terpisah"
                className="grid h-7 w-7 place-items-center rounded-[9px] text-white/65 transition-colors hover:bg-white/10 hover:text-white"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => void waOpenDesktop()}
              title="Buka di WhatsApp Desktop"
              aria-label="Buka di WhatsApp Desktop"
              className="grid h-7 w-7 place-items-center rounded-[9px] text-white/65 transition-colors hover:bg-white/10 hover:text-white"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Scrollable Message Thread */}
        <div className="orbit-scroll flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto py-3 pr-1">
          {messages.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-1.5 text-center text-[12px] text-white/55">
              <MessageSquare className="h-5 w-5 text-white/40" />
              <span>Belum ada riwayat pesan di sesi ini.</span>
              <span className="text-[11px] text-white/45">
                Tulis pesan di bawah untuk langsung mengirim via WhatsApp.
              </span>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const prev = idx > 0 ? messages[idx - 1] : null;
              const curDay = formatDayDivider(msg.timestamp);
              const prevDay = prev ? formatDayDivider(prev.timestamp) : null;
              const showDayDivider = curDay !== prevDay;

              return (
                <div key={msg.id} className="flex flex-col">
                  {showDayDivider && (
                    <div className="my-2 text-center text-[11px] font-medium text-white/48">
                      {curDay}
                    </div>
                  )}

                  <div
                    className={`flex flex-col ${
                      msg.fromMe ? "items-end" : "items-start"
                    }`}
                  >
                    {!msg.fromMe && activeChat.isGroup && (
                      <span
                        className={`mb-1 ml-1 text-[10.5px] font-semibold text-[var(--t-accent-soft)] ${
                          privacyMode ? "blur-[4px]" : ""
                        }`}
                      >
                        {msg.senderName}
                      </span>
                    )}

                    {msg.media?.kind === "sticker" ? (
                      <MediaMessageContent
                        media={msg.media}
                        privacyMode={privacyMode}
                        onOpenLightbox={() =>
                          setLightbox({
                            media: msg.media!,
                            senderName: msg.fromMe ? "Anda" : msg.senderName,
                            timestamp: msg.timestamp,
                          })
                        }
                      />
                    ) : (
                      <div
                        style={
                          msg.fromMe
                            ? {
                                backgroundColor: "var(--t-accent-bg)",
                                borderColor: "var(--t-accent-ring)",
                              }
                            : undefined
                        }
                        className={`max-w-[84%] break-words rounded-[18px] text-[12.5px] leading-[1.42] ${
                          msg.media ? "p-1.5" : "px-3.5 py-2"
                        } ${
                          msg.fromMe
                            ? "rounded-br-[6px] border text-white"
                            : "rounded-bl-[6px] bg-white/[0.09] text-white/95"
                        } ${!msg.media && privacyMode ? "blur-[4px]" : ""}`}
                      >
                        {msg.media ? (
                          <MediaMessageContent
                            media={msg.media}
                            privacyMode={privacyMode}
                            onOpenLightbox={() =>
                              setLightbox({
                                media: msg.media!,
                                senderName: msg.fromMe ? "Anda" : msg.senderName,
                                timestamp: msg.timestamp,
                              })
                            }
                          />
                        ) : (
                          msg.text
                        )}
                      </div>
                    )}

                    <span className="mt-1 px-1 text-[10px] text-white/48 tabular-nums">
                      {msg.fromMe
                        ? `Terkirim ${formatClockShort(msg.timestamp)}`
                        : formatClockShort(msg.timestamp)}
                    </span>
                  </div>
                </div>
              );
            })
          )}
          <div ref={threadEndRef} />
        </div>

        {/* Bottom Pill Message Composer (disabled cleanly while offline) */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmitDraft();
          }}
          className="flex shrink-0 items-center gap-2 pt-2"
        >
          <input
            ref={composerRef}
            type="text"
            value={draft}
            disabled={!isOnline}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              isOnline ? "Pesan..." : "Offline — menunggu koneksi internet..."
            }
            aria-label={`Kirim pesan ke ${activeChat.name}`}
            className={`h-9 flex-1 rounded-full border border-white/[0.11] bg-white/[0.06] px-4 text-[12.5px] text-white placeholder:text-white/45 focus:border-[var(--t-accent-ring)] focus:outline-none ${
              !isOnline ? "cursor-not-allowed opacity-55" : ""
            }`}
          />
          <button
            type="submit"
            disabled={!isOnline || !draft.trim()}
            aria-label="Kirim pesan"
            style={
              isOnline && draft.trim()
                ? {
                    background:
                      "linear-gradient(135deg, var(--t-accent) 0%, var(--t-accent-deep) 100%)",
                  }
                : undefined
            }
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition-all active:scale-90 ${
              isOnline && draft.trim()
                ? "text-white shadow-[0_3px_10px_-2px_var(--t-glow)] hover:brightness-110"
                : "bg-white/[0.08] text-white/38"
            }`}
          >
            <ArrowUp className="h-4 w-4 stroke-[2.4]" />
          </button>
        </form>

        {/* In-App Media Lightbox Viewer (Photo / Video / Sticker) */}
        {lightbox && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Penampil media WhatsApp"
            onClick={() => setLightbox(null)}
            className="absolute inset-0 z-30 flex flex-col bg-black/90 p-3 backdrop-blur-md"
          >
            <div
              className="mb-2 flex shrink-0 items-center justify-between gap-2"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="min-w-0">
                <div className="truncate text-[12.5px] font-bold text-white">
                  {lightbox.senderName}
                </div>
                <div className="text-[10px] text-white/55 tabular-nums">
                  {formatDayDivider(lightbox.timestamp)} · {formatClockShort(lightbox.timestamp)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLightbox(null)}
                aria-label="Tutup penampil media"
                className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/12 text-white transition-colors hover:bg-white/22"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-[12px]"
              onClick={(e) => e.stopPropagation()}
            >
              {lightbox.media.kind === "video" && lightbox.media.url ? (
                <video
                  src={lightbox.media.url}
                  controls
                  autoPlay
                  playsInline
                  loop={Boolean(lightbox.media.isGif)}
                  className="max-h-full max-w-full rounded-[10px] bg-black object-contain"
                />
              ) : (
                <img
                  src={lightbox.media.url || lightbox.media.previewUrl || ""}
                  alt={lightbox.media.caption || "Media WhatsApp"}
                  className="max-h-full max-w-full rounded-[10px] object-contain"
                />
              )}
            </div>

            {lightbox.media.caption && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="mt-2 max-h-[60px] shrink-0 overflow-y-auto rounded-[10px] bg-white/[0.08] px-3 py-1.5 text-center text-[11.5px] leading-snug text-white/90"
              >
                {lightbox.media.caption}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // --- STATE 3: CONNECTED OR OFFLINE CACHED -> CONVERSATIONS LIST ---
  return (
    <div className={`flex ${heightClass} w-full flex-col gap-2 overflow-hidden`}>
      {/* Top Status Bar */}
      <div className="flex shrink-0 items-center justify-between gap-2">
        {isOnline ? (
          <div className="flex min-w-0 items-center gap-2 rounded-[10px] border border-white/[0.09] bg-white/[0.045] px-2.5 py-1">
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.75)]" />
            <span className="truncate text-[11.5px] font-semibold text-white">
              {wa.accountName || "WhatsApp"}
            </span>
            {wa.phoneNumber && (
              <span className="hidden truncate text-[10.5px] text-white/50 sm:inline tabular-nums">
                · {wa.phoneNumber}
              </span>
            )}
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5 rounded-[10px] border border-amber-400/28 bg-amber-500/12 px-2.5 py-1">
            <span
              className={`h-2 w-2 shrink-0 rounded-full bg-amber-400 ${
                wa.status === "connecting" ? "animate-pulse" : ""
              }`}
            />
            <span className="truncate text-[11px] font-semibold text-amber-100">
              {wa.status === "connecting" ? "Offline · Menghubungkan..." : "Offline"}
            </span>
            {wa.status === "disconnected" && (
              <button
                type="button"
                onClick={onConnect}
                className="ml-1 rounded-full bg-amber-400/25 px-2 py-px text-[10px] font-bold text-amber-50 hover:bg-amber-400/38"
              >
                Sambungkan
              </button>
            )}
          </div>
        )}

        <div className="flex shrink-0 items-center gap-1">
          {!inTauri && onSimulatePreview && (
            <>
              <button
                type="button"
                onClick={() => onSimulatePreview("message")}
                title="Simulasi notifikasi pesan masuk"
                className="flex h-7 items-center gap-1 rounded-[9px] border border-white/[0.09] bg-white/[0.045] px-2 text-[10.5px] font-medium text-white/75 hover:bg-white/[0.1] hover:text-white"
              >
                <MessageSquare className="h-3 w-3" />
                <span>Tes Chat</span>
              </button>
              <button
                type="button"
                onClick={() => onSimulatePreview("call")}
                title="Simulasi notifikasi telepon masuk"
                className="flex h-7 items-center gap-1 rounded-[9px] border border-white/[0.09] bg-white/[0.045] px-2 text-[10.5px] font-medium text-white/75 hover:bg-white/[0.1] hover:text-white"
              >
                <PhoneIncoming className="h-3 w-3" />
                <span>Tes Call</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onToggleMuteGroups}
            title={
              muteGroups
                ? "Semua notif grup dibisukan (klik untuk ikut setting mute WA)"
                : "Ikuti setting mute WA (klik untuk bisukan semua notif grup)"
            }
            aria-label="Bisukan semua notifikasi grup"
            style={
              muteGroups
                ? {
                    backgroundColor: "var(--t-accent-bg)",
                    borderColor: "var(--t-accent-ring)",
                    color: "var(--t-accent-text)",
                  }
                : undefined
            }
            className={`flex h-7 items-center gap-1 rounded-[9px] border px-2 text-[10.5px] font-semibold transition-all ${
              muteGroups
                ? ""
                : "border-white/[0.09] bg-white/[0.045] text-white/70 hover:bg-white/[0.1] hover:text-white"
            }`}
          >
            <Users className="h-3 w-3" />
            <span>{muteGroups ? "Grup Bisu" : "Grup"}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSyncingMutes(true);
              onSyncMutes();
              window.setTimeout(() => setSyncingMutes(false), 900);
            }}
            title="Sinkron ulang mute, arsip & foto profil WhatsApp"
            aria-label="Sinkron mute WhatsApp"
            className="grid h-7 w-7 place-items-center rounded-[9px] border border-white/[0.09] bg-white/[0.045] text-white/70 transition-all hover:bg-white/[0.1] hover:text-white active:scale-95"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingMutes ? "animate-spin" : ""}`} />
          </button>

          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            title="Cari chat"
            aria-label="Cari chat"
            style={
              searchOpen
                ? {
                    backgroundColor: "var(--t-accent-bg)",
                    borderColor: "var(--t-accent-ring)",
                    color: "var(--t-accent-text)",
                  }
                : undefined
            }
            className={`grid h-7 w-7 place-items-center rounded-[9px] border transition-all ${
              searchOpen
                ? ""
                : "border-white/[0.09] bg-white/[0.045] text-white/70 hover:bg-white/[0.1] hover:text-white"
            }`}
          >
            <Search className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleNotif}
            title={
              notifEnabled
                ? "Matikan pop-up notifikasi pesan & panggilan"
                : "Aktifkan pop-up notifikasi pesan & panggilan"
            }
            aria-label="Toggle notifikasi WhatsApp"
            className={`grid h-7 w-7 place-items-center rounded-[9px] border transition-all ${
              notifEnabled
                ? "border-white/[0.09] bg-white/[0.045] text-white/75 hover:bg-white/[0.1] hover:text-white"
                : "border-rose-400/30 bg-rose-500/15 text-rose-200"
            }`}
          >
            {notifEnabled ? (
              <Bell className="h-3.5 w-3.5" />
            ) : (
              <BellOff className="h-3.5 w-3.5" />
            )}
          </button>

          {onPopoutClick && (
            <button
              type="button"
              onClick={onPopoutClick}
              title="Buka di jendela terpisah"
              aria-label="Buka di jendela terpisah"
              className="grid h-7 w-7 place-items-center rounded-[9px] border border-white/[0.09] bg-white/[0.045] text-white/70 transition-all hover:bg-white/[0.1] hover:text-white active:scale-95"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setConfirmLogout((v) => !v)}
            title="Putuskan tautan HP"
            aria-label="Putuskan tautan HP"
            className="grid h-7 w-7 place-items-center rounded-[9px] border border-white/[0.09] bg-white/[0.045] text-white/70 transition-all hover:border-rose-400/35 hover:bg-rose-500/15 hover:text-rose-200"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Offline Read-Only Notice Strip */}
      {!isOnline && (
        <div className="flex shrink-0 items-center gap-2 rounded-[10px] border border-amber-400/20 bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] text-amber-100/90">
          <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-300" />
          <span className="truncate">
            Mode offline · menampilkan chat &amp; media tersimpan (otomatis terhubung saat online)
          </span>
        </div>
      )}

      {/* Inline Confirm Logout Strip */}
      {confirmLogout && (
        <div className="flex shrink-0 items-center justify-between gap-2 rounded-[11px] border border-rose-400/30 bg-rose-500/15 px-3 py-1.5 text-[11px]">
          <span className="font-medium text-rose-100">
            Putuskan WhatsApp dari perangkat ini?
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setConfirmLogout(false)}
              className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10.5px] font-semibold text-white/85 hover:bg-white/18"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmLogout(false);
                onDisconnect(true);
              }}
              className="rounded-full bg-rose-500 px-2.5 py-0.5 text-[10.5px] font-bold text-white hover:bg-rose-400"
            >
              Putuskan
            </button>
          </div>
        </div>
      )}

      {/* Optional Search Input */}
      {searchOpen && (
        <div className="relative shrink-0">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-white/45" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari kontak atau isi pesan..."
            className="h-8 w-full rounded-[10px] border border-white/[0.11] bg-white/[0.05] pr-7 pl-8 text-[12px] text-white placeholder:text-white/45 focus:border-[var(--t-accent-ring)] focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Hapus pencarian"
              className="absolute top-1/2 right-2 -translate-y-1/2 text-white/50 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Conversations List */}
      {filteredChats.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 rounded-[14px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-5 text-center">
          <MessageSquare className="h-5 w-5 text-white/45" />
          <div className="text-[12.5px] font-semibold text-white/85">
            {searchQuery.trim() ? "Chat tidak ditemukan" : "Menunggu chat masuk"}
          </div>
          <p className="text-[11px] leading-relaxed text-white/58">
            {searchQuery.trim()
              ? "Coba kata kunci lain."
              : "Riwayat chat terbaru dari HP akan muncul otomatis di sini. Pesan dan panggilan baru juga langsung tampil di bawah kapsul."}
          </p>
        </div>
      ) : (
        <div className="orbit-scroll flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-0.5">
          {filteredChats.map((chat) => {
            const isSilenced = Boolean(chat.muted || chat.archived || (chat.isGroup && muteGroups));
            return (
              <div
                key={chat.jid}
                className="group flex w-full shrink-0 items-center gap-2 rounded-[12px] border border-transparent bg-[var(--notch-surface)] px-2.5 py-1.5 transition-all hover:border-white/[0.12] hover:bg-white/[0.08]"
              >
                <button
                  type="button"
                  onClick={() => onSelectChat(chat.jid)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  <ChatAvatar chat={chat} sizeClass="h-8 w-8" />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={`truncate text-[12.5px] font-semibold leading-tight text-white ${
                            privacyMode ? "blur-[4px]" : ""
                          }`}
                        >
                          {chat.name}
                        </span>
                        {chat.muted && (
                          <BellOff
                            aria-label="Dibisukan di WhatsApp"
                            className="h-3 w-3 shrink-0 text-white/42"
                          />
                        )}
                      </div>
                      <span className="shrink-0 text-[10px] font-medium text-white/48 tabular-nums">
                        {formatChatListTime(chat.lastTimestamp)}
                      </span>
                    </div>

                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <span
                        className={`truncate text-[11.5px] text-white/62 ${
                          privacyMode ? "blur-[4px]" : ""
                        }`}
                      >
                        {chat.lastFromMe && chat.lastMessage ? "Anda: " : ""}
                        {chat.lastMessage || "Ketuk untuk membuka chat"}
                      </span>

                      {chat.unreadCount > 0 && (
                        <span
                          style={
                            !isSilenced
                              ? {
                                  background:
                                    "linear-gradient(135deg, var(--t-accent) 0%, var(--t-accent-deep) 100%)",
                                }
                              : undefined
                          }
                          className={`grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full px-1 text-[10px] font-bold tabular-nums ${
                            isSilenced
                              ? "bg-white/[0.12] text-white/55"
                              : "text-white"
                          }`}
                        >
                          {chat.unreadCount > 99 ? "99+" : chat.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetChatMute(chat.jid, !chat.muted, chat.name);
                  }}
                  title={
                    chat.muted
                      ? `Suarakan ${chat.name} (sinkron ke WA)`
                      : `Bisukan ${chat.name} (sinkron ke WA)`
                  }
                  aria-label={chat.muted ? `Suarakan ${chat.name}` : `Bisukan ${chat.name}`}
                  className={`grid h-6 w-6 shrink-0 place-items-center rounded-md transition-all ${
                    chat.muted
                      ? "text-white/55 hover:bg-white/12 hover:text-white"
                      : "text-white/40 opacity-0 group-hover:opacity-100 hover:bg-white/12 hover:text-white"
                  }`}
                >
                  {chat.muted ? (
                    <BellOff className="h-3 w-3" />
                  ) : (
                    <Bell className="h-3 w-3" />
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
