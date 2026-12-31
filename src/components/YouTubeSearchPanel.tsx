import { useState } from "react";
import {
  ArrowLeft,
  ListMusic,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
} from "lucide-react";
import { searchYoutubeTracks } from "../lib/tauri";
import type { YouTubePlayerHandle } from "../lib/useYouTubePlayer";
import type { YoutubeTrack } from "../types/widgets";

interface YouTubeSearchPanelProps {
  player: YouTubePlayerHandle;
  onClose?: () => void;
  showBackButton?: boolean;
  onNotify?: (msg: string) => void;
}

const QUICK_MOODS = [
  { label: "Lo-Fi Chill", query: "lofi hip hop beats chill" },
  { label: "Indie ID", query: "lagu indie indonesia populer audio" },
  { label: "Jazz Cafe", query: "coffee shop jazz relaxing instrumental" },
  { label: "Acoustic", query: "acoustic chill songs playlist" },
];

export function YouTubeSearchPanel({
  player,
  onClose,
  showBackButton = true,
  onNotify,
}: YouTubeSearchPanelProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<YoutubeTrack[]>([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [subTab, setSubTab] = useState<"search" | "queue">("search");

  const runSearch = async (term?: string) => {
    const q = (term ?? query).trim();
    if (!q) return;
    if (term !== undefined) setQuery(term);
    setSubTab("search");
    setSearching(true);
    setHasSearched(true);
    try {
      const tracks = await searchYoutubeTracks(q);
      setResults(tracks);
      if (tracks.length === 0) {
        onNotify?.("Tidak ada hasil YouTube");
      }
    } catch {
      onNotify?.("Gagal mencari di YouTube");
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const activeVideoId = player.currentTrack?.videoId ?? null;

  return (
    <div className="flex h-[278px] w-full flex-col gap-2 rounded-[16px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3.5 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
      {/* Top Row: Search input + Submit + Back to player */}
      <div className="flex shrink-0 items-center gap-1.5">
        {showBackButton && onClose && (
          <button
            type="button"
            onClick={onClose}
            title="Kembali ke pemutar"
            aria-label="Kembali ke pemutar"
            className="grid h-[32px] w-[32px] shrink-0 place-items-center rounded-full border border-white/[0.1] bg-white/[0.06] text-white/80 transition-colors hover:bg-white/[0.14] hover:text-white active:scale-95"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
        )}

        <div className="relative flex min-w-0 flex-1 items-center">
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-white/40" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void runSearch();
            }}
            placeholder="Cari lagu di YouTube lalu Enter..."
            className="h-[32px] w-full rounded-[11px] border border-white/[0.11] bg-black/22 pr-3 pl-8 text-[12px] text-white placeholder:text-white/38 transition-colors focus:border-[var(--t-accent-ring)] focus:outline-none"
          />
        </div>

        <button
          type="button"
          disabled={!query.trim() || searching}
          onClick={() => void runSearch()}
          style={
            query.trim()
              ? {
                  background:
                    "linear-gradient(135deg, var(--t-accent) 0%, var(--t-accent-deep) 100%)",
                  color: "#ffffff",
                }
              : undefined
          }
          className={`flex h-[32px] shrink-0 items-center gap-1 rounded-full px-3 text-[11.5px] font-semibold transition-all active:scale-95 ${
            query.trim()
              ? "hover:brightness-110"
              : "border border-white/[0.08] bg-white/[0.05] text-white/40"
          }`}
        >
          {searching ? <RefreshCw className="h-3 w-3 animate-spin" /> : <span>Cari</span>}
        </button>
      </div>

      {/* Sub-tabs: Hasil Cari | Antrean + Stop built-in player */}
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div className="grid h-[26px] w-[190px] grid-cols-2 rounded-full border border-white/[0.09] bg-black/25 p-[2px]">
          <button
            type="button"
            onClick={() => setSubTab("search")}
            className={`rounded-full text-[10.5px] transition-all ${
              subTab === "search"
                ? "bg-white/[0.14] font-semibold text-white"
                : "font-medium text-white/55 hover:text-white/85"
            }`}
          >
            Hasil Cari
          </button>
          <button
            type="button"
            onClick={() => setSubTab("queue")}
            className={`flex items-center justify-center gap-1 rounded-full text-[10.5px] transition-all ${
              subTab === "queue"
                ? "bg-white/[0.14] font-semibold text-white"
                : "font-medium text-white/55 hover:text-white/85"
            }`}
          >
            <ListMusic className="h-2.5 w-2.5" />
            <span>Antrean</span>
            {player.queue.length > 0 && (
              <span className="rounded-full bg-white/15 px-1 text-[9px] tabular-nums">
                {player.queue.length}
              </span>
            )}
          </button>
        </div>

        {player.currentTrack && (
          <button
            type="button"
            onClick={() => {
              player.stopAndDismiss();
              onNotify?.("Pemutar YouTube dihentikan");
            }}
            title="Hentikan pemutar YouTube internal & kembali ke media sistem"
            className="flex items-center gap-1 rounded-full border border-white/[0.1] bg-white/[0.06] px-2.5 py-1 text-[10px] font-semibold text-white/75 transition-colors hover:bg-white/[0.14] hover:text-white active:scale-95"
          >
            <Square className="h-2.5 w-2.5 fill-current" />
            <span>Hentikan</span>
          </button>
        )}
      </div>

      {/* Results OR Queue Viewport */}
      {subTab === "search" ? (
        <div className="orbit-scroll min-h-0 flex-1 overflow-y-auto rounded-[13px] border border-white/[0.09] bg-black/20">
          {searching ? (
            <div className="flex h-full items-center justify-center gap-2 text-[11.5px] text-white/60">
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-[var(--t-accent-soft)]" />
              <span>Mencari lagu di YouTube...</span>
            </div>
          ) : results.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2.5 px-4 text-center">
              <span className="text-[11.5px] font-medium text-white/45">
                {hasSearched
                  ? "Tidak ditemukan hasil, coba kata kunci lain"
                  : "Putar musik YouTube langsung tanpa buka Spotify / browser"}
              </span>
              <div className="flex flex-wrap justify-center gap-1.5">
                {QUICK_MOODS.map((m) => (
                  <button
                    key={m.label}
                    type="button"
                    onClick={() => void runSearch(m.query)}
                    className="rounded-full border border-white/[0.1] bg-white/[0.06] px-2.5 py-1 text-[10.5px] font-medium text-white/80 transition-all hover:border-[var(--t-accent-ring)] hover:bg-white/[0.14] hover:text-white active:scale-95"
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.065]">
              {results.map((track) => {
                const isCurrent = activeVideoId === track.videoId;
                return (
                  <div
                    key={track.videoId}
                    style={
                      isCurrent ? { backgroundColor: "var(--t-accent-bg)" } : undefined
                    }
                    className="group flex items-center justify-between gap-2 px-2.5 py-1.5 transition-colors hover:bg-white/[0.05]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        player.playTrack(track, results);
                        onClose?.();
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <div className="relative h-8 w-8 shrink-0 overflow-hidden rounded-[7px] bg-white/10 ring-1 ring-white/12">
                        <img
                          src={track.thumbnail}
                          alt=""
                          draggable={false}
                          className="h-full w-full object-cover"
                        />
                        <span className="absolute inset-0 grid place-items-center bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
                          <Play className="h-3 w-3 fill-white text-white" />
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12px] font-semibold text-white/95">
                          {track.title}
                        </div>
                        <div className="truncate text-[10.5px] text-white/52">
                          {track.artist}
                        </div>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="rounded-full bg-white/[0.07] px-1.5 py-px text-[9.5px] font-medium text-white/65 tabular-nums">
                        {track.durationText}
                      </span>
                      <button
                        type="button"
                        onClick={() => player.addToQueue(track)}
                        title="Tambah ke antrean"
                        aria-label="Tambah ke antrean"
                        className="grid h-6 w-6 place-items-center rounded-full text-white/45 transition-colors hover:bg-white/12 hover:text-white active:scale-90"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="orbit-scroll min-h-0 flex-1 overflow-y-auto rounded-[13px] border border-white/[0.09] bg-black/20">
          {player.queue.length === 0 ? (
            <div className="flex h-full items-center justify-center px-4 text-center">
              <span className="text-[11.5px] font-medium text-white/40">
                Antrean kosong — cari lagu di tab Hasil Cari
              </span>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.065]">
              {player.queue.map((track) => {
                const isCurrent = activeVideoId === track.videoId;
                return (
                  <div
                    key={track.videoId}
                    style={
                      isCurrent ? { backgroundColor: "var(--t-accent-bg)" } : undefined
                    }
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 transition-colors hover:bg-white/[0.05]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        player.playTrack(track);
                        onClose?.();
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <img
                        src={track.thumbnail}
                        alt=""
                        draggable={false}
                        className="h-8 w-8 shrink-0 rounded-[7px] object-cover ring-1 ring-white/12"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12px] font-semibold text-white/95">
                          {track.title}
                        </div>
                        <div className="truncate text-[10.5px] text-white/52">
                          {track.artist} · {track.durationText}
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => player.removeFromQueue(track.videoId)}
                      title="Hapus dari antrean"
                      aria-label="Hapus dari antrean"
                      className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-white/40 hover:bg-white/12 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
