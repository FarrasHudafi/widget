import { useCallback, useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Cpu,
  HardDrive,
  MemoryStick,
  Monitor,
  Thermometer,
  Wifi,
  WifiOff,
} from "lucide-react";
import { DEFAULT_SYSTEM_STATS, getSystemStats, isTauriRuntime } from "../lib/tauri";
import type { SystemStats } from "../types/widgets";

function formatBytesPerSec(bps: number): string {
  if (bps < 1024) return `${Math.round(bps)} B/s`;
  const kb = bps / 1024;
  if (kb < 1024) return `${kb >= 100 ? kb.toFixed(0) : kb.toFixed(1)} KB/s`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} MB/s`;
  return `${(mb / 1024).toFixed(2)} GB/s`;
}

function formatGb(gb: number): string {
  if (gb >= 1000) return `${(gb / 1024).toFixed(1)} TB`;
  return gb >= 100 ? `${gb.toFixed(0)} GB` : `${gb.toFixed(1)} GB`;
}

function formatVram(usedMb: number | null, totalMb: number | null): string | null {
  if (totalMb === null || totalMb === 0) return null;
  const totalGb = totalMb / 1024;
  if (usedMb === null) return `${totalGb.toFixed(0)} GB VRAM`;
  const usedGb = usedMb / 1024;
  return `${usedGb.toFixed(1)} / ${totalGb >= 10 ? totalGb.toFixed(0) : totalGb.toFixed(1)} GB`;
}

function formatUptimeCompact(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;

  if (days > 0) {
    return `${days}h ${hours.toString().padStart(2, "0")}j ${mins.toString().padStart(2, "0")}m`;
  }
  return `${hours.toString().padStart(2, "0")}j ${mins.toString().padStart(2, "0")}m ${secs
    .toString()
    .padStart(2, "0")}d`;
}

function formatUptimeFull(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} hari`);
  if (hours > 0 || days > 0) parts.push(`${hours} jam`);
  parts.push(`${mins} menit`);
  return `Aktif selama ${parts.join(" ")}`;
}

function barFillForPercent(pct: number): string {
  if (pct >= 88) {
    return "linear-gradient(to right, #be123c, #f43f5e, #fda4af)";
  }
  if (pct >= 72) {
    return "linear-gradient(to right, #b45309, #f59e0b, #fcd34d)";
  }
  return "linear-gradient(to right, var(--t-accent-deep), var(--t-accent), var(--t-accent-soft))";
}

function tempToneClass(tempC: number): string {
  if (tempC >= 85) return "bg-rose-500/20 text-rose-200 ring-1 ring-rose-400/35";
  if (tempC >= 70) return "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/35";
  return "bg-white/[0.08] text-white/80 ring-1 ring-white/[0.1]";
}

export function SystemWidget() {
  const [stats, setStats] = useState<SystemStats>(() =>
    isTauriRuntime()
      ? {
          ...DEFAULT_SYSTEM_STATS,
          cpuPercent: 0,
          cpuName: "Memuat...",
          cpuTempC: null,
          memPercent: 0,
          memUsedGb: 0,
          memTotalGb: 0,
          disks: [],
          gpuName: "Memuat...",
          gpuPercent: null,
          gpuTempC: null,
          gpuMemUsedMb: null,
          gpuMemTotalMb: null,
          netInterface: "Memuat...",
          netDownBps: 0,
          netUpBps: 0,
          uptimeSec: 0,
        }
      : DEFAULT_SYSTEM_STATS
  );
  const [diskIdx, setDiskIdx] = useState(0);
  const [uptimeSec, setUptimeSec] = useState(stats.uptimeSec);

  const pollStats = useCallback(async () => {
    try {
      const fresh = await getSystemStats();
      setStats(fresh);
      setUptimeSec(fresh.uptimeSec);
    } catch {
      // keep previous snapshot on transient read failure
    }
  }, []);

  // Poll live telemetry only while the System tab is mounted
  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!active) return;
      await pollStats();
    };

    void run();
    // Fast second sample so delta-based CPU % & Network speed populate immediately
    const warmupId = window.setTimeout(() => {
      void run();
    }, 380);

    const pollId = window.setInterval(() => {
      void run();
    }, 1800);

    const tickUptimeId = window.setInterval(() => {
      setUptimeSec((s) => (s > 0 ? s + 1 : s));
    }, 1000);

    return () => {
      active = false;
      window.clearTimeout(warmupId);
      window.clearInterval(pollId);
      window.clearInterval(tickUptimeId);
    };
  }, [pollStats]);

  const safeDiskIdx = stats.disks.length > 0 ? diskIdx % stats.disks.length : 0;
  const activeDisk = stats.disks[safeDiskIdx] ?? null;
  const gpuPct = stats.gpuPercent ?? 0;
  const gpuVramText = formatVram(stats.gpuMemUsedMb, stats.gpuMemTotalMb);

  return (
    <div className="flex h-[278px] w-full flex-col gap-2">
      {/* Row 1: CPU + GPU */}
      <div className="grid flex-1 grid-cols-2 gap-2">
        {/* CPU Card */}
        <div
          title={`${stats.cpuName} (${stats.cpuThreads} thread)`}
          className="flex flex-col justify-between rounded-[14px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]"
        >
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5">
              <Cpu className="h-3.5 w-3.5 shrink-0 text-[var(--t-accent-soft)]" />
              <span className="text-[11.5px] font-semibold text-white/85">CPU</span>
            </div>

            <div className="flex items-center gap-1.5">
              {stats.cpuTempC !== null && (
                <span
                  title="Suhu CPU / Thermal Zone"
                  className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-px text-[10px] font-semibold tabular-nums ${tempToneClass(
                    stats.cpuTempC
                  )}`}
                >
                  <Thermometer className="h-2.5 w-2.5" />
                  {Math.round(stats.cpuTempC)}°C
                </span>
              )}
              <span className="text-[15px] leading-none font-bold text-white tabular-nums">
                {Math.round(stats.cpuPercent)}%
              </span>
            </div>
          </div>

          <div className="h-[4.5px] w-full overflow-hidden rounded-full bg-white/[0.11]">
            <div
              className="h-full rounded-full transition-[width] duration-500 ease-out"
              style={{
                width: `${Math.min(100, Math.max(0, stats.cpuPercent))}%`,
                background: barFillForPercent(stats.cpuPercent),
              }}
            />
          </div>

          <div className="flex items-center justify-between gap-2 text-[10.5px] text-white/52">
            <span className="truncate">{stats.cpuName}</span>
            <span className="shrink-0 tabular-nums">{stats.cpuThreads}T</span>
          </div>
        </div>

        {/* GPU Card */}
        <div
          title={
            gpuVramText ? `${stats.gpuName} · VRAM ${gpuVramText}` : stats.gpuName
          }
          className="flex flex-col justify-between rounded-[14px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]"
        >
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5">
              <Monitor className="h-3.5 w-3.5 shrink-0 text-[var(--t-accent-soft)]" />
              <span className="text-[11.5px] font-semibold text-white/85">GPU</span>
            </div>

            <div className="flex items-center gap-1.5">
              {stats.gpuTempC !== null && (
                <span
                  title="Suhu GPU"
                  className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-px text-[10px] font-semibold tabular-nums ${tempToneClass(
                    stats.gpuTempC
                  )}`}
                >
                  <Thermometer className="h-2.5 w-2.5" />
                  {Math.round(stats.gpuTempC)}°C
                </span>
              )}
              <span className="text-[15px] leading-none font-bold text-white tabular-nums">
                {stats.gpuPercent !== null ? `${Math.round(gpuPct)}%` : "—"}
              </span>
            </div>
          </div>

          <div className="h-[4.5px] w-full overflow-hidden rounded-full bg-white/[0.11]">
            <div
              className="h-full rounded-full transition-[width] duration-500 ease-out"
              style={{
                width: `${Math.min(100, Math.max(0, gpuPct))}%`,
                background: barFillForPercent(gpuPct),
              }}
            />
          </div>

          <div className="flex items-center justify-between gap-1.5 text-[10.5px] text-white/52">
            <span className="truncate">{stats.gpuName}</span>
            {gpuVramText && (
              <span className="shrink-0 text-[10px] text-white/62 tabular-nums">
                {gpuVramText}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Row 2: Memory + Disk */}
      <div className="grid flex-1 grid-cols-2 gap-2">
        {/* Memory Card */}
        <div className="flex flex-col justify-between rounded-[14px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5">
              <MemoryStick className="h-3.5 w-3.5 shrink-0 text-[var(--t-accent-soft)]" />
              <span className="text-[11.5px] font-semibold text-white/85">Memori</span>
            </div>
            <span className="text-[15px] leading-none font-bold text-white tabular-nums">
              {Math.round(stats.memPercent)}%
            </span>
          </div>

          <div className="h-[4.5px] w-full overflow-hidden rounded-full bg-white/[0.11]">
            <div
              className="h-full rounded-full transition-[width] duration-500 ease-out"
              style={{
                width: `${Math.min(100, Math.max(0, stats.memPercent))}%`,
                background: barFillForPercent(stats.memPercent),
              }}
            />
          </div>

          <div className="flex items-center justify-between gap-1.5 text-[10.5px] text-white/52 tabular-nums">
            <span>
              {stats.memTotalGb > 0
                ? `${stats.memUsedGb.toFixed(1)} / ${stats.memTotalGb.toFixed(0)} GB`
                : "Memuat..."}
            </span>
            {stats.memTotalGb > 0 && (
              <span className="text-white/42">
                Sisa {Math.max(0, stats.memTotalGb - stats.memUsedGb).toFixed(1)} GB
              </span>
            )}
          </div>
        </div>

        {/* Disk Card (clickable drive switcher when multiple fixed disks exist) */}
        <div className="flex flex-col justify-between rounded-[14px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5">
              <HardDrive className="h-3.5 w-3.5 shrink-0 text-[var(--t-accent-soft)]" />
              <span className="text-[11.5px] font-semibold text-white/85">Disk</span>
              {stats.disks.length > 1 ? (
                <div className="flex items-center gap-0.5">
                  {stats.disks.slice(0, 3).map((d, idx) => {
                    const selected = idx === safeDiskIdx;
                    return (
                      <button
                        key={d.letter}
                        type="button"
                        onClick={() => setDiskIdx(idx)}
                        style={
                          selected
                            ? {
                                backgroundColor: "var(--t-accent-bg)",
                                color: "var(--t-accent-text)",
                                boxShadow: "inset 0 0 0 1px var(--t-accent-ring)",
                              }
                            : undefined
                        }
                        className={`rounded-full px-1.5 py-px text-[9.5px] font-semibold transition-colors ${
                          selected ? "" : "bg-white/[0.06] text-white/55 hover:text-white"
                        }`}
                      >
                        {d.letter}
                      </button>
                    );
                  })}
                </div>
              ) : activeDisk ? (
                <span className="rounded-full bg-white/[0.07] px-1.5 py-px text-[9.5px] font-semibold text-white/65">
                  {activeDisk.letter}
                </span>
              ) : null}
            </div>

            <span className="text-[15px] leading-none font-bold text-white tabular-nums">
              {activeDisk ? `${Math.round(activeDisk.percent)}%` : "—"}
            </span>
          </div>

          <div className="h-[4.5px] w-full overflow-hidden rounded-full bg-white/[0.11]">
            <div
              className="h-full rounded-full transition-[width] duration-500 ease-out"
              style={{
                width: `${activeDisk ? Math.min(100, Math.max(0, activeDisk.percent)) : 0}%`,
                background: barFillForPercent(activeDisk?.percent ?? 0),
              }}
            />
          </div>

          <div className="flex items-center justify-between gap-1.5 text-[10.5px] text-white/52 tabular-nums">
            <span>
              {activeDisk
                ? `${formatGb(activeDisk.usedGb)} / ${formatGb(activeDisk.totalGb)}`
                : "Memuat..."}
            </span>
            {activeDisk && (
              <span className="text-white/42">Sisa {formatGb(activeDisk.freeGb)}</span>
            )}
          </div>
        </div>
      </div>

      {/* Row 3: Network + Uptime */}
      <div className="grid h-[70px] shrink-0 grid-cols-[1.52fr_1fr] gap-2">
        {/* Network Card */}
        <div className="flex flex-col justify-between rounded-[14px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {stats.netConnected ? (
                <Wifi className="h-3.5 w-3.5 text-[var(--t-accent-soft)]" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-white/45" />
              )}
              <span className="text-[11px] font-semibold text-white/85">Jaringan</span>
            </div>

            <span className="flex max-w-[118px] items-center gap-1.5 truncate rounded-full bg-white/[0.06] px-2 py-px text-[10px] font-medium text-white/70">
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  stats.netConnected
                    ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]"
                    : "bg-white/30"
                }`}
              />
              <span className="truncate">{stats.netInterface}</span>
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="flex items-center gap-1.5">
              <ArrowDown className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
              <span className="truncate text-[12.5px] font-bold text-white tabular-nums">
                {formatBytesPerSec(stats.netDownBps)}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <ArrowUp className="h-3.5 w-3.5 shrink-0 text-[var(--t-accent-soft)]" />
              <span className="truncate text-[12.5px] font-bold text-white tabular-nums">
                {formatBytesPerSec(stats.netUpBps)}
              </span>
            </div>
          </div>
        </div>

        {/* Uptime Card */}
        <div
          title={formatUptimeFull(uptimeSec)}
          className="flex flex-col justify-between rounded-[14px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]"
        >
          <div className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-[var(--t-accent-soft)]" />
            <span className="text-[11px] font-semibold text-white/85">Uptime</span>
          </div>

          <div className="text-[14px] leading-none font-bold tracking-[-0.015em] text-white tabular-nums">
            {uptimeSec > 0 ? formatUptimeCompact(uptimeSec) : "—"}
          </div>

          <div className="truncate text-[9.5px] text-white/45">Sejak PC menyala</div>
        </div>
      </div>
    </div>
  );
}
