import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Bell,
  BellOff,
  CheckCheck,
  ChevronLeft,
  ExternalLink,
  Loader2,
  LogOut,
  Maximize2,
  MessageSquare,
  PhoneIncoming,
  QrCode,
  RefreshCw,
  Search,
  Smartphone,
  Users,
  X,
} from "lucide-react";
import { isTauriRuntime, waOpenDesktop } from "../lib/tauri";
import type { WhatsappChat, WhatsappMessage, WhatsappState } from "../types/widgets";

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

function initialsFromName(name: string): string {
  const cleaned = name.replace(/[^\p{L}\p{N}\s]/gu, " ").trim();
  if (!cleaned) return "WA";
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return cleaned.slice(0, 2).toUpperCase();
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
  if (chat.avatarUrl) {
    return (
      <img
        src={chat.avatarUrl}
        alt=""
        draggable={false}
        className={`${sizeClass} shrink-0 rounded-full object-cover ring-1 ring-white/15`}
      />
    );
  }
  return (
    <div
      className={`${sizeClass} grid shrink-0 place-items-center rounded-full bg-white/[0.11] text-[11px] font-bold text-white/90 ring-1 ring-white/[0.14]`}
    >
      {chat.isGroup ? <Users className="h-3.5 w-3.5 text-white/80" /> : initialsFromName(chat.name)}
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

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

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

  const handleSubmitDraft = () => {
    if (!selectedJid) return;
    const text = draft.trim();
    if (!text) return;
    onSendMessage(selectedJid, text);
    setDraft("");
    composerRef.current?.focus();
  };

  // --- STATE 1: NOT CONNECTED / QR LINKED DEVICE SCREEN ---
  if (wa.status !== "connected") {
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
        className={`flex ${heightClass} w-full flex-col overflow-hidden rounded-[16px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3.5 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]`}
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
                {activeChat.isGroup ? "Grup WhatsApp" : "WhatsApp terhubung"}
                {activeChat.muted ? " · Dibisukan" : ""}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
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

                    <div
                      style={
                        msg.fromMe
                          ? {
                              backgroundColor: "var(--t-accent-bg)",
                              borderColor: "var(--t-accent-ring)",
                            }
                          : undefined
                      }
                      className={`max-w-[82%] break-words rounded-[18px] px-3.5 py-2 text-[12.5px] leading-[1.42] ${
                        msg.fromMe
                          ? "rounded-br-[6px] border text-white"
                          : "rounded-bl-[6px] bg-white/[0.09] text-white/95"
                      } ${privacyMode ? "blur-[4px]" : ""}`}
                    >
                      {msg.text}
                    </div>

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

        {/* Bottom Pill Message Composer (matching Reference Phone UI) */}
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
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Pesan..."
            aria-label={`Kirim pesan ke ${activeChat.name}`}
            className="h-9 flex-1 rounded-full border border-white/[0.11] bg-white/[0.06] px-4 text-[12.5px] text-white placeholder:text-white/45 focus:border-[var(--t-accent-ring)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label="Kirim pesan"
            style={
              draft.trim()
                ? {
                    background:
                      "linear-gradient(135deg, var(--t-accent) 0%, var(--t-accent-deep) 100%)",
                  }
                : undefined
            }
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition-all active:scale-90 ${
              draft.trim()
                ? "text-white shadow-[0_3px_10px_-2px_var(--t-glow)] hover:brightness-110"
                : "bg-white/[0.08] text-white/38"
            }`}
          >
            <ArrowUp className="h-4 w-4 stroke-[2.4]" />
          </button>
        </form>
      </div>
    );
  }

  // --- STATE 3: CONNECTED -> CONVERSATIONS LIST ---
  return (
    <div className={`flex ${heightClass} w-full flex-col gap-2 overflow-hidden`}>
      {/* Top Status Bar */}
      <div className="flex shrink-0 items-center justify-between gap-2">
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
            title="Sinkron ulang daftar mute & arsip dari WhatsApp"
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
