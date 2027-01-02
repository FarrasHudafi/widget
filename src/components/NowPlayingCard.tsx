import { useCallback, useEffect, useRef, useState } from "react";
import {
  ExternalLink,
  Maximize2,
  MicVocal,
  Minimize2,
  MonitorUp,
  Music2,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  Search,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  Tv,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  DEFAULT_ADAPTIVE_PALETTE,
  extractAdaptivePalette,
  type AdaptiveGlassPalette,
} from "../lib/albumColor";
import {
  fetchSongLyrics,
  findActiveLyricIndex,
  type LyricsResult,
} from "../lib/lyrics";
import {
  dismissNowPlayingPopout,
  hideCurrentWidget,
  isPopoutVisible,
  isTauriRuntime,
  listenPopoutVisibility,
  mediaCycleSession,
  openNowPlayingPopout,
  resolveYoutubeVideoId,
  setWidgetAlwaysOnTop,
  setWidgetSize,
  stopVideoPreview,
  syncVideoPreview,
  type VideoCropMode,
  type VideoPreviewStatus,
} from "../lib/tauri";
import type { NowPlayingState } from "../types/widgets";

interface NowPlayingCardProps {
  variant: "embedded" | "popout";
  media: NowPlayingState;
  privacyMode?: boolean;
  onPlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onSeek: (sec: number) => void;
  onVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  onPreviewClose?: () => void;
  onPopoutClick?: () => void;
  onSearchClick?: () => void;
}

const POPOUT_WIDTH = 448;
const YT_SUPPORTED_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

function nearestYtRate(target: number): number {
  let best = 1;
  let bestDiff = Infinity;
  for (const r of YT_SUPPORTED_RATES) {
    const diff = Math.abs(r - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = r;
    }
  }
  return best;
}

function formatTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function DefaultPlanetArt({ className }: { className: string }) {
  return (
    <div
      className={`relative shrink-0 overflow-hidden bg-gradient-to-br from-[#162038] via-[#0e1424] to-[#1e3a5f] ring-1 ring-white/15 shadow-[0_6px_16px_rgba(0,0,0,0.4)] ${className}`}
    >
      <svg viewBox="0 0 80 80" className="h-full w-full" aria-hidden="true">
        <circle cx="15" cy="18" r="1" fill="#e0f2fe" opacity="0.68" />
        <circle cx="62" cy="14" r="1.2" fill="#bae6fd" opacity="0.75" />
        <circle cx="24" cy="64" r="0.9" fill="#93c5fd" opacity="0.55" />
        <circle cx="67" cy="59" r="1" fill="#ffffff" opacity="0.5" />
        <circle cx="48" cy="16" r="0.8" fill="#ffffff" opacity="0.4" />
        <path
          d="M 10 40 A 30 8.5 0 0 1 70 40"
          fill="none"
          stroke="rgba(224,242,254,0.6)"
          strokeWidth="1.6"
        />
        <defs>
          <radialGradient id="npPlanetGrad" cx="38%" cy="32%" r="65%">
            <stop offset="0%" stopColor="#e0f2fe" />
            <stop offset="65%" stopColor="#60a5fa" />
            <stop offset="100%" stopColor="#1d4ed8" />
          </radialGradient>
        </defs>
        <circle cx="40" cy="40" r="17.5" fill="url(#npPlanetGrad)" />
        <path
          d="M 10 40 A 30 8.5 0 0 0 70 40"
          fill="none"
          stroke="rgba(240,249,255,0.9)"
          strokeWidth="1.8"
        />
      </svg>
    </div>
  );
}

export function NowPlayingCard({
  variant,
  media,
  privacyMode = false,
  onPlayPause,
  onPrev,
  onNext,
  onToggleShuffle,
  onCycleRepeat,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onPreviewClose,
  onPopoutClick,
  onSearchClick,
}: NowPlayingCardProps) {
  const [adaptiveEnabled, setAdaptiveEnabled] = useState(true);
  const [opacity, setOpacity] = useState(0.95);
  const [palette, setPalette] = useState<AdaptiveGlassPalette>(DEFAULT_ADAPTIVE_PALETTE);

  // Pop-out & drawer modes ("none" | "lyrics" | "video")
  const isBrowserSource = /^(brave|chrome|edge|firefox|opera)$/i.test(media.sourceApp.trim());
  const isVideoSource = /^(brave|chrome|edge|firefox|opera|vlc|media player)$/i.test(
    media.sourceApp.trim()
  );
  const [pinned, setPinned] = useState(true);
  const [compact, setCompact] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [drawerMode, setDrawerMode] = useState<"none" | "lyrics" | "video">(() =>
    variant === "popout" ? (isVideoSource ? "video" : "lyrics") : "none"
  );
  const [videoEngine, setVideoEngine] = useState<"youtube" | "mirror">(() =>
    /^(vlc|media player)$/i.test(media.sourceApp.trim()) ? "mirror" : "youtube"
  );
  const [cropMode, setCropMode] = useState<VideoCropMode>(() =>
    /^(vlc|media player)$/i.test(media.sourceApp.trim()) ? "full" : "youtube"
  );
  const [videoStatus, setVideoStatus] = useState<VideoPreviewStatus | null>(null);
  const [ytVideoId, setYtVideoId] = useState<string | null>(null);
  const [ytStartSec, setYtStartSec] = useState<number>(0);
  const [ytInitialAutoplay, setYtInitialAutoplay] = useState<number>(1);
  const [ytLoading, setYtLoading] = useState<boolean>(false);
  const [ytSyncStatus, setYtSyncStatus] = useState<"connecting" | "syncing" | "live">("connecting");
  const [popoutVisible, setPopoutVisible] = useState<boolean>(() => !isTauriRuntime());
  const manualOverrideRef = useRef<string>("");
  const ytIframeRef = useRef<HTMLIFrameElement | null>(null);
  const ytConnectedRef = useRef<boolean>(false);
  const ytInitialSyncedRef = useRef<boolean>(false);
  const ytCurrentTimeRef = useRef<number | null>(null);
  const ytPlayerStateRef = useRef<number>(-1);
  const ytPlaybackRateRef = useRef<number>(1);
  const lastYtDriftSeekRef = useRef<number>(0);
  const ytSeekLeadRef = useRef<number>(0.55);
  const ytSeekSentAtRef = useRef<number>(0);
  const prevMediaClockRef = useRef<{ sec: number; atMs: number; key: string } | null>(null);

  // Scrubber drag state (prevents seek spam while dragging!)
  const [scrubPos, setScrubPos] = useState<number | null>(null);
  const scrubPosRef = useRef<number | null>(null);
  const scrubbingRef = useRef<boolean>(false);

  const showLyrics = drawerMode === "lyrics";
  const showVideo = drawerMode === "video";

  // Sub-second accurate playback clock anchored to Rust's millisecond SMTC capture + real playback rate
  const mediaTimingRef = useRef({
    positionSec: media.positionSec,
    positionMs: media.positionMs,
    capturedAtMs: media.capturedAtMs,
    playbackRate: (media.playbackRateX100 || 100) / 100,
    durationSec: media.durationSec,
    isPlaying: media.isPlaying,
    hasSession: media.hasSession,
  });
  mediaTimingRef.current = {
    positionSec: media.positionSec,
    positionMs: media.positionMs,
    capturedAtMs: media.capturedAtMs,
    playbackRate: (media.playbackRateX100 || 100) / 100,
    durationSec: media.durationSec,
    isPlaying: media.isPlaying,
    hasSession: media.hasSession,
  };

  const getExactPlaybackSec = useCallback((): number => {
    const m = mediaTimingRef.current;
    if (!m.hasSession) return 0;
    const baseMs = m.positionMs > 0 ? m.positionMs : m.positionSec * 1000;
    let exactSec = baseMs / 1000;
    if (m.isPlaying && m.capturedAtMs > 0) {
      const elapsedMs = Math.max(0, Math.min(12000, Date.now() - m.capturedAtMs));
      exactSec += (elapsedMs / 1000) * m.playbackRate;
    }
    return m.durationSec > 0 ? Math.min(m.durationSec, exactSec) : exactSec;
  }, []);

  // Synced lyrics & video viewport refs
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [smoothPos, setSmoothPos] = useState(() => getExactPlaybackSec());
  const activeLineRef = useRef<HTMLButtonElement | null>(null);
  const popoutSectionRef = useRef<HTMLElement | null>(null);
  const videoBoxRef = useRef<HTMLDivElement | null>(null);
  const lastPopoutHeightRef = useRef<number>(0);

  const postYtCommand = useCallback((func: string, args: unknown[] = []) => {
    const win = ytIframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(
      JSON.stringify({ event: "command", func, args, id: 1, channel: "widget" }),
      "*"
    );
  }, []);

  const setYtRate = useCallback(
    (rate: number) => {
      const snapped = nearestYtRate(rate);
      if (ytPlaybackRateRef.current === snapped) return;
      ytPlaybackRateRef.current = snapped;
      postYtCommand("setPlaybackRate", [snapped]);
    },
    [postYtCommand]
  );

  const seekYoutubeWithLead = useCallback(
    (targetSec: number) => {
      const m = mediaTimingRef.current;
      const now = Date.now();
      lastYtDriftSeekRef.current = now;
      ytSeekSentAtRef.current = now;
      const baseRate = nearestYtRate(m.playbackRate);
      setYtRate(baseRate);
      const lead = m.isPlaying ? ytSeekLeadRef.current * m.playbackRate : 0;
      const clamped =
        m.durationSec > 0
          ? Math.max(0, Math.min(m.durationSec, targetSec + lead))
          : Math.max(0, targetSec + lead);
      postYtCommand("seekTo", [clamped, true]);
      postYtCommand("mute");
      setYtSyncStatus("syncing");
    },
    [postYtCommand, setYtRate]
  );

  const commitScrubSeek = useCallback(
    (sec: number) => {
      const clamped = Math.max(
        0,
        mediaTimingRef.current.durationSec > 0
          ? Math.min(mediaTimingRef.current.durationSec, Math.floor(sec))
          : Math.floor(sec)
      );
      setSmoothPos(clamped);
      onSeek(clamped);
      if (variant === "popout" && showVideo && videoEngine === "youtube" && ytVideoId) {
        seekYoutubeWithLead(clamped);
      }
    },
    [onSeek, variant, showVideo, videoEngine, ytVideoId, seekYoutubeWithLead]
  );

  // Release scrubber cleanly even if pointer leaves slider track before mouseup
  useEffect(() => {
    const finishScrub = () => {
      if (!scrubbingRef.current) return;
      scrubbingRef.current = false;
      const target = scrubPosRef.current;
      scrubPosRef.current = null;
      setScrubPos(null);
      if (target !== null) {
        commitScrubSeek(target);
      }
    };

    window.addEventListener("pointerup", finishScrub);
    window.addEventListener("pointercancel", finishScrub);
    return () => {
      window.removeEventListener("pointerup", finishScrub);
      window.removeEventListener("pointercancel", finishScrub);
    };
  }, [commitScrubSeek]);

  // Auto-select Video for browser/VLC vs Lyrics for Spotify/Music whenever track/app changes
  useEffect(() => {
    if (variant !== "popout" || !media.hasSession) return;
    const trackKey = `${media.sourceApp}|${media.title}`;
    if (manualOverrideRef.current === trackKey) return;

    if (isVideoSource) {
      setDrawerMode("video");
      setVideoEngine(isBrowserSource ? "youtube" : "mirror");
      setCropMode(/^(vlc|media player)$/i.test(media.sourceApp.trim()) ? "full" : "youtube");
    } else {
      setDrawerMode("lyrics");
    }
  }, [variant, media.hasSession, media.sourceApp, media.title, isVideoSource, isBrowserSource]);

  // Track whether standalone pop-out window is currently visible so hidden window uses 0% video/CPU
  useEffect(() => {
    if (variant !== "popout") return;
    if (!isTauriRuntime()) {
      setPopoutVisible(true);
      return;
    }

    let alive = true;
    let unlisten: (() => void) | undefined;

    void isPopoutVisible()
      .then((v) => {
        if (alive) setPopoutVisible(v);
      })
      .catch(() => {});

    void listenPopoutVisibility((v) => {
      if (alive) setPopoutVisible(v);
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      alive = false;
      if (unlisten) unlisten();
    };
  }, [variant]);

  // Resolve real YouTube videoId in Rust (works even when Brave/Chrome is minimized!)
  useEffect(() => {
    if (variant !== "popout") return;
    if (!popoutVisible || !showVideo || videoEngine !== "youtube" || !media.hasSession) {
      if (!popoutVisible) {
        setYtVideoId(null);
        setYtLoading(false);
        ytConnectedRef.current = false;
      }
      return;
    }

    let cancelled = false;
    setYtLoading(true);
    setYtVideoId(null);
    setYtSyncStatus("connecting");
    ytConnectedRef.current = false;
    ytInitialSyncedRef.current = false;
    ytCurrentTimeRef.current = null;
    ytPlayerStateRef.current = -1;
    ytPlaybackRateRef.current = 1;
    ytSeekSentAtRef.current = 0;

    // If media already carries an exact videoId (from built-in YouTube Notch), use it immediately!
    if (media.videoId) {
      const m = mediaTimingRef.current;
      const leadSec = m.isPlaying ? 1.5 * m.playbackRate : 0;
      setYtVideoId(media.videoId);
      setYtStartSec(Math.max(0, Math.round(getExactPlaybackSec() + leadSec)));
      setYtInitialAutoplay(m.isPlaying ? 1 : 0);
      setYtLoading(false);
      return;
    }

    void resolveYoutubeVideoId(media.title, media.artist)
      .then((id) => {
        if (cancelled) return;
        const m = mediaTimingRef.current;
        // Compensate ~1.5s iframe startup/buffer time scaled by current playback rate
        const leadSec = m.isPlaying ? 1.5 * m.playbackRate : 0;
        setYtVideoId(id);
        setYtStartSec(Math.max(0, Math.round(getExactPlaybackSec() + leadSec)));
        setYtInitialAutoplay(m.isPlaying ? 1 : 0);
        setYtLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setYtVideoId(null);
          setYtLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    variant,
    popoutVisible,
    showVideo,
    videoEngine,
    media.hasSession,
    media.title,
    media.artist,
    media.videoId,
    getExactPlaybackSec,
  ]);

  // Detect instant jumps in Brave (user clicked YouTube scrubber / arrow keys / L / J) -> immediate seek!
  useEffect(() => {
    if (variant !== "popout" || !showVideo || videoEngine !== "youtube" || !ytVideoId) return;
    if (!media.hasSession || scrubbingRef.current) return;

    const now = Date.now();
    const curSec = getExactPlaybackSec();
    const key = `${media.sourceApp}|${media.title}`;
    const prev = prevMediaClockRef.current;
    prevMediaClockRef.current = { sec: curSec, atMs: now, key };

    if (!prev || prev.key !== key || !ytConnectedRef.current) return;

    const elapsedSec = Math.max(0, (now - prev.atMs) / 1000);
    const expectedSec = media.isPlaying
      ? prev.sec + elapsedSec * mediaTimingRef.current.playbackRate
      : prev.sec;
    const jumpDelta = Math.abs(curSec - expectedSec);

    // If Brave jumped > 2.2s (and wasn't caused by our own pop-up scrub just now), seek iframe immediately!
    if (jumpDelta > 2.2 && now - ytSeekSentAtRef.current > 600) {
      seekYoutubeWithLead(curSec);
    }
  }, [
    variant,
    showVideo,
    videoEngine,
    ytVideoId,
    media.hasSession,
    media.sourceApp,
    media.title,
    media.positionMs,
    media.positionSec,
    media.isPlaying,
    getExactPlaybackSec,
    seekYoutubeWithLead,
  ]);

  // Immediately match playback speed changes from Brave (e.g. 1.25x, 1.5x, 2x, 0.5x)
  useEffect(() => {
    if (variant !== "popout" || !showVideo || videoEngine !== "youtube" || !ytVideoId) return;
    if (!ytConnectedRef.current) return;
    setYtRate((media.playbackRateX100 || 100) / 100);
  }, [variant, showVideo, videoEngine, ytVideoId, media.playbackRateX100, setYtRate]);

  // Reliable YouTube IFrame API handshake + continuous rate-aware sub-second drift lock
  useEffect(() => {
    if (variant !== "popout" || !showVideo || videoEngine !== "youtube" || !ytVideoId) return;

    const sendListening = () => {
      const win = ytIframeRef.current?.contentWindow;
      if (!win) return;
      win.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "*");
    };

    const syncYouTubeToClock = (ytTime: number, playerState: number) => {
      if (scrubbingRef.current) return;

      const m = mediaTimingRef.current;
      const baseRate = nearestYtRate(m.playbackRate);
      const target = getExactPlaybackSec();
      const drift = target - ytTime; // + means iframe is behind Brave, - means iframe is ahead
      const absDrift = Math.abs(drift);
      const now = Date.now();

      // Reconcile play/pause state mismatch
      if (m.isPlaying && playerState === 2) {
        postYtCommand("mute");
        postYtCommand("playVideo");
      } else if (!m.isPlaying && playerState === 1) {
        setYtRate(baseRate);
        postYtCommand("pauseVideo");
        if (absDrift > 0.35) {
          postYtCommand("seekTo", [target, true]);
        }
        setYtSyncStatus("live");
        return;
      }

      // Skip active sync while paused or buffering (state 3)
      if (!m.isPlaying || playerState === 3) {
        return;
      }

      // Auto-tune seek buffer lead from actual measured seek completion latency
      if (ytSeekSentAtRef.current > 0 && playerState === 1) {
        const elapsedSinceSeek = (now - ytSeekSentAtRef.current) / 1000;
        if (elapsedSinceSeek > 0.15 && elapsedSinceSeek < 3.0) {
          ytSeekLeadRef.current = Math.max(
            0.3,
            Math.min(1.4, ytSeekLeadRef.current * 0.6 + elapsedSinceSeek * 0.4)
          );
        }
        ytSeekSentAtRef.current = 0;
      }

      // Initial snap right after first playable frame
      if (!ytInitialSyncedRef.current && playerState === 1) {
        ytInitialSyncedRef.current = true;
        setYtRate(baseRate);
        if (absDrift > 1.8) {
          seekYoutubeWithLead(target);
          return;
        }
      }

      if (playerState !== 1) return;

      // Large jump (> 2.8s, or > 0.9s when already maxed at 2x speed) -> crisp lead-compensated seek
      const hardSeekThreshold = baseRate >= 2.0 ? 0.95 : 2.8;
      if (absDrift > hardSeekThreshold && now - lastYtDriftSeekRef.current > 3000) {
        seekYoutubeWithLead(target);
        return;
      }

      // Micro-to-medium drift (0.16s - 2.8s) -> smooth playbackRate catch-up around baseRate (ZERO rebuffer!)
      if (drift > 0.16) {
        const boost = drift > 1.2 ? 0.75 : drift > 0.55 ? 0.5 : 0.25;
        setYtRate(Math.min(2.0, baseRate + boost));
        setYtSyncStatus("syncing");
      } else if (drift < -0.16) {
        const slow = drift < -1.2 ? 0.75 : drift < -0.55 ? 0.5 : 0.25;
        setYtRate(Math.max(0.25, baseRate - slow));
        setYtSyncStatus("syncing");
      } else if (absDrift <= 0.11) {
        setYtRate(baseRate);
        setYtSyncStatus("live");
      } else {
        setYtSyncStatus(absDrift <= 0.32 ? "live" : "syncing");
      }
    };

    const onMessage = (e: MessageEvent) => {
      if (typeof e.data !== "string") return;
      if (!e.origin.includes("youtube")) return;
      try {
        const payload = JSON.parse(e.data) as {
          event?: string;
          info?: { currentTime?: number; playerState?: number };
        };

        if (payload.event === "onReady") {
          ytConnectedRef.current = true;
          postYtCommand("mute");
          const target = getExactPlaybackSec();
          const baseRate = nearestYtRate(mediaTimingRef.current.playbackRate);
          setYtRate(baseRate);
          if (mediaTimingRef.current.isPlaying) {
            seekYoutubeWithLead(target);
            postYtCommand("playVideo");
          } else {
            postYtCommand("seekTo", [target, true]);
            postYtCommand("pauseVideo");
          }
          return;
        }

        if (payload.event === "infoDelivery" && payload.info) {
          ytConnectedRef.current = true;
          if (typeof payload.info.playerState === "number") {
            ytPlayerStateRef.current = payload.info.playerState;
          }
          if (typeof payload.info.currentTime === "number") {
            ytCurrentTimeRef.current = payload.info.currentTime;
            syncYouTubeToClock(payload.info.currentTime, ytPlayerStateRef.current);
          }
        }
      } catch {
        // ignore non-JSON frames
      }
    };

    window.addEventListener("message", onMessage);

    // Keep pinging "listening" every 180ms until YouTube's JS player acknowledges
    sendListening();
    let tries = 0;
    const handshakeTimer = window.setInterval(() => {
      tries += 1;
      if (ytConnectedRef.current || tries > 55) {
        window.clearInterval(handshakeTimer);
        return;
      }
      sendListening();
    }, 180);

    return () => {
      window.removeEventListener("message", onMessage);
      window.clearInterval(handshakeTimer);
    };
  }, [
    variant,
    showVideo,
    videoEngine,
    ytVideoId,
    getExactPlaybackSec,
    postYtCommand,
    setYtRate,
    seekYoutubeWithLead,
  ]);

  // Immediately mirror play/pause state changes to muted YouTube iframe
  useEffect(() => {
    if (variant !== "popout" || !showVideo || videoEngine !== "youtube" || !ytVideoId) return;
    const baseRate = nearestYtRate(mediaTimingRef.current.playbackRate);
    postYtCommand("mute");
    setYtRate(baseRate);
    if (media.isPlaying) {
      postYtCommand("playVideo");
    } else {
      postYtCommand("pauseVideo");
      postYtCommand("seekTo", [getExactPlaybackSec(), true]);
    }
  }, [
    variant,
    showVideo,
    videoEngine,
    ytVideoId,
    media.isPlaying,
    postYtCommand,
    setYtRate,
    getExactPlaybackSec,
  ]);

  // Sync smooth sub-second playback clock for accurate karaoke highlighting & scrubber
  useEffect(() => {
    if (scrubbingRef.current) return;
    setSmoothPos(getExactPlaybackSec());
  }, [
    media.positionSec,
    media.positionMs,
    media.capturedAtMs,
    media.playbackRateX100,
    media.title,
    media.artist,
    media.isPlaying,
    getExactPlaybackSec,
  ]);

  useEffect(() => {
    if (!media.isPlaying || !media.hasSession) return;
    const id = window.setInterval(() => {
      if (!scrubbingRef.current) {
        setSmoothPos(getExactPlaybackSec());
      }
    }, 120);
    return () => window.clearInterval(id);
  }, [media.isPlaying, media.hasSession, getExactPlaybackSec]);

  const displayThumbnail =
    media.thumbnail ?? (ytVideoId ? `https://i.ytimg.com/vi/${ytVideoId}/mqdefault.jpg` : null);

  // Adaptive album-art color extraction
  useEffect(() => {
    if (!adaptiveEnabled) {
      setPalette(DEFAULT_ADAPTIVE_PALETTE);
      return;
    }
    let alive = true;
    void extractAdaptivePalette(displayThumbnail, opacity).then((pal) => {
      if (alive) setPalette(pal);
    });
    return () => {
      alive = false;
    };
  }, [displayThumbnail, adaptiveEnabled, opacity]);

  // Fetch synced lyrics automatically whenever song changes and lyrics are visible
  const loadLyrics = useCallback(
    async (bypassCache = false) => {
      if (!media.hasSession || !media.title) {
        setLyrics(null);
        return;
      }
      setLyricsLoading(true);
      const res = await fetchSongLyrics(
        media.title,
        media.artist,
        media.album,
        media.durationSec,
        bypassCache
      );
      setLyrics(res);
      setLyricsLoading(false);
    },
    [media.hasSession, media.title, media.artist, media.album, media.durationSec]
  );

  useEffect(() => {
    if (!showLyrics && variant === "embedded") return;
    void loadLyrics(false);
  }, [showLyrics, variant, loadLyrics]);

  const activeLyricIdx =
    lyrics?.synced && lyrics.synced.length > 0
      ? findActiveLyricIndex(lyrics.synced, smoothPos)
      : -1;

  const hasScrollableLyrics = Boolean(
    media.hasSession &&
      !lyricsLoading &&
      lyrics &&
      (lyrics.synced.length > 0 || lyrics.plain.length > 0)
  );

  // Measure actual pop-out card height via ResizeObserver so it NEVER clips (settings/lyrics/video/compact)
  useEffect(() => {
    if (variant !== "popout") return;
    const el = popoutSectionRef.current;
    if (!el) return;

    const updateSize = () => {
      const cardHeight = Math.ceil(el.getBoundingClientRect().height);
      if (cardHeight <= 0) return;
      const targetHeight = cardHeight + 48; // 14px top margin + 34px bottom shadow clearance
      if (Math.abs(targetHeight - lastPopoutHeightRef.current) >= 1) {
        lastPopoutHeightRef.current = targetHeight;
        void setWidgetSize(POPOUT_WIDTH, targetHeight).catch(() => {});
      }
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [variant, compact, drawerMode, showSettings, hasScrollableLyrics]);

  // Sync Win32 DWM 60fps Live Video Thumbnail ONLY when in "mirror" mode
  useEffect(() => {
    if (variant !== "popout") return;

    const shouldRenderMirror =
      popoutVisible && showVideo && videoEngine === "mirror" && media.hasSession;
    if (!shouldRenderMirror) {
      void stopVideoPreview().catch(() => {});
      setVideoStatus(null);
      return;
    }

    let cancelled = false;
    const syncRect = () => {
      if (cancelled) return;
      const box = videoBoxRef.current;
      if (!box) return;
      const rect = box.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 40) return;

      void syncVideoPreview({
        enabled: true,
        sourceApp: media.sourceApp,
        mediaTitle: media.title,
        left: rect.left + 2,
        top: rect.top + 2,
        right: rect.right - 2,
        bottom: rect.bottom - 2,
        cropMode,
      })
        .then((status) => {
          if (!cancelled) setVideoStatus(status);
        })
        .catch(() => {});
    };

    const raf1 = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(syncRect);
    });
    const timer = window.setInterval(syncRect, 1200);

    const box = videoBoxRef.current;
    const obs = box ? new ResizeObserver(syncRect) : null;
    if (box && obs) obs.observe(box);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf1);
      window.clearInterval(timer);
      if (obs) obs.disconnect();
    };
  }, [
    variant,
    popoutVisible,
    showVideo,
    videoEngine,
    compact,
    showSettings,
    media.hasSession,
    media.sourceApp,
    media.title,
    cropMode,
  ]);

  // Always unregister DWM thumbnail on unmount
  useEffect(() => {
    if (variant !== "popout") return;
    return () => {
      void stopVideoPreview().catch(() => {});
    };
  }, [variant]);

  // Auto-scroll active lyric line smoothly to vertical center
  useEffect(() => {
    if (activeLyricIdx < 0 || !activeLineRef.current) return;
    activeLineRef.current.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  }, [activeLyricIdx, showLyrics]);

  const displayedPos = scrubPos ?? smoothPos;
  const progressPct =
    media.durationSec > 0 ? Math.min(100, (displayedPos / media.durationSec) * 100) : 0;
  const displayedVolume = media.muted ? 0 : media.volume;

  const embeddedBgStyle = {
    background: `radial-gradient(72% 85% at 14% 18%, ${palette.glow} 0%, transparent 65%), linear-gradient(155deg, ${palette.innerSurface} 0%, rgba(12, 10, 16, 0.36) 100%)`,
  };

  const popoutBgStyle = {
    background: `radial-gradient(88% 60% at 50% 106%, ${palette.glow} 0%, transparent 72%), linear-gradient(180deg, ${palette.surfaceTop} 0%, ${palette.surfaceBottom} 100%)`,
    borderColor: palette.rim,
  };

  const renderLyricsViewport = (heightClass: string, large = false, compactInline = false) => {
    if (!media.hasSession) {
      if (compactInline) {
        return (
          <div className="flex items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.04] px-3 py-2 text-[11px] text-white/55">
            <MicVocal className="h-3 w-3 shrink-0 text-[#fda4bf]/75" />
            <span className="truncate">Putar lagu di Spotify / YouTube untuk melihat lirik live</span>
          </div>
        );
      }
      return (
        <div className={`flex ${heightClass} items-center justify-center text-[12.5px] text-white/45`}>
          Putar lagu di Spotify / YouTube untuk melihat lirik live
        </div>
      );
    }

    if (lyricsLoading) {
      if (compactInline) {
        return (
          <div className="flex items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.04] px-3 py-2 text-[11.5px] text-white/65">
            <RefreshCw className="h-3 w-3 shrink-0 animate-spin text-[#fda4bf]" />
            <span>Mencari lirik sinkron...</span>
          </div>
        );
      }
      return (
        <div className={`flex ${heightClass} items-center justify-center gap-2 text-[13px] text-white/60`}>
          <RefreshCw className="h-4 w-4 animate-spin text-[#fda4bf]" />
          <span>Mencari lirik sinkron...</span>
        </div>
      );
    }

    if (lyrics?.status === "instrumental") {
      if (compactInline) {
        return (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.04] px-3 py-2 text-[11.5px] text-white/65">
            <span className="flex min-w-0 items-center gap-1.5">
              <MicVocal className="h-3 w-3 shrink-0 text-[#fda4bf]/75" />
              <span className="truncate">♪ Lagu instrumental</span>
            </span>
            <button
              type="button"
              onClick={() => void loadLyrics(true)}
              className="flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[10.5px] font-medium text-white/80 transition-colors hover:bg-white/18"
            >
              <RefreshCw className="h-3 w-3" />
              Cari ulang
            </button>
          </div>
        );
      }
      return (
        <div className={`flex ${heightClass} items-center justify-center text-[15px] font-medium text-white/65`}>
          ♪ Instrumental ♪
        </div>
      );
    }

    if (lyrics && lyrics.synced.length > 0) {
      return (
        <div
          className={`lyrics-fade-mask lyrics-scroll ${heightClass} overflow-y-auto px-2.5 ${
            large ? "py-14" : "py-8"
          } text-center`}
        >
          <div className={`flex flex-col ${large ? "gap-3.5" : "gap-2"}`}>
            {lyrics.synced.map((line, idx) => {
              const isActive = idx === activeLyricIdx;
              const isPast = activeLyricIdx >= 0 && idx < activeLyricIdx;
              return (
                <button
                  key={`${line.timeSec}-${idx}`}
                  ref={isActive ? activeLineRef : null}
                  type="button"
                  onClick={() => onSeek(Math.floor(line.timeSec))}
                  title={`Lompat ke ${formatTime(line.timeSec)}`}
                  className={`cursor-pointer leading-snug tracking-[-0.01em] transition-all duration-300 ${
                    isActive
                      ? large
                        ? "scale-[1.03] text-[20px] font-bold text-white drop-shadow-[0_0_16px_rgba(255,214,228,0.52)]"
                        : "scale-[1.02] text-[16px] font-bold text-white drop-shadow-[0_0_12px_rgba(255,214,228,0.45)]"
                      : isPast
                      ? large
                        ? "text-[14.5px] font-medium text-white/30 hover:text-white/65"
                        : "text-[12.5px] font-medium text-white/32 hover:text-white/65"
                      : large
                      ? "text-[15.5px] font-semibold text-white/52 hover:text-white/85"
                      : "text-[13px] font-medium text-white/52 hover:text-white/80"
                  }`}
                >
                  {line.text}
                </button>
              );
            })}
          </div>
        </div>
      );
    }

    if (lyrics && lyrics.plain.length > 0) {
      return (
        <div
          className={`lyrics-fade-mask lyrics-scroll ${heightClass} overflow-y-auto px-2.5 ${
            large && compact ? "pt-12 pb-6" : "py-6"
          } text-center`}
        >
          <div className={`flex flex-col ${large ? "gap-2.5" : "gap-1.5"}`}>
            {lyrics.plain.map((line, idx) => (
              <p
                key={idx}
                className={`${
                  large ? "text-[15px] leading-relaxed" : "text-[13px] leading-snug"
                } font-medium text-white/80`}
              >
                {line}
              </p>
            ))}
          </div>
        </div>
      );
    }

    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.04] px-3 py-2 text-[11.5px] text-white/55">
        <span className="flex min-w-0 items-center gap-1.5">
          <MicVocal className="h-3 w-3 shrink-0 text-[#fda4bf]/70" />
          <span className="truncate">Lirik tidak tersedia untuk media ini</span>
        </span>
        <button
          type="button"
          onClick={() => void loadLyrics(true)}
          className="flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[10.5px] font-medium text-white/80 transition-colors hover:bg-white/18"
        >
          <RefreshCw className="h-3 w-3" />
          Cari ulang
        </button>
      </div>
    );
  };

  // --- EMBEDDED MODE (inside Dynamic Notch -> Musik tab) ---
  if (variant === "embedded") {
    return (
      <div
        style={embeddedBgStyle}
        className="flex h-[182px] flex-col justify-between rounded-[16px] border border-white/14 p-3 transition-all duration-500 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
      >
        {/* Top row: artwork + title/artist + Lirik & Pop-out pills */}
        <div className="flex items-start gap-2.5">
          {media.thumbnail ? (
            <img
              src={media.thumbnail}
              alt="Album cover"
              draggable={false}
              className={`${
                showLyrics ? "h-9 w-9 rounded-[9px]" : "h-[52px] w-[52px] rounded-[12px]"
              } shrink-0 object-cover ring-1 ring-white/15 shadow-md transition-all`}
            />
          ) : (
            <DefaultPlanetArt
              className={
                showLyrics ? "h-9 w-9 rounded-[9px]" : "h-[52px] w-[52px] rounded-[12px]"
              }
            />
          )}

          <div className={`min-w-0 flex-1 ${privacyMode ? "blur-[4px]" : ""}`}>
            <div className="flex items-center justify-between gap-1.5">
              {media.sessionCount > 1 ? (
                <button
                  type="button"
                  onClick={() => void mediaCycleSession()}
                  title={`Ganti sesi media (${media.sessionIndex + 1}/${media.sessionCount})`}
                  className="truncate rounded-full bg-white/10 px-1.5 py-0.5 text-[9.5px] font-semibold tracking-[0.06em] text-white/80 uppercase transition-colors hover:bg-white/18 hover:text-white"
                >
                  {media.sourceApp} {media.sessionIndex + 1}/{media.sessionCount}
                </button>
              ) : (
                <span className="truncate text-[9.5px] font-semibold tracking-[0.08em] text-white/65 uppercase">
                  Now Playing · {media.sourceApp}
                </span>
              )}
              <div className="flex shrink-0 items-center gap-1">
                {onSearchClick && (
                  <button
                    type="button"
                    onClick={onSearchClick}
                    title="Cari & putar lagu YouTube langsung di Notch"
                    aria-label="Cari lagu YouTube"
                    className="flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium text-white/85 transition-all hover:bg-white/18 active:scale-95"
                  >
                    <Search className="h-2.5 w-2.5" />
                    Cari
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDrawerMode((m) => (m === "lyrics" ? "none" : "lyrics"))}
                  title="Tampilkan lirik live"
                  aria-pressed={showLyrics}
                  style={
                    showLyrics
                      ? {
                          backgroundColor: palette.accentBg,
                          color: palette.accentText,
                          boxShadow: `inset 0 0 0 1px ${palette.accentRing}`,
                        }
                      : undefined
                  }
                  className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium transition-all active:scale-95 ${
                    showLyrics ? "" : "bg-white/10 text-white/85 hover:bg-white/18"
                  }`}
                >
                  <MicVocal className="h-2.5 w-2.5" />
                  Lirik
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (onPopoutClick) {
                      onPopoutClick();
                    } else {
                      void openNowPlayingPopout();
                    }
                  }}
                  title="Lepas jadi floating widget Now Playing + Lirik"
                  aria-label="Pop-out Now Playing"
                  className="flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium text-white/85 transition-all hover:bg-white/18 active:scale-95"
                >
                  <ExternalLink className="h-2.5 w-2.5" />
                  Pop-out
                </button>
              </div>
            </div>
            <div className="mt-0.5 truncate text-[14px] font-bold leading-tight text-white">
              {media.title}
            </div>
            {!showLyrics && (
              <div className="truncate text-[11.5px] text-white/68">
                {media.artist || media.album || media.sourceApp}
              </div>
            )}
          </div>
        </div>

        {/* Toggle between full synced lyrics OR standard controls inside compact 182px Notch tab */}
        {showLyrics ? (
          <div className="mt-1.5 flex flex-1 flex-col justify-between overflow-hidden">
            {renderLyricsViewport("h-[90px]")}
            <div className="flex items-center justify-between pt-1 text-[10px] text-white/55 tabular-nums">
              <span>{formatTime(smoothPos)}</span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={!media.hasSession}
                  onClick={onPrev}
                  aria-label="Sebelumnya"
                  className="text-white/75 hover:text-white disabled:opacity-35"
                >
                  <SkipBack className="h-3.5 w-3.5 fill-current" />
                </button>
                <button
                  type="button"
                  disabled={!media.hasSession}
                  onClick={onPlayPause}
                  aria-label={media.isPlaying ? "Jeda" : "Putar"}
                  className="grid h-6 w-6 place-items-center rounded-full bg-white text-[#1a1017] disabled:opacity-40"
                >
                  {media.isPlaying ? (
                    <Pause className="h-3 w-3 fill-current" />
                  ) : (
                    <Play className="h-3 w-3 ml-0.5 fill-current" />
                  )}
                </button>
                <button
                  type="button"
                  disabled={!media.hasSession}
                  onClick={onNext}
                  aria-label="Berikutnya"
                  className="text-white/75 hover:text-white disabled:opacity-35"
                >
                  <SkipForward className="h-3.5 w-3.5 fill-current" />
                </button>
              </div>
              <span>{media.durationSec > 0 ? formatTime(media.durationSec) : "--:--"}</span>
            </div>
          </div>
        ) : (
          <>
            <div className="space-y-1">
              <input
                type="range"
                min={0}
                max={Math.max(1, media.durationSec)}
                value={Math.min(Math.floor(displayedPos), Math.max(1, media.durationSec))}
                disabled={!media.hasSession || media.durationSec === 0}
                aria-label="Progres lagu"
                onPointerDown={() => {
                  scrubbingRef.current = true;
                }}
                onChange={(e) => {
                  const sec = Number(e.target.value);
                  if (scrubbingRef.current) {
                    scrubPosRef.current = sec;
                    setScrubPos(sec);
                  } else {
                    commitScrubSeek(sec);
                  }
                }}
                className="np-white-slider disabled:opacity-40"
                style={{
                  background: `linear-gradient(to right, #ffffff 0%, #ffffff ${progressPct}%, rgba(255,255,255,0.22) ${progressPct}%)`,
                }}
              />
              <div className="flex justify-between text-[10px] font-medium text-white/60 tabular-nums">
                <span>{formatTime(displayedPos)}</span>
                <span>{media.durationSec > 0 ? formatTime(media.durationSec) : "--:--"}</span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={!media.hasSession}
                  onClick={onToggleShuffle}
                  title={media.shuffle ? "Acak aktif" : "Aktifkan acak"}
                  aria-label="Acak"
                  aria-pressed={media.shuffle}
                  style={media.shuffle ? { color: palette.accentSoft } : undefined}
                  className={`relative grid h-6 w-6 place-items-center transition-all active:scale-90 disabled:opacity-35 ${
                    media.shuffle ? "" : "text-white/55 hover:text-white"
                  }`}
                >
                  <Shuffle className="h-3.5 w-3.5" />
                  {media.shuffle && (
                    <span
                      style={{ backgroundColor: palette.accentSoft }}
                      className="absolute -bottom-0.5 h-1 w-1 rounded-full"
                    />
                  )}
                </button>

                <button
                  type="button"
                  disabled={!media.hasSession}
                  onClick={onPrev}
                  aria-label="Lagu sebelumnya"
                  className="text-white/80 transition-all hover:text-white active:scale-90 disabled:opacity-35"
                >
                  <SkipBack className="h-4 w-4 fill-current" />
                </button>

                <button
                  type="button"
                  disabled={!media.hasSession}
                  onClick={onPlayPause}
                  aria-label={media.isPlaying ? "Jeda" : "Putar"}
                  className="grid h-9 w-9 place-items-center rounded-full bg-white text-[#1a1017] shadow-[0_4px_14px_rgba(0,0,0,0.3)] transition-all hover:scale-105 active:scale-95 disabled:opacity-40"
                >
                  {media.isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : (
                    <Play className="h-4 w-4 ml-0.5 fill-current" />
                  )}
                </button>

                <button
                  type="button"
                  disabled={!media.hasSession}
                  onClick={onNext}
                  aria-label="Lagu berikutnya"
                  className="text-white/80 transition-all hover:text-white active:scale-90 disabled:opacity-35"
                >
                  <SkipForward className="h-4 w-4 fill-current" />
                </button>

                <button
                  type="button"
                  disabled={!media.hasSession}
                  onClick={onCycleRepeat}
                  title={
                    media.repeatMode === "track"
                      ? "Ulangi 1 lagu"
                      : media.repeatMode === "list"
                      ? "Ulangi daftar putar"
                      : "Ulangi mati"
                  }
                  aria-label="Ulangi"
                  style={media.repeatMode !== "none" ? { color: palette.accentSoft } : undefined}
                  className={`relative grid h-6 w-6 place-items-center transition-all active:scale-90 disabled:opacity-35 ${
                    media.repeatMode !== "none" ? "" : "text-white/55 hover:text-white"
                  }`}
                >
                  {media.repeatMode === "track" ? (
                    <Repeat1 className="h-3.5 w-3.5" />
                  ) : (
                    <Repeat className="h-3.5 w-3.5" />
                  )}
                  {media.repeatMode !== "none" && (
                    <span
                      style={{ backgroundColor: palette.accentSoft }}
                      className="absolute -bottom-0.5 h-1 w-1 rounded-full"
                    />
                  )}
                </button>
              </div>

              <div className="flex w-[118px] items-center gap-1.5">
                <button
                  type="button"
                  onClick={onToggleMute}
                  aria-label={media.muted ? "Suarakan" : "Bisukan"}
                  className="text-white/70 transition-colors hover:text-white"
                >
                  {media.muted || displayedVolume === 0 ? (
                    <VolumeX className="h-3.5 w-3.5" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={displayedVolume}
                  aria-label="Volume Windows"
                  onChange={(e) => onVolumeChange(Number(e.target.value))}
                  className="np-white-slider np-white-slider--sm flex-1"
                  style={{
                    background: `linear-gradient(to right, #ffffff 0%, #ffffff ${displayedVolume}%, rgba(255,255,255,0.22) ${displayedVolume}%)`,
                  }}
                />
                <span className="w-7 text-right text-[10px] font-medium text-white/70 tabular-nums">
                  {displayedVolume}%
                </span>
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  // --- POP-OUT STANDALONE FLOATING WIDGET MODE (Now Playing + Synced Live Lyrics Drawer!) ---

  const handleTogglePin = async () => {
    const next = !pinned;
    setPinned(next);
    try {
      await setWidgetAlwaysOnTop(next);
    } catch {
      // ignore outside Tauri
    }
  };

  const handleToggleCompact = () => {
    const next = !compact;
    setCompact(next);
    if (next) {
      setShowSettings(false);
      if (drawerMode === "none") {
        manualOverrideRef.current = `${media.sourceApp}|${media.title}`;
        setDrawerMode(isVideoSource ? "video" : "lyrics");
      }
    }
  };

  const handleToggleLyrics = () => {
    manualOverrideRef.current = `${media.sourceApp}|${media.title}`;
    if (compact) {
      setDrawerMode("lyrics");
      return;
    }
    setDrawerMode((prev) => (prev === "lyrics" ? "none" : "lyrics"));
  };

  const handleToggleVideo = () => {
    manualOverrideRef.current = `${media.sourceApp}|${media.title}`;
    if (compact) {
      setDrawerMode("video");
      return;
    }
    setDrawerMode((prev) => (prev === "video" ? "none" : "video"));
  };

  const handleClose = async () => {
    setPopoutVisible(false);
    setYtVideoId(null);
    void stopVideoPreview().catch(() => {});
    if (onPreviewClose) {
      onPreviewClose();
      return;
    }
    try {
      await dismissNowPlayingPopout();
    } catch {
      try {
        await hideCurrentWidget();
      } catch {
        // ignore
      }
    }
  };

  const stopDrag = (e: React.MouseEvent) => e.stopPropagation();
  const isPureYoutubeMini = compact && showVideo && videoEngine === "youtube";

  return (
    <div className="flex h-full w-full items-start justify-center bg-transparent pt-[14px]">
      <section
        ref={popoutSectionRef}
        style={popoutBgStyle}
        className={`group relative flex w-[412px] flex-col overflow-hidden border text-white shadow-[0_12px_22px_-6px_rgba(12,10,16,0.55),0_3px_8px_-2px_rgba(12,10,16,0.3)] transition-all duration-300 ${
          isPureYoutubeMini ? "rounded-[20px]" : "rounded-[22px]"
        }`}
      >
        {/* Draggable header — hidden in minimized video/lyrics-only mode */}
        {!compact && (
          <header
            data-tauri-drag-region
            className="flex cursor-grab items-center justify-between gap-1.5 px-3.5 pt-3.5 pb-2.5 active:cursor-grabbing"
          >
            <div
              data-tauri-drag-region
              className="pointer-events-none flex min-w-0 items-center gap-2"
            >
              <Music2 className="h-[17px] w-[17px] shrink-0 text-white/75" />
              <h2 className="whitespace-nowrap text-[15px] font-semibold tracking-[-0.015em] text-white">
                Now Playing
              </h2>
            </div>

            <div className="flex shrink-0 items-center gap-0.5" onMouseDown={stopDrag}>
              {media.sessionCount > 1 ? (
                <button
                  type="button"
                  onClick={() => void mediaCycleSession()}
                  title={`Ganti sesi media (${media.sessionIndex + 1}/${media.sessionCount})`}
                  className="mr-0.5 rounded-full bg-white/10 px-1.5 py-0.5 text-[10.5px] font-medium text-white/85 transition-colors hover:bg-white/18 hover:text-white"
                >
                  {media.sourceApp} {media.sessionIndex + 1}/{media.sessionCount}
                </button>
              ) : (
                <span className="mr-1 text-[11.5px] font-medium text-white/62">{media.sourceApp}</span>
              )}

              <button
                type="button"
                onClick={handleToggleVideo}
                title={showVideo ? "Sembunyikan video live" : "Tampilkan video live (PiP)"}
                aria-label="Video live"
                aria-pressed={showVideo}
                className={`grid h-[26px] w-[26px] place-items-center rounded-full transition-colors ${
                  showVideo
                    ? "bg-white/20 text-white ring-1 ring-white/25"
                    : "text-white/70 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Tv className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={handleToggleLyrics}
                title={showLyrics ? "Sembunyikan lirik" : "Tampilkan lirik live"}
                aria-label="Lirik live"
                aria-pressed={showLyrics}
                className={`grid h-[26px] w-[26px] place-items-center rounded-full transition-colors ${
                  showLyrics
                    ? "bg-white/20 text-white ring-1 ring-white/25"
                    : "text-white/70 hover:bg-white/10 hover:text-white"
                }`}
              >
                <MicVocal className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setShowSettings((v) => !v)}
                title="Pengaturan tampilan"
                aria-label="Pengaturan tampilan"
                className={`grid h-[26px] w-[26px] place-items-center rounded-full transition-colors ${
                  showSettings
                    ? "bg-white/18 text-white"
                    : "text-white/70 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Settings className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => void handleToggleCompact()}
                title="Sembunyikan kontrol atas (hanya video / lirik)"
                aria-label="Hanya video atau lirik"
                className="grid h-[26px] w-[26px] place-items-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white"
              >
                <Minimize2 className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => void handleTogglePin()}
                title={pinned ? "Selalu di atas (aktif)" : "Sematkan selalu di atas"}
                aria-label="Selalu di atas"
                aria-pressed={pinned}
                className={`grid h-[26px] w-[26px] place-items-center rounded-full transition-colors ${
                  pinned
                    ? "bg-white/18 text-white ring-1 ring-white/20"
                    : "text-white/70 hover:bg-white/10 hover:text-white"
                }`}
              >
                <MonitorUp className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => void handleClose()}
                title="Tutup widget"
                aria-label="Tutup widget"
                className="grid h-[26px] w-[26px] place-items-center rounded-full text-white/70 transition-colors hover:bg-white/12 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </header>
        )}

        {/* Inline Settings strip */}
        {showSettings && !compact && (
          <div className="mx-3.5 mb-2.5 flex items-center justify-between gap-3 rounded-xl border border-white/12 bg-black/25 px-3 py-2 text-[11.5px] text-white/85">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={adaptiveEnabled}
                onChange={(e) => setAdaptiveEnabled(e.target.checked)}
                className="accent-white"
              />
              <span>Warna adaptif cover</span>
            </label>
            <div className="flex items-center gap-2">
              <span className="text-white/60">Opasitas</span>
              <input
                type="range"
                min={76}
                max={98}
                value={Math.round(opacity * 100)}
                onChange={(e) => setOpacity(Number(e.target.value) / 100)}
                className="np-white-slider np-white-slider--sm w-16"
                style={{
                  background: `linear-gradient(to right, #ffffff 0%, #ffffff ${((opacity * 100 - 76) / 22) * 100}%, rgba(255,255,255,0.22) ${((opacity * 100 - 76) / 22) * 100}%)`,
                }}
              />
            </div>
          </div>
        )}

        {/* Body — keeps Video iframe & Lyrics mounted in-place when toggling minimize/maximize! */}
        <div className={isPureYoutubeMini ? "p-0" : compact ? "p-2.5" : "px-3.5 pb-3.5"}>
          <div
            className={
              isPureYoutubeMini
                ? "flex flex-col"
                : compact
                ? "relative flex flex-col"
                : "flex flex-col gap-2.5 rounded-[16px] border border-white/12 bg-white/[0.025] p-3"
            }
          >
            {/* Top Player Controls — collapsed away in minimized Video/Lyrics-only mode */}
            {!compact && (
              <>
                {/* Compact artwork + title + artist */}
                <div className="flex items-center gap-3">
                  {displayThumbnail ? (
                    <img
                      src={displayThumbnail}
                      alt="Album cover"
                      draggable={false}
                      className="h-[44px] w-[44px] shrink-0 rounded-[10px] object-cover ring-1 ring-white/15 shadow-md"
                    />
                  ) : (
                    <DefaultPlanetArt className="h-[44px] w-[44px] rounded-[10px]" />
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14.5px] font-bold leading-tight tracking-[-0.012em] text-white">
                      {media.title}
                    </div>
                    <div className="mt-0.5 truncate text-[12px] font-medium text-white/62">
                      {media.artist || media.album || media.sourceApp}
                    </div>
                  </div>
                </div>

                {/* Sleek white progress scrubber (drag preview -> single clean commit on release!) */}
                <div className="space-y-1">
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, media.durationSec)}
                    value={Math.min(Math.floor(displayedPos), Math.max(1, media.durationSec))}
                    disabled={!media.hasSession || media.durationSec === 0}
                    aria-label="Progres lagu"
                    onPointerDown={() => {
                      scrubbingRef.current = true;
                    }}
                    onChange={(e) => {
                      const sec = Number(e.target.value);
                      if (scrubbingRef.current) {
                        scrubPosRef.current = sec;
                        setScrubPos(sec);
                      } else {
                        commitScrubSeek(sec);
                      }
                    }}
                    className="np-white-slider np-white-slider--sm disabled:opacity-40"
                    style={{
                      background: `linear-gradient(to right, #ffffff 0%, #ffffff ${progressPct}%, rgba(255,255,255,0.22) ${progressPct}%)`,
                    }}
                  />
                  <div className="flex justify-between text-[10px] font-medium text-white/55 tabular-nums">
                    <span>{formatTime(displayedPos)}</span>
                    <span>{media.durationSec > 0 ? formatTime(media.durationSec) : "--:--"}</span>
                  </div>
                </div>

                {/* Unified compact row: 5-button Transport (Shuffle/Prev/Play/Next/Repeat) + Volume */}
                <div className="flex items-center justify-between gap-3 pt-0.5">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={!media.hasSession}
                      onClick={onToggleShuffle}
                      title={media.shuffle ? "Acak aktif" : "Aktifkan acak"}
                      aria-label="Acak"
                      aria-pressed={media.shuffle}
                      style={media.shuffle ? { color: palette.accentSoft } : undefined}
                      className={`relative grid h-6 w-6 place-items-center transition-all active:scale-90 disabled:opacity-35 ${
                        media.shuffle ? "" : "text-white/55 hover:text-white"
                      }`}
                    >
                      <Shuffle className="h-3.5 w-3.5" />
                      {media.shuffle && (
                        <span
                          style={{ backgroundColor: palette.accentSoft }}
                          className="absolute -bottom-0.5 h-1 w-1 rounded-full"
                        />
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={!media.hasSession}
                      onClick={onPrev}
                      aria-label="Lagu sebelumnya"
                      className="text-white/80 transition-all hover:text-white active:scale-90 disabled:opacity-35"
                    >
                      <SkipBack className="h-[15px] w-[15px] fill-current" />
                    </button>

                    <button
                      type="button"
                      disabled={!media.hasSession}
                      onClick={onPlayPause}
                      aria-label={media.isPlaying ? "Jeda" : "Putar"}
                      className="grid h-9 w-9 place-items-center rounded-full bg-white text-[#1a1017] shadow-[0_4px_14px_rgba(0,0,0,0.34)] transition-all hover:scale-105 active:scale-95 disabled:opacity-40"
                    >
                      {media.isPlaying ? (
                        <Pause className="h-4 w-4 fill-current" />
                      ) : (
                        <Play className="h-4 w-4 ml-0.5 fill-current" />
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={!media.hasSession}
                      onClick={onNext}
                      aria-label="Lagu berikutnya"
                      className="text-white/80 transition-all hover:text-white active:scale-90 disabled:opacity-35"
                    >
                      <SkipForward className="h-[15px] w-[15px] fill-current" />
                    </button>

                    <button
                      type="button"
                      disabled={!media.hasSession}
                      onClick={onCycleRepeat}
                      title={
                        media.repeatMode === "track"
                          ? "Ulangi 1 lagu"
                          : media.repeatMode === "list"
                          ? "Ulangi daftar putar"
                          : "Ulangi mati"
                      }
                      aria-label="Ulangi"
                      style={media.repeatMode !== "none" ? { color: palette.accentSoft } : undefined}
                      className={`relative grid h-6 w-6 place-items-center transition-all active:scale-90 disabled:opacity-35 ${
                        media.repeatMode !== "none" ? "" : "text-white/55 hover:text-white"
                      }`}
                    >
                      {media.repeatMode === "track" ? (
                        <Repeat1 className="h-3.5 w-3.5" />
                      ) : (
                        <Repeat className="h-3.5 w-3.5" />
                      )}
                      {media.repeatMode !== "none" && (
                        <span
                          style={{ backgroundColor: palette.accentSoft }}
                          className="absolute -bottom-0.5 h-1 w-1 rounded-full"
                        />
                      )}
                    </button>
                  </div>

                  <div className="flex w-[116px] items-center gap-1.5">
                    <button
                      type="button"
                      onClick={onToggleMute}
                      aria-label={media.muted ? "Suarakan" : "Bisukan"}
                      className="text-white/70 transition-colors hover:text-white"
                    >
                      {media.muted || displayedVolume === 0 ? (
                        <VolumeX className="h-3.5 w-3.5" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5" />
                      )}
                    </button>

                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={displayedVolume}
                      aria-label="Volume master Windows"
                      onChange={(e) => onVolumeChange(Number(e.target.value))}
                      className="np-white-slider np-white-slider--sm flex-1"
                      style={{
                        background: `linear-gradient(to right, #ffffff 0%, #ffffff ${displayedVolume}%, rgba(255,255,255,0.22) ${displayedVolume}%)`,
                      }}
                    />

                    <span className="w-7 text-right text-[10px] font-medium text-white/72 tabular-nums">
                      {displayedVolume}%
                    </span>
                  </div>
                </div>
              </>
            )}

            {/* Live Video Viewport (YouTube Muted Sync works even when minimized + DWM Mirror fallback) */}
            {showVideo && (
              <div className={compact ? "relative" : "mt-0.5 border-t border-white/10 pt-2"}>
                {!compact ? (
                  <div className="mb-1.5 flex items-center justify-between gap-2 px-0.5">
                    <span className="flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.06em] text-white/65 uppercase">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          (videoEngine === "youtube" && ytVideoId && ytSyncStatus === "live") ||
                          (videoEngine === "mirror" && videoStatus?.active && !videoStatus.minimized)
                            ? "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                            : "bg-amber-400"
                        }`}
                      />
                      {videoEngine === "youtube"
                        ? ytSyncStatus === "live"
                          ? "YouTube Sync · Live"
                          : "YouTube Sync · Sinkron..."
                        : `Mirror · ${media.sourceApp}`}
                    </span>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setVideoEngine("youtube")}
                        style={
                          videoEngine === "youtube"
                            ? {
                                backgroundColor: palette.accentBg,
                                color: palette.accentText,
                                boxShadow: `inset 0 0 0 1px ${palette.accentRing}`,
                              }
                            : undefined
                        }
                        className={`rounded-full px-2 py-0.5 text-[9.5px] font-medium transition-all ${
                          videoEngine === "youtube"
                            ? ""
                            : "bg-white/8 text-white/60 hover:bg-white/14 hover:text-white"
                        }`}
                      >
                        YouTube
                      </button>

                      <button
                        type="button"
                        onClick={() => setVideoEngine("mirror")}
                        style={
                          videoEngine === "mirror"
                            ? {
                                backgroundColor: palette.accentBg,
                                color: palette.accentText,
                                boxShadow: `inset 0 0 0 1px ${palette.accentRing}`,
                              }
                            : undefined
                        }
                        className={`rounded-full px-2 py-0.5 text-[9.5px] font-medium transition-all ${
                          videoEngine === "mirror"
                            ? ""
                            : "bg-white/8 text-white/60 hover:bg-white/14 hover:text-white"
                        }`}
                      >
                        Mirror
                      </button>

                      {videoEngine === "youtube" && ytVideoId && (
                        <button
                          type="button"
                          onClick={() => {
                            seekYoutubeWithLead(getExactPlaybackSec());
                            postYtCommand(media.isPlaying ? "playVideo" : "pauseVideo");
                          }}
                          title="Sinkronkan ulang waktu video dengan audio"
                          aria-label="Sinkronkan video"
                          className="grid h-5 w-5 place-items-center rounded-full bg-white/8 text-white/70 transition-colors hover:bg-white/16 hover:text-white"
                        >
                          <RefreshCw className="h-2.5 w-2.5" />
                        </button>
                      )}

                      {videoEngine === "mirror" && (
                        <button
                          type="button"
                          onClick={() =>
                            setCropMode((c) =>
                              c === "youtube" ? "theater" : c === "theater" ? "full" : "youtube"
                            )
                          }
                          title="Ganti crop mirror (YouTube / Theater / Full)"
                          className="rounded-full bg-white/8 px-2 py-0.5 text-[9.5px] font-medium text-white/70 hover:bg-white/16 hover:text-white"
                        >
                          {cropMode === "youtube"
                            ? "Crop YT"
                            : cropMode === "theater"
                            ? "Theater"
                            : "Full"}
                        </button>
                      )}
                    </div>
                  </div>
                ) : videoEngine === "mirror" ? (
                  /* Ultra-slim draggable top bar ONLY for DWM Mirror so DWM never paints over buttons */
                  <div
                    data-tauri-drag-region
                    className="mb-1.5 flex cursor-grab items-center justify-between gap-2 px-1 active:cursor-grabbing"
                  >
                    <div
                      data-tauri-drag-region
                      className="pointer-events-none flex min-w-0 items-center gap-1.5"
                    >
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          videoStatus?.active && !videoStatus.minimized
                            ? "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                            : "bg-amber-400"
                        }`}
                      />
                      <span className="truncate text-[11px] font-medium text-white/80">
                        {media.title}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5" onMouseDown={stopDrag}>
                      <button
                        type="button"
                        onClick={() => setVideoEngine("youtube")}
                        className="rounded-full bg-white/10 px-1.5 py-0.5 text-[9.5px] font-medium text-white/75 hover:bg-white/18 hover:text-white"
                      >
                        YouTube
                      </button>
                      <button
                        type="button"
                        onClick={handleToggleLyrics}
                        title="Pindah ke mode lirik saja"
                        aria-label="Mode lirik"
                        className="grid h-6 w-6 place-items-center rounded-full text-white/70 hover:bg-white/12 hover:text-white"
                      >
                        <MicVocal className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={handleToggleCompact}
                        title="Tampilkan kontrol atas kembali"
                        aria-label="Perbesar kontrol"
                        className="grid h-6 w-6 place-items-center rounded-full text-white/80 hover:bg-white/14 hover:text-white"
                      >
                        <Maximize2 className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleClose()}
                        title="Tutup widget"
                        aria-label="Tutup widget"
                        className="grid h-6 w-6 place-items-center rounded-full text-white/70 hover:bg-white/14 hover:text-white"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ) : null}

                {videoEngine === "youtube" ? (
                  <div
                    className={`relative w-full overflow-hidden bg-black ${
                      compact
                        ? "h-[232px] rounded-[20px]"
                        : "h-[204px] rounded-[12px] border border-white/12"
                    }`}
                  >
                    {ytLoading && (
                      <div className="flex h-full w-full items-center justify-center gap-2 text-[11.5px] text-white/65">
                        <RefreshCw className="h-3.5 w-3.5 animate-spin text-white/80" />
                        <span>Memuat video YouTube...</span>
                      </div>
                    )}

                    {!ytLoading && ytVideoId && (
                      <>
                        <iframe
                          ref={ytIframeRef}
                          key={ytVideoId}
                          title={media.title}
                          src={`https://www.youtube.com/embed/${ytVideoId}?autoplay=${ytInitialAutoplay}&mute=1&start=${ytStartSec}&controls=0&disablekb=1&fs=0&rel=0&iv_load_policy=3&playsinline=1&enablejsapi=1&widgetid=1&origin=${encodeURIComponent(
                            window.location.origin
                          )}`}
                          allow="autoplay; encrypted-media"
                          referrerPolicy="strict-origin-when-cross-origin"
                          onLoad={() => {
                            const win = ytIframeRef.current?.contentWindow;
                            if (win) {
                              win.postMessage(
                                JSON.stringify({ event: "listening", id: 1, channel: "widget" }),
                                "*"
                              );
                            }
                          }}
                          className="pointer-events-none h-full w-full border-0"
                        />
                        {/* Click anywhere on video to Play/Pause real Brave/YouTube session */}
                        <button
                          type="button"
                          onClick={onPlayPause}
                          aria-label={media.isPlaying ? "Jeda video" : "Putar video"}
                          className="absolute inset-0 cursor-pointer bg-transparent"
                        />
                      </>
                    )}

                    {!ytLoading && !ytVideoId && (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-center">
                        <span className="text-[11.5px] text-white/55">
                          Video YouTube tidak ditemukan untuk judul ini
                        </span>
                        <button
                          type="button"
                          onClick={() => setVideoEngine("mirror")}
                          className="rounded-full bg-white/12 px-3 py-1 text-[10.5px] font-medium text-white/85 hover:bg-white/20"
                        >
                          Pakai Mode Mirror Jendela
                        </button>
                      </div>
                    )}

                    {/* Pure PiP Video Hover Controls (drag, restore, switch lyrics, play/pause, close) */}
                    {compact && (
                      <>
                        <div
                          data-tauri-drag-region
                          className="absolute inset-x-0 top-0 z-10 flex cursor-grab items-center justify-between gap-2 bg-gradient-to-b from-black/80 via-black/45 to-transparent px-3 pt-2.5 pb-4 opacity-0 transition-opacity duration-200 group-hover:opacity-100 active:cursor-grabbing"
                        >
                          <div
                            data-tauri-drag-region
                            className="pointer-events-none flex min-w-0 items-center gap-1.5"
                          >
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                ytVideoId && ytSyncStatus === "live"
                                  ? "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                                  : "bg-amber-400"
                              }`}
                            />
                            <span className="truncate text-[11px] font-medium text-white/90 drop-shadow">
                              {media.title}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5" onMouseDown={stopDrag}>
                            <button
                              type="button"
                              onClick={handleToggleLyrics}
                              title="Pindah ke lirik saja"
                              aria-label="Lirik saja"
                              className="grid h-6 w-6 place-items-center rounded-full bg-black/35 text-white/85 backdrop-blur-sm transition-colors hover:bg-white/22 hover:text-white"
                            >
                              <MicVocal className="h-3 w-3" />
                            </button>
                            {ytVideoId && (
                              <button
                                type="button"
                                onClick={() => {
                                  seekYoutubeWithLead(getExactPlaybackSec());
                                  postYtCommand(media.isPlaying ? "playVideo" : "pauseVideo");
                                }}
                                title="Sinkronkan video"
                                aria-label="Sinkronkan video"
                                className="grid h-6 w-6 place-items-center rounded-full bg-black/35 text-white/85 backdrop-blur-sm transition-colors hover:bg-white/22 hover:text-white"
                              >
                                <RefreshCw className="h-3 w-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={handleToggleCompact}
                              title="Tampilkan kontrol atas kembali"
                              aria-label="Perbesar widget"
                              className="grid h-6 w-6 place-items-center rounded-full bg-black/35 text-white/90 backdrop-blur-sm transition-colors hover:bg-white/25 hover:text-white"
                            >
                              <Maximize2 className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleTogglePin()}
                              title={pinned ? "Selalu di atas (aktif)" : "Sematkan selalu di atas"}
                              aria-label="Selalu di atas"
                              className={`grid h-6 w-6 place-items-center rounded-full backdrop-blur-sm transition-colors ${
                                pinned
                                  ? "bg-white/25 text-white"
                                  : "bg-black/35 text-white/80 hover:bg-white/22"
                              }`}
                            >
                              <MonitorUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleClose()}
                              title="Tutup widget"
                              aria-label="Tutup widget"
                              className="grid h-6 w-6 place-items-center rounded-full bg-black/35 text-white/85 backdrop-blur-sm transition-colors hover:bg-white/22 hover:text-white"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        </div>

                        <div
                          onMouseDown={stopDrag}
                          className="pointer-events-none absolute inset-x-0 bottom-2.5 z-10 flex justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100"
                        >
                          <div className="pointer-events-auto flex items-center gap-2.5 rounded-full border border-white/15 bg-black/60 px-3 py-1 backdrop-blur-md">
                            <button
                              type="button"
                              disabled={!media.hasSession}
                              onClick={onPrev}
                              aria-label="Sebelumnya"
                              className="text-white/80 hover:text-white disabled:opacity-35"
                            >
                              <SkipBack className="h-3.5 w-3.5 fill-current" />
                            </button>
                            <button
                              type="button"
                              disabled={!media.hasSession}
                              onClick={onPlayPause}
                              aria-label={media.isPlaying ? "Jeda" : "Putar"}
                              className="grid h-6 w-6 place-items-center rounded-full bg-white text-[#1a1017] transition-transform hover:scale-105"
                            >
                              {media.isPlaying ? (
                                <Pause className="h-3 w-3 fill-current" />
                              ) : (
                                <Play className="h-3 w-3 ml-0.5 fill-current" />
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={!media.hasSession}
                              onClick={onNext}
                              aria-label="Berikutnya"
                              className="text-white/80 hover:text-white disabled:opacity-35"
                            >
                              <SkipForward className="h-3.5 w-3.5 fill-current" />
                            </button>
                            <span className="ml-0.5 text-[10px] font-medium text-white/75 tabular-nums">
                              {formatTime(smoothPos)}
                            </span>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  <>
                    <div
                      ref={videoBoxRef}
                      className={`relative flex w-full items-center justify-center overflow-hidden rounded-[12px] border border-white/12 bg-black/55 ${
                        compact ? "h-[224px]" : "h-[204px]"
                      }`}
                    >
                      {!videoStatus?.active && (
                        <span className="px-4 text-center text-[11.5px] text-white/50">
                          {videoStatus?.message ?? "Menghubungkan video live dari jendela player..."}
                        </span>
                      )}
                    </div>

                    {videoStatus?.minimized && videoStatus.message && (
                      <p className="mt-1.5 text-center text-[10.5px] text-amber-200/85">
                        {videoStatus.message}
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Live Synced Lyrics Drawer (full or pure floating lyrics-only mode!) */}
            {showLyrics && (
              <div
                onDoubleClick={() => {
                  if (compact) void handleToggleCompact();
                }}
                className={
                  compact
                    ? hasScrollableLyrics
                      ? "relative"
                      : "flex flex-col gap-2"
                    : "mt-0.5 border-t border-white/10 pt-2"
                }
              >
                {compact ? (
                  hasScrollableLyrics ? (
                    <div
                      data-tauri-drag-region
                      className="absolute inset-x-0 top-0 z-10 flex cursor-grab items-center justify-between gap-2 rounded-t-[14px] bg-gradient-to-b from-black/75 via-black/40 to-transparent px-2.5 pt-1.5 pb-4 opacity-50 transition-opacity duration-200 hover:opacity-100 group-hover:opacity-100 active:cursor-grabbing"
                    >
                      <div
                        data-tauri-drag-region
                        className="pointer-events-none flex min-w-0 items-center gap-1.5"
                      >
                        <MicVocal className="h-3 w-3 shrink-0 text-[#fda4bf]" />
                        <span className="truncate text-[11px] font-medium text-white/88">
                          {media.title}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5" onMouseDown={stopDrag}>
                        <button
                          type="button"
                          disabled={!media.hasSession}
                          onClick={onPlayPause}
                          title={media.isPlaying ? "Jeda" : "Putar"}
                          aria-label={media.isPlaying ? "Jeda" : "Putar"}
                          className="grid h-6 w-6 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25"
                        >
                          {media.isPlaying ? (
                            <Pause className="h-3 w-3 fill-current" />
                          ) : (
                            <Play className="h-3 w-3 ml-0.5 fill-current" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={handleToggleVideo}
                          title="Pindah ke video saja"
                          aria-label="Video saja"
                          className="grid h-6 w-6 place-items-center rounded-full text-white/75 hover:bg-white/16 hover:text-white"
                        >
                          <Tv className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void loadLyrics(true)}
                          title="Muat ulang lirik"
                          aria-label="Muat ulang lirik"
                          className="grid h-6 w-6 place-items-center rounded-full text-white/75 hover:bg-white/16 hover:text-white"
                        >
                          <RefreshCw className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={handleToggleCompact}
                          title="Tampilkan kontrol atas kembali"
                          aria-label="Perbesar widget"
                          className="grid h-6 w-6 place-items-center rounded-full text-white/85 hover:bg-white/18 hover:text-white"
                        >
                          <Maximize2 className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleClose()}
                          title="Tutup widget"
                          aria-label="Tutup widget"
                          className="grid h-6 w-6 place-items-center rounded-full text-white/75 hover:bg-white/16 hover:text-white"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    /* Clean normal-flow Mini Player bar when lyrics are unavailable/loading/instrumental — ZERO overlap! */
                    <div
                      data-tauri-drag-region
                      className="flex cursor-grab items-center justify-between gap-2 px-1 pt-0.5 active:cursor-grabbing"
                    >
                      <div
                        data-tauri-drag-region
                        className="pointer-events-none flex min-w-0 flex-1 items-center gap-2"
                      >
                        {displayThumbnail ? (
                          <img
                            src={displayThumbnail}
                            alt="Album cover"
                            draggable={false}
                            className="h-7 w-7 shrink-0 rounded-[7px] object-cover ring-1 ring-white/15"
                          />
                        ) : (
                          <DefaultPlanetArt className="h-7 w-7 rounded-[7px]" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[12px] font-semibold leading-tight text-white">
                            {media.title}
                          </div>
                          <div className="truncate text-[10px] leading-tight text-white/55">
                            {media.artist || media.album || media.sourceApp}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-0.5" onMouseDown={stopDrag}>
                        <button
                          type="button"
                          disabled={!media.hasSession}
                          onClick={onPrev}
                          title="Lagu sebelumnya"
                          aria-label="Lagu sebelumnya"
                          className="grid h-6 w-6 place-items-center rounded-full text-white/75 transition-colors hover:bg-white/12 hover:text-white disabled:opacity-35"
                        >
                          <SkipBack className="h-3 w-3 fill-current" />
                        </button>
                        <button
                          type="button"
                          disabled={!media.hasSession}
                          onClick={onPlayPause}
                          title={media.isPlaying ? "Jeda" : "Putar"}
                          aria-label={media.isPlaying ? "Jeda" : "Putar"}
                          className="grid h-7 w-7 place-items-center rounded-full bg-white text-[#1a1017] shadow-sm transition-transform hover:scale-105 active:scale-95 disabled:opacity-40"
                        >
                          {media.isPlaying ? (
                            <Pause className="h-3.5 w-3.5 fill-current" />
                          ) : (
                            <Play className="h-3.5 w-3.5 ml-0.5 fill-current" />
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={!media.hasSession}
                          onClick={onNext}
                          title="Lagu berikutnya"
                          aria-label="Lagu berikutnya"
                          className="grid h-6 w-6 place-items-center rounded-full text-white/75 transition-colors hover:bg-white/12 hover:text-white disabled:opacity-35"
                        >
                          <SkipForward className="h-3 w-3 fill-current" />
                        </button>

                        <span className="mx-1 h-3.5 w-px bg-white/12" aria-hidden="true" />

                        <button
                          type="button"
                          onClick={handleToggleVideo}
                          title="Pindah ke video saja"
                          aria-label="Video saja"
                          className="grid h-6 w-6 place-items-center rounded-full text-white/70 transition-colors hover:bg-white/14 hover:text-white"
                        >
                          <Tv className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={handleToggleCompact}
                          title="Tampilkan kontrol atas kembali"
                          aria-label="Perbesar widget"
                          className="grid h-6 w-6 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/16 hover:text-white"
                        >
                          <Maximize2 className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleClose()}
                          title="Tutup widget"
                          aria-label="Tutup widget"
                          className="grid h-6 w-6 place-items-center rounded-full text-white/70 transition-colors hover:bg-white/14 hover:text-white"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  )
                ) : (
                  <div className="mb-1 flex items-center justify-between px-1">
                    <span className="flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.06em] text-white/55 uppercase">
                      <MicVocal className="h-3 w-3 text-[#fda4bf]" />
                      {lyrics?.synced && lyrics.synced.length > 0
                        ? "Lirik Sinkron · Klik baris untuk lompat"
                        : "Lirik"}
                    </span>
                    <button
                      type="button"
                      onClick={() => void loadLyrics(true)}
                      title="Muat ulang lirik"
                      aria-label="Muat ulang lirik"
                      className="text-white/45 transition-colors hover:text-white/85"
                    >
                      <RefreshCw className={`h-3 w-3 ${lyricsLoading ? "animate-spin" : ""}`} />
                    </button>
                  </div>
                )}
                {renderLyricsViewport(
                  compact ? "h-[256px]" : "h-[236px]",
                  true,
                  compact && !hasScrollableLyrics
                )}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
