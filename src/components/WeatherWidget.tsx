import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSun,
  Droplet,
  Droplets,
  LocateFixed,
  MapPin,
  Moon,
  RefreshCw,
  Search,
  Sun,
  SunMedium,
  Sunrise,
  Sunset,
  Wind,
  X,
} from "lucide-react";
import {
  DEFAULT_WEATHER_LOCATIONS,
  formatTempValue,
  searchWeatherCities,
  uvCategoryId,
} from "../lib/weather";
import type {
  TempUnit,
  WeatherIconKind,
  WeatherLocation,
  WeatherState,
} from "../types/widgets";

type WeatherView = "today" | "week" | "locations";

export function WeatherGlyph({
  kind,
  className = "h-6 w-6",
}: {
  kind: WeatherIconKind;
  className?: string;
}) {
  switch (kind) {
    case "clear-day":
      return <Sun className={`weather-sun-glow text-[#f5b52e] ${className}`} />;
    case "clear-night":
      return <Moon className={`text-[#c7d2fe] ${className}`} />;
    case "partly-cloudy":
      return <CloudSun className={`weather-sun-glow text-[#f5b52e] ${className}`} />;
    case "cloudy":
      return <Cloud className={`text-[#cbd5e1] ${className}`} />;
    case "fog":
      return <CloudFog className={`text-[#cbd5e1] ${className}`} />;
    case "rain":
      return <CloudRain className={`text-[#7dd3fc] ${className}`} />;
    case "storm":
      return <CloudLightning className={`text-[#fbbf24] ${className}`} />;
  }
}

function atmosphericHeroGradient(icon: WeatherIconKind, isDay: boolean): string {
  switch (icon) {
    case "clear-day":
      return "radial-gradient(85% 110% at 12% 10%, rgba(245, 181, 46, 0.22) 0%, transparent 65%), linear-gradient(135deg, rgba(255,255,255,0.065) 0%, rgba(255,255,255,0.03) 100%)";
    case "partly-cloudy":
      return "radial-gradient(85% 110% at 12% 10%, rgba(251, 191, 36, 0.16) 0%, transparent 65%), linear-gradient(135deg, rgba(255,255,255,0.06) 0%, rgba(255,255,255,0.03) 100%)";
    case "rain":
      return "radial-gradient(85% 110% at 12% 10%, rgba(56, 189, 248, 0.20) 0%, transparent 68%), linear-gradient(135deg, rgba(14, 42, 68, 0.34) 0%, rgba(255,255,255,0.03) 100%)";
    case "storm":
      return "radial-gradient(85% 110% at 12% 10%, rgba(251, 191, 36, 0.18) 0%, rgba(99, 102, 241, 0.18) 48%, transparent 78%), linear-gradient(135deg, rgba(30, 27, 75, 0.38) 0%, rgba(255,255,255,0.03) 100%)";
    case "clear-night":
      return "radial-gradient(85% 110% at 12% 10%, rgba(129, 140, 248, 0.20) 0%, transparent 68%), linear-gradient(135deg, rgba(15, 23, 42, 0.35) 0%, rgba(255,255,255,0.03) 100%)";
    default:
      return isDay
        ? "radial-gradient(85% 110% at 12% 10%, rgba(148, 163, 184, 0.16) 0%, transparent 68%), linear-gradient(135deg, rgba(255,255,255,0.06) 0%, rgba(255,255,255,0.03) 100%)"
        : "radial-gradient(85% 110% at 12% 10%, rgba(100, 116, 139, 0.18) 0%, transparent 68%), linear-gradient(135deg, rgba(15, 23, 42, 0.32) 0%, rgba(255,255,255,0.03) 100%)";
  }
}

function uvToneClasses(uv: number): string {
  const { tone } = uvCategoryId(uv);
  if (tone === "extreme") return "text-rose-200";
  if (tone === "high") return "text-amber-200";
  if (tone === "mod") return "text-yellow-100";
  return "text-white";
}

interface WeatherWidgetProps {
  weather: WeatherState;
  activeLocation: WeatherLocation;
  savedLocations: WeatherLocation[];
  tempUnit: TempUnit;
  loading: boolean;
  detectingLocation: boolean;
  onSelectLocation: (loc: WeatherLocation) => void;
  onRemoveSavedLocation: (id: string) => void;
  onToggleUnit: () => void;
  onRefresh: () => void;
  onDetectLocation: () => void;
}

export function WeatherWidget({
  weather,
  activeLocation,
  savedLocations,
  tempUnit,
  loading,
  detectingLocation,
  onSelectLocation,
  onRemoveSavedLocation,
  onToggleUnit,
  onRefresh,
  onDetectLocation,
}: WeatherWidgetProps) {
  const [view, setView] = useState<WeatherView>("today");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<WeatherLocation[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Focus search box when opening location picker
  useEffect(() => {
    if (view === "locations") {
      window.setTimeout(() => searchInputRef.current?.focus(), 40);
    } else {
      setSearchQuery("");
      setSearchResults([]);
      setSearchError(null);
    }
  }, [view]);

  // Debounced live city search via Open-Meteo Geocoding API
  useEffect(() => {
    if (view !== "locations") return;
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setSearchResults([]);
      setSearching(false);
      setSearchError(null);
      return;
    }

    let cancelled = false;
    setSearching(true);
    setSearchError(null);

    const timer = window.setTimeout(() => {
      void searchWeatherCities(trimmed)
        .then((res) => {
          if (!cancelled) {
            setSearchResults(res);
            setSearching(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setSearchError("Gagal mencari kota. Periksa koneksi internet.");
            setSearchResults([]);
            setSearching(false);
          }
        });
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [view, searchQuery]);

  const pickLocation = (loc: WeatherLocation) => {
    onSelectLocation(loc);
    setView("today");
  };

  const t = (c: number) => formatTempValue(c, tempUnit);
  const hourlySlice = weather.hourly.slice(0, 6);
  const dailySlice = weather.daily.slice(0, 5);

  // Global 5-day temperature span for proportional Apple-Weather style range bars
  const weekMin =
    dailySlice.length > 0 ? Math.min(...dailySlice.map((d) => d.minTemp)) : weather.tempMin;
  const weekMax =
    dailySlice.length > 0 ? Math.max(...dailySlice.map((d) => d.maxTemp)) : weather.tempMax;
  const weekSpan = Math.max(1, weekMax - weekMin);

  const suggestedPresets = DEFAULT_WEATHER_LOCATIONS.filter(
    (preset) => !savedLocations.some((s) => s.city.toLowerCase() === preset.city.toLowerCase())
  );

  const uvInfo = uvCategoryId(weather.uvIndex);

  return (
    <div className="flex h-[278px] w-full flex-col gap-2">
      {/* Top Bar: Location Selector + View Switcher + °C/°F + Refresh */}
      <div className="flex shrink-0 items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setView((v) => (v === "locations" ? "today" : "locations"))}
          style={
            view === "locations"
              ? {
                  backgroundColor: "var(--t-accent-bg)",
                  borderColor: "var(--t-accent-ring)",
                  color: "var(--t-accent-text)",
                }
              : undefined
          }
          className={`flex min-w-0 max-w-[205px] items-center gap-1.5 rounded-[10px] border px-2.5 py-1 text-left transition-all active:scale-[0.98] ${
            view === "locations"
              ? ""
              : "border-white/[0.1] bg-white/[0.05] text-white hover:border-white/20 hover:bg-white/[0.09]"
          }`}
        >
          <MapPin
            className={`h-3.5 w-3.5 shrink-0 text-[var(--t-accent-soft)] ${
              detectingLocation ? "animate-pulse" : ""
            }`}
          />
          <span className="truncate text-[12px] font-semibold">
            {detectingLocation ? "Mendeteksi..." : weather.city}
          </span>
          <ChevronDown
            className={`h-3 w-3 shrink-0 text-white/60 transition-transform duration-200 ${
              view === "locations" ? "rotate-180" : ""
            }`}
          />
          {weather.isLive && weather.updatedAt && view !== "locations" && (
            <span className="ml-0.5 flex shrink-0 items-center gap-1 text-[10px] font-medium text-white/55 tabular-nums">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              {weather.updatedAt}
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {view === "locations" ? (
            <button
              type="button"
              onClick={() => setView("today")}
              className="h-7 rounded-[9px] border border-white/[0.1] bg-white/[0.06] px-2.5 text-[11px] font-semibold text-white/85 transition-colors hover:bg-white/[0.12] hover:text-white"
            >
              Selesai
            </button>
          ) : (
            <div
              role="tablist"
              aria-label="Tampilan prakiraan cuaca"
              className="inline-flex items-center gap-0.5 rounded-[10px] border border-white/[0.09] bg-white/[0.045] p-[2.5px]"
            >
              {(
                [
                  { id: "today", label: "Hari Ini" },
                  { id: "week", label: "5 Hari" },
                ] as const
              ).map((item) => {
                const active = view === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setView(item.id)}
                    style={
                      active
                        ? {
                            backgroundColor: "var(--t-accent-bg)",
                            color: "var(--t-accent-text)",
                            boxShadow: "inset 0 0 0 1px var(--t-accent-ring)",
                          }
                        : undefined
                    }
                    className={`rounded-[7.5px] px-2 py-0.5 text-[11px] font-semibold transition-all ${
                      active ? "" : "text-white/60 hover:text-white"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={onToggleUnit}
            title={`Ubah satuan ke °${tempUnit === "C" ? "F" : "C"}`}
            aria-label={`Satuan suhu saat ini derajat ${tempUnit}`}
            className="grid h-7 w-7 place-items-center rounded-[9px] border border-white/[0.09] bg-white/[0.045] text-[11px] font-bold text-white/80 tabular-nums transition-all hover:bg-white/[0.1] hover:text-white active:scale-95"
          >
            °{tempUnit}
          </button>

          <button
            type="button"
            onClick={onRefresh}
            title="Perbarui cuaca sekarang"
            aria-label="Perbarui cuaca sekarang"
            className="grid h-7 w-7 place-items-center rounded-[9px] border border-white/[0.09] bg-white/[0.045] text-white/75 transition-all hover:bg-white/[0.1] hover:text-white active:scale-95"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* VIEW 1: HARI INI (Atmospheric Hero + Key Metrics + 6-Hour Forecast) */}
      {view === "today" && (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          {/* Atmospheric Current Weather Hero */}
          <div
            style={{ background: atmosphericHeroGradient(weather.icon, weather.isDay) }}
            className="flex shrink-0 flex-col justify-between rounded-[15px] border border-[var(--notch-border)] px-3.5 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
          >
            <div className="flex items-center justify-between gap-3">
              {/* Left: Weather Icon + Temperature + Condition */}
              <div className="flex min-w-0 items-center gap-3">
                <WeatherGlyph kind={weather.icon} className="h-10 w-10 shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-baseline gap-2">
                    <span className="text-[34px] leading-none font-bold tracking-[-0.035em] text-white tabular-nums">
                      {t(weather.temp)}°
                    </span>
                    <span className="text-[11px] font-medium text-white/62 tabular-nums">
                      T {t(weather.tempMax)}° · R {t(weather.tempMin)}°
                    </span>
                  </div>
                  <div className="mt-1 truncate text-[12px] font-semibold text-white/92">
                    {weather.condition}
                    <span className="ml-1.5 font-normal text-white/60 tabular-nums">
                      · Terasa {t(weather.feelsLike)}°
                    </span>
                  </div>
                </div>
              </div>

              {/* Right: Compact 2x2 Live Metrics (No Heavy Nested Cards) */}
              <div className="grid shrink-0 grid-cols-2 gap-x-3.5 gap-y-1.5 border-l border-white/[0.09] pl-3 text-[11px]">
                <div className="flex items-center gap-1.5" title="Peluang hujan jam ini">
                  <Droplets className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                  <span className="font-semibold text-white tabular-nums">
                    {weather.rainChance}%
                  </span>
                </div>

                <div className="flex items-center gap-1.5" title="Kelembapan udara">
                  <Droplet className="h-3.5 w-3.5 shrink-0 text-white/65" />
                  <span className="font-semibold text-white tabular-nums">
                    {weather.humidity}%
                  </span>
                </div>

                <div
                  className="flex items-center gap-1.5"
                  title={`Kecepatan angin dari arah ${weather.windDir}`}
                >
                  <Wind className="h-3.5 w-3.5 shrink-0 text-white/65" />
                  <span className="font-semibold text-white tabular-nums">
                    {weather.windKmh} <span className="text-[9.5px] text-white/55">km/j</span>
                  </span>
                </div>

                <div
                  className="flex items-center gap-1.5"
                  title={`Indeks UV: ${weather.uvIndex} (${uvInfo.label})`}
                >
                  <SunMedium className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                  <span className={`font-semibold tabular-nums ${uvToneClasses(weather.uvIndex)}`}>
                    UV {weather.uvIndex}
                  </span>
                </div>
              </div>
            </div>

            {/* Smart Practical Weather Tip + Sunrise/Sunset */}
            <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/[0.08] pt-1.5 text-[10.5px]">
              <span
                title={weather.error ?? weather.advice}
                className={`truncate font-medium ${
                  weather.error ? "text-amber-200" : "text-white/75"
                }`}
              >
                {weather.error ?? weather.advice}
              </span>

              {(weather.sunrise || weather.sunset) && (
                <div className="flex shrink-0 items-center gap-2 text-white/60 tabular-nums">
                  {weather.sunrise && (
                    <span className="inline-flex items-center gap-1" title="Matahari terbit">
                      <Sunrise className="h-3 w-3 text-amber-300/85" />
                      {weather.sunrise}
                    </span>
                  )}
                  {weather.sunset && (
                    <span className="inline-flex items-center gap-1" title="Matahari terbenam">
                      <Sunset className="h-3 w-3 text-rose-300/85" />
                      {weather.sunset}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 6-Hour Forecast Strip */}
          <div className="flex min-h-0 flex-1 flex-col justify-between rounded-[14px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3 py-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-white/80">Prakiraan per jam</span>
              <span className="text-[10.5px] text-white/55">
                Angin {weather.windDir} · UV {uvInfo.label}
              </span>
            </div>

            {hourlySlice.length > 0 ? (
              <div className="grid flex-1 grid-cols-6 gap-1.5 pt-1.5">
                {hourlySlice.map((slot) => (
                  <div
                    key={slot.timeIso}
                    title={`${slot.label} · ${slot.condition} · Hujan ${slot.rainChance}%`}
                    style={
                      slot.isNow
                        ? {
                            backgroundColor: "var(--t-accent-bg)",
                            boxShadow: "inset 0 0 0 1px var(--t-accent-ring)",
                          }
                        : undefined
                    }
                    className={`flex flex-col items-center justify-between rounded-[10px] py-2 text-center transition-colors ${
                      slot.isNow ? "" : "bg-white/[0.03] hover:bg-white/[0.07]"
                    }`}
                  >
                    <span
                      className={`text-[10px] font-semibold tabular-nums ${
                        slot.isNow ? "text-[var(--t-accent-text)]" : "text-white/62"
                      }`}
                    >
                      {slot.label}
                    </span>

                    <WeatherGlyph kind={slot.icon} className="h-4 w-4" />

                    <span className="text-[12.5px] leading-none font-bold text-white tabular-nums">
                      {t(slot.temp)}°
                    </span>

                    <span
                      className={`text-[9.5px] leading-none font-semibold tabular-nums ${
                        slot.rainChance >= 20 ? "text-sky-300" : "text-white/35"
                      }`}
                    >
                      {slot.rainChance >= 10 ? `${slot.rainChance}%` : "·"}
                    </span>
                  </div>
                ))}
              </div>
            ) : loading ? (
              <div className="grid grid-cols-6 gap-1.5 pt-1">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div
                    key={i}
                    className="h-[68px] animate-pulse rounded-[10px] bg-white/[0.05]"
                  />
                ))}
              </div>
            ) : (
              <div className="flex flex-1 items-center justify-between gap-2 text-[11px] text-white/60">
                <span>Prakiraan per jam belum tersedia saat offline.</span>
                <button
                  type="button"
                  onClick={onRefresh}
                  className="rounded-full bg-white/10 px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-white/18"
                >
                  Muat ulang
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 2: 5-DAY FORECAST WITH RELATIVE TEMPERATURE RANGE BARS */}
      {view === "week" && (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <div className="flex min-h-0 flex-1 flex-col justify-between divide-y divide-white/[0.06] rounded-[14px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3 py-1">
            {dailySlice.length > 0 ? (
              dailySlice.map((day, idx) => {
                const leftPct = ((day.minTemp - weekMin) / weekSpan) * 100;
                const widthPct = Math.max(12, ((day.maxTemp - day.minTemp) / weekSpan) * 100);
                return (
                  <div
                    key={day.dateIso}
                    title={`${day.dayLabel}: ${day.condition} · Peluang hujan ${day.rainChance}%`}
                    className="flex flex-1 items-center gap-2.5 py-1"
                  >
                    <span
                      className={`w-[54px] shrink-0 text-[12px] font-semibold ${
                        idx === 0 ? "text-white" : "text-white/80"
                      }`}
                    >
                      {day.dayLabel}
                    </span>

                    <div className="flex w-[54px] shrink-0 items-center gap-1.5">
                      <WeatherGlyph kind={day.icon} className="h-4 w-4 shrink-0" />
                      <span
                        className={`text-[10.5px] font-semibold tabular-nums ${
                          day.rainChance >= 20 ? "text-sky-300" : "text-white/35"
                        }`}
                      >
                        {day.rainChance >= 15 ? `${day.rainChance}%` : ""}
                      </span>
                    </div>

                    <span className="w-[32px] shrink-0 text-right text-[11.5px] font-medium text-white/60 tabular-nums">
                      {t(day.minTemp)}°
                    </span>

                    <div className="relative h-[5px] flex-1 overflow-hidden rounded-full bg-white/[0.1]">
                      <div
                        className="absolute top-0 bottom-0 rounded-full"
                        style={{
                          left: `${Math.min(88, Math.max(0, leftPct))}%`,
                          width: `${Math.min(100 - leftPct, widthPct)}%`,
                          background:
                            "linear-gradient(to right, #60a5fa 0%, #f5b52e 55%, #fb7185 100%)",
                        }}
                      />
                    </div>

                    <span className="w-[32px] shrink-0 text-right text-[12px] font-bold text-white tabular-nums">
                      {t(day.maxTemp)}°
                    </span>
                  </div>
                );
              })
            ) : (
              <div className="flex flex-1 items-center justify-center text-[11.5px] text-white/60">
                {loading ? "Memuat prakiraan 5 hari..." : "Data 5 hari belum tersedia."}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center justify-between rounded-[12px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3 py-1.5 text-[10.5px] text-white/70">
            <div className="flex items-center gap-3 tabular-nums">
              {weather.sunrise && (
                <span className="inline-flex items-center gap-1">
                  <Sunrise className="h-3.5 w-3.5 text-amber-300" />
                  Terbit {weather.sunrise}
                </span>
              )}
              {weather.sunset && (
                <span className="inline-flex items-center gap-1">
                  <Sunset className="h-3.5 w-3.5 text-rose-300" />
                  Terbenam {weather.sunset}
                </span>
              )}
            </div>
            <span className="text-white/55">
              {weather.region ? `${weather.city}, ${weather.region}` : weather.city}
            </span>
          </div>
        </div>
      )}

      {/* VIEW 3: LOCATION PICKER, LIVE CITY SEARCH & AUTO-DETECT */}
      {view === "locations" && (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          {/* Search Input + Auto-Detect Location Button */}
          <div className="flex shrink-0 items-center gap-1.5">
            <div className="relative flex flex-1 items-center">
              <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-white/50" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setView("today");
                  } else if (e.key === "Enter" && searchResults.length > 0) {
                    pickLocation(searchResults[0]);
                  }
                }}
                placeholder="Cari kota (Depok, Malang, Tokyo...)"
                className="h-8 w-full rounded-[10px] border border-white/[0.12] bg-white/[0.06] pr-7 pl-8 text-[12px] text-white placeholder:text-white/45 focus:border-[var(--t-accent-ring)] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Hapus pencarian"
                  className="absolute right-2 grid h-4 w-4 place-items-center rounded-full text-white/55 hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <button
              type="button"
              disabled={detectingLocation}
              onClick={() => {
                onDetectLocation();
                setView("today");
              }}
              style={{
                background:
                  "linear-gradient(135deg, var(--t-accent) 0%, var(--t-accent-deep) 100%)",
              }}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] px-2.5 text-[11px] font-semibold text-white shadow-[0_3px_10px_-2px_var(--t-glow)] transition-all hover:brightness-110 active:scale-95 disabled:opacity-60"
            >
              <LocateFixed className={`h-3.5 w-3.5 ${detectingLocation ? "animate-spin" : ""}`} />
              <span>{detectingLocation ? "Mendeteksi..." : "Lokasi Saya"}</span>
            </button>
          </div>

          {/* Search Results OR Saved + Popular Cities */}
          <div className="orbit-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-0.5">
            {searchQuery.trim().length >= 2 ? (
              searching ? (
                <div className="flex flex-1 items-center justify-center text-[11.5px] text-white/60">
                  Mencari &ldquo;{searchQuery.trim()}&rdquo;...
                </div>
              ) : searchError ? (
                <div className="flex flex-1 items-center justify-center text-[11.5px] text-amber-200">
                  {searchError}
                </div>
              ) : searchResults.length === 0 ? (
                <div className="flex flex-1 items-center justify-center text-[11.5px] text-white/55">
                  Kota tidak ditemukan. Coba nama kota yang lebih umum.
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  {searchResults.map((res) => (
                    <button
                      key={res.id}
                      type="button"
                      onClick={() => pickLocation(res)}
                      className="flex w-full items-center justify-between gap-2 rounded-[11px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3 py-2 text-left transition-colors hover:border-[var(--t-accent-ring)] hover:bg-white/[0.08]"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[12px] font-semibold text-white">
                          {res.city}
                        </div>
                        <div className="truncate text-[10.5px] text-white/58">
                          {[res.region, res.country].filter(Boolean).join(", ") ||
                            `${res.lat.toFixed(2)}, ${res.lon.toFixed(2)}`}
                        </div>
                      </div>
                      <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-white/85">
                        Pilih
                      </span>
                    </button>
                  ))}
                </div>
              )
            ) : (
              <>
                <div className="flex flex-col gap-1">
                  <div className="px-0.5 text-[11px] font-medium text-white/60">
                    Kota tersimpan
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {savedLocations.map((loc) => {
                      const isSelected = loc.id === activeLocation.id;
                      return (
                        <div
                          key={loc.id}
                          style={
                            isSelected
                              ? {
                                  borderColor: "var(--t-accent-ring)",
                                  backgroundColor: "var(--t-accent-bg)",
                                }
                              : undefined
                          }
                          className={`group flex items-center justify-between gap-1 rounded-[11px] border px-2.5 py-1.5 transition-colors ${
                            isSelected
                              ? ""
                              : "border-[var(--notch-border)] bg-[var(--notch-surface)] hover:bg-white/[0.08]"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => pickLocation(loc)}
                            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                          >
                            {isSelected ? (
                              <Check className="h-3 w-3 shrink-0 text-[var(--t-accent-text)] stroke-[2.7]" />
                            ) : (
                              <MapPin className="h-3 w-3 shrink-0 text-white/45" />
                            )}
                            <div className="min-w-0">
                              <div className="truncate text-[11.5px] font-semibold text-white">
                                {loc.city}
                              </div>
                              {loc.region && (
                                <div className="truncate text-[9.5px] text-white/52">
                                  {loc.region}
                                </div>
                              )}
                            </div>
                          </button>

                          {savedLocations.length > 1 && (
                            <button
                              type="button"
                              onClick={() => onRemoveSavedLocation(loc.id)}
                              title={`Hapus ${loc.city} dari daftar`}
                              aria-label={`Hapus ${loc.city}`}
                              className="grid h-5 w-5 shrink-0 place-items-center rounded-md text-white/35 opacity-0 transition-all group-hover:opacity-100 hover:bg-white/12 hover:text-white"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {suggestedPresets.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <div className="px-0.5 text-[11px] font-medium text-white/60">
                      Kota populer lainnya
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {suggestedPresets.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => pickLocation(preset)}
                          className="rounded-full border border-white/[0.08] bg-white/[0.05] px-2.5 py-1 text-[11px] font-medium text-white/75 transition-colors hover:border-white/20 hover:bg-white/[0.11] hover:text-white"
                        >
                          {preset.city}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
