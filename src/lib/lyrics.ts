export interface LyricLine {
  timeSec: number;
  text: string;
}

export interface LyricsResult {
  status: "found" | "not-found" | "instrumental";
  synced: LyricLine[];
  plain: string[];
  matchedTrack?: string;
  matchedArtist?: string;
}

interface LrcLibRecord {
  trackName?: string;
  artistName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

const lyricsCache = new Map<string, LyricsResult>();

function cleanQueryText(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]/g, " ")
    .replace(
      /\((?:official|lyric|lyrics|audio|music\s*video|video|mv|hd|4k|live|remaster(?:ed)?|visualizer)[^)]*\)/gi,
      " "
    )
    .replace(/\b(?:official\s+music\s+video|official\s+video|official\s+audio|lyric\s+video)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const timeTagRegex = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

  for (const rawLine of lrc.split(/\r?\n/)) {
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    timeTagRegex.lastIndex = 0;

    while ((match = timeTagRegex.exec(rawLine)) !== null) {
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      const fracRaw = match[3] ?? "0";
      const frac =
        fracRaw.length === 3
          ? Number(fracRaw) / 1000
          : fracRaw.length === 2
          ? Number(fracRaw) / 100
          : Number(fracRaw) / 10;
      timestamps.push(mins * 60 + secs + frac);
    }

    if (timestamps.length === 0) continue;
    const text = rawLine.replace(timeTagRegex, "").trim();
    if (!text) continue;

    for (const timeSec of timestamps) {
      lines.push({ timeSec, text });
    }
  }

  lines.sort((a, b) => a.timeSec - b.timeSec);
  return lines;
}

function recordToResult(record: LrcLibRecord): LyricsResult {
  if (record.instrumental) {
    return {
      status: "instrumental",
      synced: [],
      plain: [],
      matchedTrack: record.trackName,
      matchedArtist: record.artistName,
    };
  }

  const synced = record.syncedLyrics ? parseLrc(record.syncedLyrics) : [];
  const plain = record.plainLyrics
    ? record.plainLyrics
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
    : [];

  if (synced.length === 0 && plain.length === 0) {
    return { status: "not-found", synced: [], plain: [] };
  }

  return {
    status: "found",
    synced,
    plain,
    matchedTrack: record.trackName,
    matchedArtist: record.artistName,
  };
}

function pickBestCandidate(items: LrcLibRecord[], durationSec: number): LrcLibRecord | null {
  if (items.length === 0) return null;

  let best: LrcLibRecord | null = null;
  let bestScore = -Infinity;

  for (const item of items) {
    let score = 0;
    if (item.syncedLyrics) score += 100;
    else if (item.plainLyrics) score += 40;
    else if (item.instrumental) score += 10;
    else continue;

    if (durationSec > 0 && typeof item.duration === "number") {
      const diff = Math.abs(item.duration - durationSec);
      if (diff <= 3) score += 35;
      else if (diff <= 8) score += 20;
      else if (diff <= 15) score += 5;
      else score -= Math.min(30, diff * 0.5);
    }

    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }

  return best;
}

export async function fetchSongLyrics(
  title: string,
  artist: string,
  album: string,
  durationSec: number,
  bypassCache = false
): Promise<LyricsResult> {
  const cleanTitle = cleanQueryText(title);
  const cleanArtist = cleanQueryText(artist);

  if (!cleanTitle || cleanTitle.toLowerCase() === "tidak ada media") {
    return { status: "not-found", synced: [], plain: [] };
  }

  const cacheKey = `${cleanTitle.toLowerCase()}|${cleanArtist.toLowerCase()}`;
  if (!bypassCache) {
    const cached = lyricsCache.get(cacheKey);
    if (cached) return cached;
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);

  try {
    // 1. Try exact match via /api/get when artist is available
    if (cleanArtist && cleanArtist.toLowerCase() !== cleanTitle.toLowerCase()) {
      const params = new URLSearchParams({
        track_name: cleanTitle,
        artist_name: cleanArtist,
      });
      if (album.trim()) params.set("album_name", album.trim());
      if (durationSec > 0) params.set("duration", String(Math.round(durationSec)));

      const exactRes = await fetch(`https://lrclib.net/api/get?${params.toString()}`, {
        signal: controller.signal,
      });

      if (exactRes.ok) {
        const rec = (await exactRes.json()) as LrcLibRecord;
        const parsed = recordToResult(rec);
        if (parsed.status === "found" && parsed.synced.length > 0) {
          lyricsCache.set(cacheKey, parsed);
          return parsed;
        }
      }
    }

    // 2. Fallback fuzzy search (handles YouTube "Artist - Title" or differing album tags)
    const query =
      cleanArtist && !cleanTitle.toLowerCase().includes(cleanArtist.toLowerCase())
        ? `${cleanTitle} ${cleanArtist}`
        : cleanTitle;

    const searchRes = await fetch(
      `https://lrclib.net/api/search?q=${encodeURIComponent(query)}`,
      { signal: controller.signal }
    );

    if (searchRes.ok) {
      const list = (await searchRes.json()) as LrcLibRecord[];
      const best = pickBestCandidate(Array.isArray(list) ? list : [], durationSec);
      if (best) {
        const parsed = recordToResult(best);
        lyricsCache.set(cacheKey, parsed);
        return parsed;
      }
    }

    const empty: LyricsResult = { status: "not-found", synced: [], plain: [] };
    lyricsCache.set(cacheKey, empty);
    return empty;
  } catch {
    return { status: "not-found", synced: [], plain: [] };
  } finally {
    window.clearTimeout(timeout);
  }
}

export function findActiveLyricIndex(lines: LyricLine[], currentSec: number): number {
  if (lines.length === 0) return -1;
  // Slight +0.25s lead so visual highlight lands right on the vocal beat
  const target = currentSec + 0.25;
  let low = 0;
  let high = lines.length - 1;
  let ans = -1;

  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].timeSec <= target) {
      ans = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return ans;
}
