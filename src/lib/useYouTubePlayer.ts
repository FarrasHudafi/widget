import { useCallback, useEffect, useRef, useState } from "react";
import type { RepeatMode, YoutubeTrack } from "../types/widgets";

const YT_AUDIO_WIDGET_ID = 7;
const YT_QUEUE_STORAGE_KEY = "orbit_notch_yt_queue_v1";

function loadSavedQueue(): YoutubeTrack[] {
  try {
    const raw = localStorage.getItem(YT_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as YoutubeTrack[]).slice(0, 30) : [];
  } catch {
    return [];
  }
}

function saveQueue(queue: YoutubeTrack[]): void {
  try {
    localStorage.setItem(YT_QUEUE_STORAGE_KEY, JSON.stringify(queue.slice(0, 30)));
  } catch {
    // ignore storage errors
  }
}

export interface UseYouTubePlayerOptions {
  onNotify?: (msg: string) => void;
}

export function useYouTubePlayer(options: UseYouTubePlayerOptions = {}) {
  const [queue, setQueue] = useState<YoutubeTrack[]>(() => loadSavedQueue());
  const [currentIndex, setCurrentIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [positionSec, setPositionSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [capturedAtMs, setCapturedAtMs] = useState(0);
  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>("none");
  const [playNonce, setPlayNonce] = useState(0);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const connectedRef = useRef(false);
  const wantedPlayingRef = useRef(false);
  const failedIdsRef = useRef<Set<string>>(new Set());
  const onNotifyRef = useRef(options.onNotify);
  onNotifyRef.current = options.onNotify;

  const currentTrack =
    currentIndex >= 0 && currentIndex < queue.length ? queue[currentIndex] : null;
  const currentVideoId = currentTrack?.videoId ?? null;

  useEffect(() => {
    saveQueue(queue);
  }, [queue]);

  const postCommand = useCallback((func: string, args: unknown[] = []) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(
      JSON.stringify({
        event: "command",
        func,
        args,
        id: YT_AUDIO_WIDGET_ID,
        channel: "widget",
      }),
      "*"
    );
  }, []);

  const stepTrack = useCallback(
    (dir: 1 | -1, autoAdvance = false) => {
      setQueue((curQueue) => {
        if (curQueue.length === 0) return curQueue;
        setCurrentIndex((prevIdx) => {
          if (curQueue.length === 1) {
            if (autoAdvance && repeatMode === "none") {
              wantedPlayingRef.current = false;
              setIsPlaying(false);
              return prevIdx;
            }
            setPlayNonce((n) => n + 1);
            setPositionSec(0);
            wantedPlayingRef.current = true;
            setIsPlaying(true);
            return 0;
          }

          let nextIdx: number;
          if (autoAdvance && repeatMode === "track") {
            nextIdx = Math.max(0, prevIdx);
            setPlayNonce((n) => n + 1);
          } else if (shuffle && dir === 1) {
            const candidates = curQueue
              .map((_, i) => i)
              .filter((i) => i !== prevIdx && !failedIdsRef.current.has(curQueue[i].videoId));
            nextIdx =
              candidates.length > 0
                ? candidates[Math.floor(Math.random() * candidates.length)]
                : (prevIdx + 1) % curQueue.length;
          } else {
            nextIdx = prevIdx + dir;
            if (nextIdx >= curQueue.length) {
              if (autoAdvance && repeatMode === "none") {
                wantedPlayingRef.current = false;
                setIsPlaying(false);
                return prevIdx;
              }
              nextIdx = 0;
            } else if (nextIdx < 0) {
              nextIdx = curQueue.length - 1;
            }
          }

          const target = curQueue[nextIdx];
          setDurationSec(target?.durationSec ?? 0);
          setPositionSec(0);
          setCapturedAtMs(Date.now());
          setLoading(true);
          wantedPlayingRef.current = true;
          setIsPlaying(true);
          return nextIdx;
        });
        return curQueue;
      });
    },
    [repeatMode, shuffle]
  );

  // Listen to YouTube IFrame postMessage events strictly scoped to YT_AUDIO_WIDGET_ID
  useEffect(() => {
    if (!currentVideoId) return;
    connectedRef.current = false;

    const sendListening = () => {
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      win.postMessage(
        JSON.stringify({
          event: "listening",
          id: YT_AUDIO_WIDGET_ID,
          channel: "widget",
        }),
        "*"
      );
    };

    const onMessage = (e: MessageEvent) => {
      if (typeof e.data !== "string" || !e.origin.includes("youtube")) return;
      try {
        const payload = JSON.parse(e.data) as {
          id?: number;
          event?: string;
          info?:
            | number
            | {
                currentTime?: number;
                duration?: number;
                playerState?: number;
              };
        };

        if (payload.id !== undefined && payload.id !== YT_AUDIO_WIDGET_ID) return;

        if (payload.event === "onReady") {
          connectedRef.current = true;
          setLoading(false);
          postCommand("unMute");
          postCommand("setVolume", [100]);
          if (wantedPlayingRef.current) {
            postCommand("playVideo");
          }
          return;
        }

        if (payload.event === "onError") {
          const code = typeof payload.info === "number" ? payload.info : 0;
          setLoading(false);
          failedIdsRef.current.add(currentVideoId);
          if (code === 101 || code === 150 || code === 153) {
            onNotifyRef.current?.("Embed diblokir YouTube, mencoba hasil lain...");
          } else {
            onNotifyRef.current?.("Gagal memutar video, lanjut lagu berikutnya");
          }

          // Auto-skip to next unfailed item in queue if available
          const playableCount = queue.filter((t) => !failedIdsRef.current.has(t.videoId)).length;
          if (playableCount > 0) {
            stepTrack(1, false);
          } else {
            wantedPlayingRef.current = false;
            setIsPlaying(false);
          }
          return;
        }

        if (payload.event === "infoDelivery" && payload.info && typeof payload.info === "object") {
          connectedRef.current = true;
          if (typeof payload.info.duration === "number" && payload.info.duration > 0) {
            setDurationSec(Math.floor(payload.info.duration));
          }
          if (typeof payload.info.currentTime === "number") {
            setPositionSec(payload.info.currentTime);
            setCapturedAtMs(Date.now());
          }
          if (typeof payload.info.playerState === "number") {
            const st = payload.info.playerState;
            if (st === 1) {
              setLoading(false);
              setIsPlaying(true);
              wantedPlayingRef.current = true;
              setCapturedAtMs(Date.now());
            } else if (st === 2) {
              setLoading(false);
              setIsPlaying(false);
              wantedPlayingRef.current = false;
            } else if (st === 3) {
              setLoading(true);
            } else if (st === 0) {
              // Video ended -> advance queue
              stepTrack(1, true);
            }
          }
        }
      } catch {
        // ignore non-JSON frames
      }
    };

    window.addEventListener("message", onMessage);
    sendListening();
    let tries = 0;
    const handshake = window.setInterval(() => {
      tries += 1;
      if (connectedRef.current || tries > 50) {
        window.clearInterval(handshake);
        return;
      }
      sendListening();
    }, 200);

    return () => {
      window.removeEventListener("message", onMessage);
      window.clearInterval(handshake);
    };
  }, [currentVideoId, playNonce, postCommand, queue, stepTrack]);

  const playTrack = useCallback((track: YoutubeTrack, contextTracks?: YoutubeTrack[]) => {
    failedIdsRef.current.delete(track.videoId);
    let nextQueue: YoutubeTrack[];
    let targetIdx: number;

    if (contextTracks && contextTracks.length > 0) {
      nextQueue = contextTracks;
      targetIdx = Math.max(
        0,
        nextQueue.findIndex((t) => t.videoId === track.videoId)
      );
      setQueue(nextQueue);
    } else {
      setQueue((prev) => {
        const existing = prev.findIndex((t) => t.videoId === track.videoId);
        if (existing >= 0) {
          setCurrentIndex(existing);
          return prev;
        }
        setCurrentIndex(0);
        return [track, ...prev].slice(0, 30);
      });
      targetIdx = -1;
    }

    if (targetIdx >= 0) {
      setCurrentIndex(targetIdx);
    }
    setDurationSec(track.durationSec);
    setPositionSec(0);
    setCapturedAtMs(Date.now());
    setLoading(true);
    wantedPlayingRef.current = true;
    setIsPlaying(true);
    setPlayNonce((n) => n + 1);
  }, []);

  const addToQueue = useCallback((track: YoutubeTrack) => {
    setQueue((prev) => {
      if (prev.some((t) => t.videoId === track.videoId)) return prev;
      return [...prev, track].slice(0, 30);
    });
    onNotifyRef.current?.("Ditambahkan ke antrean");
  }, []);

  const removeFromQueue = useCallback(
    (videoId: string) => {
      setQueue((prev) => {
        const idx = prev.findIndex((t) => t.videoId === videoId);
        if (idx < 0) return prev;
        const next = prev.filter((t) => t.videoId !== videoId);
        if (idx === currentIndex) {
          if (next.length === 0) {
            setCurrentIndex(-1);
            setIsPlaying(false);
            wantedPlayingRef.current = false;
          } else {
            const nextIdx = Math.min(idx, next.length - 1);
            setCurrentIndex(nextIdx);
            setPositionSec(0);
            setDurationSec(next[nextIdx].durationSec);
          }
        } else if (idx < currentIndex) {
          setCurrentIndex((c) => Math.max(0, c - 1));
        }
        return next;
      });
    },
    [currentIndex]
  );

  const stopAndDismiss = useCallback(() => {
    postCommand("pauseVideo");
    wantedPlayingRef.current = false;
    setIsPlaying(false);
    setLoading(false);
    setCurrentIndex(-1);
    setPositionSec(0);
  }, [postCommand]);

  const pauseQuietly = useCallback(() => {
    if (!wantedPlayingRef.current && !isPlaying) return;
    postCommand("pauseVideo");
    wantedPlayingRef.current = false;
    setIsPlaying(false);
  }, [isPlaying, postCommand]);

  const togglePlayPause = useCallback(() => {
    if (!currentTrack) {
      if (queue.length > 0) {
        playTrack(queue[0]);
      }
      return;
    }
    if (isPlaying) {
      wantedPlayingRef.current = false;
      setIsPlaying(false);
      postCommand("pauseVideo");
    } else {
      wantedPlayingRef.current = true;
      setIsPlaying(true);
      setCapturedAtMs(Date.now());
      postCommand("unMute");
      postCommand("playVideo");
    }
  }, [currentTrack, isPlaying, playTrack, postCommand, queue]);

  const seek = useCallback(
    (sec: number) => {
      const clamped = Math.max(0, Math.min(durationSec || sec, Math.floor(sec)));
      setPositionSec(clamped);
      setCapturedAtMs(Date.now());
      postCommand("seekTo", [clamped, true]);
    },
    [durationSec, postCommand]
  );

  const toggleShuffle = useCallback(() => setShuffle((v) => !v), []);

  const cycleRepeat = useCallback(() => {
    setRepeatMode((m) => (m === "none" ? "list" : m === "list" ? "track" : "none"));
  }, []);

  const iframeSrc = currentVideoId
    ? `https://www.youtube.com/embed/${currentVideoId}?autoplay=1&mute=0&controls=0&disablekb=1&fs=0&rel=0&iv_load_policy=3&playsinline=1&enablejsapi=1&widgetid=${YT_AUDIO_WIDGET_ID}&origin=${encodeURIComponent(
        window.location.origin
      )}`
    : null;

  return {
    queue,
    currentIndex,
    currentTrack,
    isPlaying,
    loading,
    positionSec,
    durationSec,
    capturedAtMs,
    shuffle,
    repeatMode,
    playNonce,
    iframeRef,
    iframeSrc,
    widgetId: YT_AUDIO_WIDGET_ID,
    playTrack,
    addToQueue,
    removeFromQueue,
    stopAndDismiss,
    pauseQuietly,
    togglePlayPause,
    next: () => stepTrack(1, false),
    prev: () => stepTrack(-1, false),
    seek,
    toggleShuffle,
    cycleRepeat,
  };
}

export type YouTubePlayerHandle = ReturnType<typeof useYouTubePlayer>;
