import { Component, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pin, RefreshCw, Smartphone, X } from "lucide-react";
import { DynamicNotch } from "./components/DynamicNotch";
import { NowPlayingCard } from "./components/NowPlayingCard";
import { PhoneWidget } from "./components/PhoneWidget";
import { getThemePresetPalette, loadSavedThemeId } from "./lib/albumColor";
import {
  DEFAULT_MEDIA_STATE,
  DEFAULT_WHATSAPP_STATE,
  getMediaState,
  hideCurrentWidget,
  isTauriRuntime,
  listenMediaState,
  listenWaMessages,
  listenWaPopoutSelect,
  listenWaState,
  mediaNextTrack,
  mediaPlayPause,
  mediaPrevTrack,
  mediaSeek,
  mediaSetMute,
  mediaSetRepeat,
  mediaSetShuffle,
  mediaSetVolume,
  setWidgetAlwaysOnTop,
  waConnect,
  waDisconnect,
  waGetMessages,
  waGetState,
  waMarkRead,
  waSendMessage,
  waSetMute,
  waSyncMutes,
} from "./lib/tauri";
import {
  readStoredBuiltInMedia,
  sendBuiltInMediaControl,
  subscribeBuiltInMedia,
} from "./lib/ytBridge";
import type { NowPlayingState, WhatsappMessage, WhatsappState } from "./types/widgets";

class WidgetErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full w-full items-start justify-center bg-transparent pt-[14px]">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="flex h-[38px] items-center gap-2 rounded-full border border-white/20 bg-[#12141a]/95 px-4 text-[12px] font-semibold text-white shadow-lg"
          >
            <RefreshCw className="h-3.5 w-3.5 text-sky-300" />
            <span>Sela Notch · Klik untuk muat ulang</span>
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function StandaloneNowPlayingWindow({ onPreviewClose }: { onPreviewClose?: () => void }) {
  const [sysMedia, setSysMedia] = useState<NowPlayingState>(DEFAULT_MEDIA_STATE);
  const [builtInMedia, setBuiltInMedia] = useState<NowPlayingState | null>(() =>
    readStoredBuiltInMedia()
  );
  const volumeLockUntilRef = useRef(0);
  const seekLockUntilRef = useRef(0);
  const volumeTimerRef = useRef<number | null>(null);
  const inTauri = isTauriRuntime();

  const applyUpdate = useCallback((fresh: NowPlayingState) => {
    const nowMs = Date.now();
    setSysMedia((prev) => ({
      ...fresh,
      volume: nowMs < volumeLockUntilRef.current ? prev.volume : fresh.volume,
      muted: nowMs < volumeLockUntilRef.current ? prev.muted : fresh.muted,
      positionSec: nowMs < seekLockUntilRef.current ? prev.positionSec : fresh.positionSec,
      positionMs: nowMs < seekLockUntilRef.current ? prev.positionMs : fresh.positionMs,
      capturedAtMs: nowMs < seekLockUntilRef.current ? prev.capturedAtMs : fresh.capturedAtMs,
    }));
  }, []);

  useEffect(() => {
    const unsub = subscribeBuiltInMedia((incoming) => {
      setBuiltInMedia(incoming);
    });
    sendBuiltInMediaControl({ type: "requestSync" });
    return unsub;
  }, []);

  useEffect(() => {
    void getMediaState().then(applyUpdate).catch(() => {});
    if (!inTauri) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void listenMediaState((fresh) => {
      if (active) applyUpdate(fresh);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, [inTauri, applyUpdate]);

  useEffect(() => {
    return () => {
      if (volumeTimerRef.current) window.clearTimeout(volumeTimerRef.current);
    };
  }, []);

  const usingBuiltIn = builtInMedia !== null && builtInMedia.hasSession;
  const media: NowPlayingState = usingBuiltIn
    ? {
        ...builtInMedia,
        volume: sysMedia.volume,
        muted: sysMedia.muted,
        outputDevice: sysMedia.outputDevice,
        outputDeviceFull: sysMedia.outputDeviceFull,
      }
    : sysMedia;

  const handlePlayPause = async () => {
    if (usingBuiltIn) {
      sendBuiltInMediaControl({ type: "playPause" });
      return;
    }
    if (inTauri) {
      if (!sysMedia.hasSession) return;
      setSysMedia((prev) => ({ ...prev, isPlaying: !prev.isPlaying }));
      try {
        applyUpdate(await mediaPlayPause());
      } catch {
        // ignore
      }
    } else {
      setSysMedia((prev) => ({ ...prev, isPlaying: !prev.isPlaying }));
    }
  };

  const handleStep = async (dir: 1 | -1) => {
    if (usingBuiltIn) {
      sendBuiltInMediaControl({ type: dir === 1 ? "next" : "prev" });
      return;
    }
    if (!inTauri || !sysMedia.hasSession) return;
    try {
      applyUpdate(dir === 1 ? await mediaNextTrack() : await mediaPrevTrack());
    } catch {
      // ignore
    }
  };

  const handleSeek = (sec: number) => {
    if (usingBuiltIn) {
      setBuiltInMedia((prev) =>
        prev
          ? {
              ...prev,
              positionSec: sec,
              positionMs: sec * 1000,
              capturedAtMs: prev.isPlaying ? Date.now() : 0,
            }
          : prev
      );
      sendBuiltInMediaControl({ type: "seek", sec });
      return;
    }
    if (!sysMedia.hasSession || sysMedia.durationSec <= 0) return;
    seekLockUntilRef.current = Date.now() + 1300;
    setSysMedia((prev) => ({
      ...prev,
      positionSec: sec,
      positionMs: sec * 1000,
      capturedAtMs: prev.isPlaying ? Date.now() : 0,
    }));
    if (inTauri) {
      void mediaSeek(sec).then(applyUpdate).catch(() => {});
    }
  };

  const handleVolume = (val: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(val)));
    volumeLockUntilRef.current = Date.now() + 550;
    setSysMedia((prev) => ({ ...prev, volume: clamped, muted: clamped === 0 }));
    if (!inTauri) return;
    if (volumeTimerRef.current) window.clearTimeout(volumeTimerRef.current);
    volumeTimerRef.current = window.setTimeout(() => {
      void mediaSetVolume(clamped).catch(() => {});
    }, 28);
  };

  const handleToggleMute = async () => {
    const nextMuted = !sysMedia.muted;
    volumeLockUntilRef.current = Date.now() + 600;
    setSysMedia((prev) => ({ ...prev, muted: nextMuted }));
    if (inTauri) {
      try {
        applyUpdate(await mediaSetMute(nextMuted));
      } catch {
        // ignore
      }
    }
  };

  const handleToggleShuffle = async () => {
    if (usingBuiltIn) {
      sendBuiltInMediaControl({ type: "shuffle" });
      return;
    }
    if (!sysMedia.hasSession) return;
    const next = !sysMedia.shuffle;
    setSysMedia((prev) => ({ ...prev, shuffle: next }));
    if (inTauri) {
      try {
        applyUpdate(await mediaSetShuffle(next));
      } catch {
        // ignore
      }
    }
  };

  const handleCycleRepeat = async () => {
    if (usingBuiltIn) {
      sendBuiltInMediaControl({ type: "repeat" });
      return;
    }
    if (!sysMedia.hasSession) return;
    const next =
      sysMedia.repeatMode === "none"
        ? "list"
        : sysMedia.repeatMode === "list"
        ? "track"
        : "none";
    setSysMedia((prev) => ({ ...prev, repeatMode: next }));
    if (inTauri) {
      try {
        applyUpdate(await mediaSetRepeat(next));
      } catch {
        // ignore
      }
    }
  };

  return (
    <NowPlayingCard
      variant="popout"
      media={media}
      onPlayPause={() => void handlePlayPause()}
      onPrev={() => void handleStep(-1)}
      onNext={() => void handleStep(1)}
      onToggleShuffle={() => void handleToggleShuffle()}
      onCycleRepeat={() => void handleCycleRepeat()}
      onSeek={handleSeek}
      onVolumeChange={handleVolume}
      onToggleMute={() => void handleToggleMute()}
      onPreviewClose={onPreviewClose}
    />
  );
}

function StandalonePhoneWindow() {
  const [wa, setWa] = useState<WhatsappState>(DEFAULT_WHATSAPP_STATE);
  const [messagesByJid, setMessagesByJid] = useState<Record<string, WhatsappMessage[]>>({});
  const [selectedJid, setSelectedJid] = useState<string | null>(null);
  const [pinned, setPinned] = useState(true);
  const [themeId, setThemeId] = useState(() => loadSavedThemeId());
  const [notifEnabled, setNotifEnabled] = useState(() => {
    try {
      return localStorage.getItem("orbit_notch_wa_notif_v1") !== "0";
    } catch {
      return true;
    }
  });
  const [muteGroups, setMuteGroups] = useState(() => {
    try {
      return localStorage.getItem("orbit_notch_wa_mute_groups_v1") === "1";
    } catch {
      return false;
    }
  });
  const [focusNonce, setFocusNonce] = useState(0);

  // Stay synced with theme & notification preferences changed from DynamicNotch
  useEffect(() => {
    const onStorage = () => {
      setThemeId(loadSavedThemeId());
      try {
        setNotifEnabled(localStorage.getItem("orbit_notch_wa_notif_v1") !== "0");
        setMuteGroups(localStorage.getItem("orbit_notch_wa_mute_groups_v1") === "1");
      } catch {
        // ignore
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const handleSelectChat = useCallback((jid: string | null) => {
    setSelectedJid(jid);
    if (!jid) return;
    void waMarkRead(jid).catch(() => {});
    void waGetMessages(jid)
      .then((msgs) => {
        if (msgs.length > 0) {
          setMessagesByJid((prev) => ({ ...prev, [jid]: msgs }));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const syncNow = () => {
      void waGetState().then(setWa).catch(() => {});
    };
    syncNow();
    window.addEventListener("focus", syncNow);

    let active = true;
    const unlisteners: Array<() => void> = [];

    void listenWaState((fresh) => {
      if (active) setWa(fresh);
    }).then((fn) => {
      if (active) unlisteners.push(fn);
      else fn();
    });

    void listenWaMessages(({ jid, messages }) => {
      if (active) setMessagesByJid((prev) => ({ ...prev, [jid]: messages }));
    }).then((fn) => {
      if (active) unlisteners.push(fn);
      else fn();
    });

    void listenWaPopoutSelect((jid) => {
      if (!active) return;
      syncNow();
      handleSelectChat(jid);
      setFocusNonce((n) => n + 1);
    }).then((fn) => {
      if (active) unlisteners.push(fn);
      else fn();
    });

    return () => {
      active = false;
      window.removeEventListener("focus", syncNow);
      unlisteners.forEach((fn) => fn());
    };
  }, [handleSelectChat]);

  const handleSend = useCallback((jid: string, text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const nowTs = Date.now();
    setMessagesByJid((prev) => ({
      ...prev,
      [jid]: [
        ...(prev[jid] ?? []),
        {
          id: `pop-${nowTs}`,
          jid,
          fromMe: true,
          senderName: "Anda",
          text: trimmed,
          timestamp: nowTs,
          status: "sending",
        },
      ],
    }));
    void waSendMessage(jid, trimmed).catch(() => {});
  }, []);

  const pal = getThemePresetPalette(themeId);
  const themeVars = {
    "--t-top": pal.surfaceTop,
    "--t-mid": pal.surfaceMid,
    "--t-bottom": pal.surfaceBottom,
    "--t-dock": pal.dockBg,
    "--t-glow": pal.glow,
    "--t-rim": pal.rim,
    "--t-rim-top": pal.rimTop,
    "--t-accent": pal.accent,
    "--t-accent-deep": pal.accentDeep,
    "--t-accent-soft": pal.accentSoft,
    "--t-accent-bg": pal.accentBg,
    "--t-accent-ring": pal.accentRing,
    "--t-accent-text": pal.accentText,
  } as React.CSSProperties;

  return (
    <div style={themeVars} className="flex h-full w-full items-center justify-center p-3">
      <section className="notch-bg-panel flex h-full w-full flex-col overflow-hidden rounded-[24px] p-3.5 shadow-[0_20px_40px_-10px_rgba(0,0,0,0.68)]">
        {/* Draggable Header mirroring the reference Phone window */}
        <header
          data-tauri-drag-region
          className="mb-2.5 flex shrink-0 cursor-grab items-center justify-between gap-2 px-0.5 active:cursor-grabbing"
        >
          <div
            data-tauri-drag-region
            className="pointer-events-none flex items-center gap-2"
          >
            <Smartphone className="h-4 w-4 text-[var(--t-accent-soft)]" />
            <span className="text-[15px] font-bold tracking-[-0.015em] text-white">
              WhatsApp
            </span>
          </div>

          <div
            className="flex items-center gap-1.5"
            onMouseDown={(e) => e.stopPropagation()}
          >
            {wa.status === "connected" ? (
              <span className="mr-1 inline-flex items-center gap-1.5 text-[11px] font-medium text-white/65">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Terhubung
              </span>
            ) : wa.chats.length > 0 && wa.status !== "qr" ? (
              <span className="mr-1 inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-200/85">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
                Offline
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => {
                const next = !pinned;
                setPinned(next);
                void setWidgetAlwaysOnTop(next);
              }}
              title={pinned ? "Lepas Always on Top" : "Sematkan di atas jendela lain"}
              aria-label="Toggle always on top"
              style={
                pinned
                  ? {
                      backgroundColor: "var(--t-accent-bg)",
                      color: "var(--t-accent-text)",
                    }
                  : undefined
              }
              className={`grid h-7 w-7 place-items-center rounded-lg transition-colors ${
                pinned ? "" : "text-white/60 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Pin className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void hideCurrentWidget()}
              title="Tutup jendela WhatsApp"
              aria-label="Tutup jendela WhatsApp"
              className="grid h-7 w-7 place-items-center rounded-lg text-white/65 transition-colors hover:bg-white/12 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1">
          <PhoneWidget
            wa={wa}
            selectedJid={selectedJid}
            messages={selectedJid ? messagesByJid[selectedJid] ?? [] : []}
            notifEnabled={notifEnabled}
            muteGroups={muteGroups}
            heightClass="h-full"
            autoFocusReplyNonce={focusNonce}
            onToggleNotif={() => {
              const next = !notifEnabled;
              setNotifEnabled(next);
              try {
                localStorage.setItem("orbit_notch_wa_notif_v1", next ? "1" : "0");
              } catch {
                // ignore
              }
            }}
            onToggleMuteGroups={() => {
              const next = !muteGroups;
              setMuteGroups(next);
              try {
                localStorage.setItem("orbit_notch_wa_mute_groups_v1", next ? "1" : "0");
              } catch {
                // ignore
              }
            }}
            onSyncMutes={() => void waSyncMutes().catch(() => {})}
            onSetChatMute={(jid, muted) => void waSetMute(jid, muted).catch(() => {})}
            onConnect={() => void waConnect().then(setWa).catch(() => {})}
            onDisconnect={(logout) => void waDisconnect(logout).then(setWa).catch(() => {})}
            onSelectChat={handleSelectChat}
            onSendMessage={handleSend}
            onMarkRead={(jid) => void waMarkRead(jid).catch(() => {})}
          />
        </div>
      </section>
    </div>
  );
}

export default function App() {
  const windowParam = useMemo(
    () => new URLSearchParams(window.location.search).get("window"),
    []
  );
  const [showPreviewPopout, setShowPreviewPopout] = useState(false);

  // Standalone pop-out Now Playing Tauri window (?window=now-playing)
  if (windowParam === "now-playing") {
    return (
      <WidgetErrorBoundary>
        <main className="h-full w-full bg-transparent">
          <StandaloneNowPlayingWindow />
        </main>
      </WidgetErrorBoundary>
    );
  }

  // Standalone draggable pop-out WhatsApp Phone window (?window=whatsapp)
  if (windowParam === "whatsapp") {
    return (
      <WidgetErrorBoundary>
        <main className="h-full w-full bg-transparent">
          <StandalonePhoneWindow />
        </main>
      </WidgetErrorBoundary>
    );
  }

  // Native Tauri Dynamic Notch window
  if (isTauriRuntime()) {
    return (
      <WidgetErrorBoundary>
        <main className="flex h-full w-full items-start justify-center bg-transparent">
          <DynamicNotch />
        </main>
      </WidgetErrorBoundary>
    );
  }

  // Browser preview (`npm run dev`)
  return (
    <main className="notch-preview-desktop relative flex h-full w-full flex-col items-center">
      <DynamicNotch onPreviewPopout={() => setShowPreviewPopout((v) => !v)} />

      {showPreviewPopout && (
        <div className="mt-6">
          <StandaloneNowPlayingWindow onPreviewClose={() => setShowPreviewPopout(false)} />
        </div>
      )}

      <p className="pointer-events-none mt-auto mb-8 rounded-full bg-black/30 px-4 py-1.5 text-[12px] font-medium text-white/90 backdrop-blur-md">
        Hover kapsul di atas untuk membuka Ringkasan · klik Pop-out di tab Musik untuk widget terpisah
      </p>
    </main>
  );
}
