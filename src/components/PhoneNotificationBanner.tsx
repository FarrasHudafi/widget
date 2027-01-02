import { useEffect, useRef, useState } from "react";
import { BellOff, Phone, PhoneIncoming, PhoneOff, User, Video, X } from "lucide-react";
import type { WhatsappIncomingCall, WhatsappIncomingMessage } from "../types/widgets";

export type PhoneFloatingAlert =
  | { kind: "message"; data: WhatsappIncomingMessage }
  | { kind: "call"; data: WhatsappIncomingCall };

function getInitials(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed || /^\+?[\d\s\-().]+$/.test(trimmed)) return null;
  const cleaned = trimmed.replace(/[^\p{L}\s]/gu, " ").trim();
  if (!cleaned) return null;
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

function formatRelativeNow(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return "sekarang";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m lalu`;
  const d = new Date(ts);
  return `${d.getHours().toString().padStart(2, "0")}.${d
    .getMinutes()
    .toString()
    .padStart(2, "0")}`;
}

interface PhoneNotificationBannerProps {
  alert: PhoneFloatingAlert | null;
  privacyMode?: boolean;
  onReplyMessage: (msg: WhatsappIncomingMessage) => void;
  onMarkReadMessage: (msg: WhatsappIncomingMessage) => void;
  onMuteMessageChat: (msg: WhatsappIncomingMessage) => void;
  onOpenCallApp: (call: WhatsappIncomingCall) => void;
  onRejectCall: (call: WhatsappIncomingCall) => void;
  onDismiss: () => void;
  onHeightChange?: (height: number) => void;
}

export function PhoneNotificationBanner({
  alert,
  privacyMode = false,
  onReplyMessage,
  onMarkReadMessage,
  onMuteMessageChat,
  onOpenCallApp,
  onRejectCall,
  onDismiss,
  onHeightChange,
}: PhoneNotificationBannerProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const hoveredRef = useRef(false);
  const dismissTimerRef = useRef<number | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);

  const currentAvatarUrl = alert?.data.avatarUrl ?? null;
  useEffect(() => {
    setAvatarFailed(false);
  }, [currentAvatarUrl]);

  // Keep native Win32 alert hit-test height accurately matched to card size
  useEffect(() => {
    if (!alert) {
      onHeightChange?.(0);
      return;
    }
    const el = cardRef.current;
    if (!el) return;

    const report = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      onHeightChange?.(h > 0 ? h : 112);
    };
    report();

    const obs = new ResizeObserver(report);
    obs.observe(el);
    return () => {
      obs.disconnect();
      onHeightChange?.(0);
    };
  }, [alert, onHeightChange]);

  // Auto-dismiss incoming message toast after 12s (paused while hovered; calls stay until ended/acted)
  useEffect(() => {
    if (dismissTimerRef.current) {
      window.clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    if (!alert || alert.kind === "call") return;

    const schedule = () => {
      dismissTimerRef.current = window.setTimeout(() => {
        if (hoveredRef.current) {
          schedule();
        } else {
          onDismiss();
        }
      }, 12_000);
    };
    schedule();

    return () => {
      if (dismissTimerRef.current) window.clearTimeout(dismissTimerRef.current);
    };
  }, [alert, onDismiss]);

  if (!alert) return null;

  const isCall = alert.kind === "call";
  const avatarUrl = alert.data.avatarUrl;
  const displayName =
    alert.kind === "message"
      ? alert.data.isGroup
        ? alert.data.chatName
        : alert.data.senderName
      : alert.data.callerName;
  const initials = getInitials(displayName);

  return (
    <div
      ref={cardRef}
      role="status"
      aria-live="polite"
      onMouseEnter={() => {
        hoveredRef.current = true;
      }}
      onMouseLeave={() => {
        hoveredRef.current = false;
      }}
      className="wa-alert-enter pointer-events-auto mt-2 w-[360px] rounded-[22px] border px-3.5 py-3 shadow-[0_14px_30px_-8px_rgba(12,2,8,0.72),0_3px_10px_rgba(12,2,8,0.45)] backdrop-blur-2xl"
      style={{
        background:
          "radial-gradient(88% 120% at 15% 0%, var(--t-glow) 0%, transparent 64%), linear-gradient(180deg, var(--t-top) 0%, var(--t-mid) 100%)",
        borderColor: isCall ? "rgba(52, 211, 153, 0.42)" : "var(--t-rim)",
        boxShadow:
          "0 14px 30px -8px rgba(12,2,8,0.72), inset 0 1px 0 var(--t-rim-top)",
      }}
    >
      <div className="flex items-start gap-3">
        {/* Avatar Circle */}
        <div className="relative shrink-0 pt-0.5">
          {isCall && (
            <span className="pointer-events-none absolute inset-0 animate-ping rounded-full bg-emerald-400/35" />
          )}
          {avatarUrl && !avatarFailed ? (
            <img
              src={avatarUrl}
              alt=""
              draggable={false}
              onError={() => setAvatarFailed(true)}
              className={`relative h-10 w-10 rounded-full object-cover ring-1 ${
                isCall ? "ring-emerald-400/60" : "ring-white/20"
              }`}
            />
          ) : (
            <div
              className={`relative grid h-10 w-10 place-items-center rounded-full text-[13px] font-bold tracking-tight ${
                isCall
                  ? "bg-emerald-500/25 text-emerald-100 ring-1 ring-emerald-400/50"
                  : "bg-white/[0.12] text-white/90 ring-1 ring-white/[0.15]"
              }`}
            >
              {initials ?? <User className="h-4.5 w-4.5" />}
            </div>
          )}
        </div>

        {/* Content & Action Pills */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span
              style={{ color: isCall ? "#6ee7b7" : "var(--t-accent-soft)" }}
              className={`truncate text-[13.5px] font-bold leading-tight ${
                privacyMode ? "blur-[4px]" : ""
              }`}
            >
              {displayName}
            </span>

            <div className="flex shrink-0 items-center gap-1.5">
              <span className="text-[11px] font-medium text-white/55 tabular-nums">
                {isCall ? "Berdering" : formatRelativeNow(alert.data.timestamp)}
              </span>
              <button
                type="button"
                onClick={onDismiss}
                aria-label="Tutup notifikasi"
                className="grid h-5 w-5 place-items-center rounded-full text-white/45 transition-colors hover:bg-white/12 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>

          {alert.kind === "message" ? (
            <>
              <p
                className={`mt-1 line-clamp-2 text-[13px] leading-[1.35] font-medium text-white/92 ${
                  privacyMode ? "blur-[4px]" : ""
                }`}
              >
                {alert.data.isGroup && (
                  <span className="font-semibold text-white/65">
                    {alert.data.senderName}:{" "}
                  </span>
                )}
                {alert.data.text}
              </p>

              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onReplyMessage(alert.data)}
                  style={{
                    background:
                      "linear-gradient(135deg, var(--t-accent) 0%, var(--t-accent-deep) 100%)",
                    boxShadow: "0 4px 12px -3px var(--t-glow)",
                  }}
                  className="rounded-full px-4 py-1.5 text-[12px] font-bold text-white transition-all hover:brightness-110 active:scale-95"
                >
                  Balas
                </button>
                <button
                  type="button"
                  onClick={() => onMarkReadMessage(alert.data)}
                  className="rounded-full border border-white/[0.1] bg-white/[0.1] px-3.5 py-1.5 text-[12px] font-semibold text-white/90 transition-colors hover:bg-white/[0.18] hover:text-white active:scale-95"
                >
                  Tandai dibaca
                </button>
                <button
                  type="button"
                  onClick={() => onMuteMessageChat(alert.data)}
                  title={`Bisukan ${alert.data.isGroup ? "grup" : "chat"} ini di WhatsApp`}
                  aria-label="Bisukan chat ini di WhatsApp"
                  className="grid h-8 w-8 place-items-center rounded-full border border-white/[0.1] bg-white/[0.08] text-white/75 transition-colors hover:bg-white/[0.16] hover:text-white active:scale-95"
                >
                  <BellOff className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="mt-1 flex items-center gap-1.5 text-[12.5px] font-medium text-white/85">
                {alert.data.isVideo ? (
                  <Video className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                ) : (
                  <PhoneIncoming className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                )}
                <span>
                  {alert.data.isVideo
                    ? "Panggilan video masuk · WhatsApp"
                    : "Panggilan suara masuk · WhatsApp"}
                </span>
              </div>

              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenCallApp(alert.data)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500 px-4 py-1.5 text-[12px] font-bold text-emerald-950 transition-all hover:bg-emerald-400 active:scale-95"
                >
                  {alert.data.isVideo ? (
                    <Video className="h-3.5 w-3.5" />
                  ) : (
                    <Phone className="h-3.5 w-3.5" />
                  )}
                  <span>Buka WA</span>
                </button>

                <button
                  type="button"
                  onClick={() => onRejectCall(alert.data)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/35 bg-rose-500/20 px-3.5 py-1.5 text-[12px] font-semibold text-rose-100 transition-colors hover:bg-rose-500/35 active:scale-95"
                >
                  <PhoneOff className="h-3.5 w-3.5" />
                  <span>Tolak</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
