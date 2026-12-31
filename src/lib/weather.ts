import type {
  DailyForecastItem,
  HourlyForecastItem,
  TempUnit,
  WeatherIconKind,
  WeatherLocation,
  WeatherState,
} from "../types/widgets";

export const DEFAULT_WEATHER_LOCATIONS: WeatherLocation[] = [
  { id: "preset:jakarta", city: "Jakarta", region: "DKI Jakarta", country: "Indonesia", lat: -6.2088, lon: 106.8456 },
  { id: "preset:bandung", city: "Bandung", region: "Jawa Barat", country: "Indonesia", lat: -6.9175, lon: 107.6191 },
  { id: "preset:surabaya", city: "Surabaya", region: "Jawa Timur", country: "Indonesia", lat: -7.2575, lon: 112.7521 },
  { id: "preset:yogyakarta", city: "Yogyakarta", region: "DI Yogyakarta", country: "Indonesia", lat: -7.7956, lon: 110.3695 },
  { id: "preset:denpasar", city: "Denpasar", region: "Bali", country: "Indonesia", lat: -8.6705, lon: 115.2126 },
  { id: "preset:semarang", city: "Semarang", region: "Jawa Tengah", country: "Indonesia", lat: -6.9667, lon: 110.4167 },
  { id: "preset:medan", city: "Medan", region: "Sumatera Utara", country: "Indonesia", lat: 3.5952, lon: 98.6722 },
  { id: "preset:makassar", city: "Makassar", region: "Sulawesi Selatan", country: "Indonesia", lat: -5.1477, lon: 119.4327 },
];

const ACTIVE_LOCATION_KEY = "orbit_notch_weather_active_v2";
const SAVED_LOCATIONS_KEY = "orbit_notch_weather_saved_v2";
const WEATHER_CACHE_KEY = "orbit_notch_weather_cache_v2";
const TEMP_UNIT_KEY = "orbit_notch_temp_unit_v1";
const LEGACY_CITY_KEY = "orbit_notch_city_v1";

export function formatTempValue(tempC: number, unit: TempUnit): number {
  if (unit === "F") {
    return Math.round((tempC * 9) / 5 + 32);
  }
  return Math.round(tempC);
}

export function loadTempUnit(): TempUnit {
  try {
    return localStorage.getItem(TEMP_UNIT_KEY) === "F" ? "F" : "C";
  } catch {
    return "C";
  }
}

export function saveTempUnit(unit: TempUnit): void {
  try {
    localStorage.setItem(TEMP_UNIT_KEY, unit);
  } catch {
    // ignore storage failures
  }
}

export function loadSavedLocations(): WeatherLocation[] {
  try {
    const raw = localStorage.getItem(SAVED_LOCATIONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as WeatherLocation[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.filter(
          (item) =>
            typeof item?.id === "string" &&
            typeof item?.city === "string" &&
            typeof item?.lat === "number" &&
            typeof item?.lon === "number"
        );
      }
    }
  } catch {
    // fall back to default saved list
  }
  return DEFAULT_WEATHER_LOCATIONS.slice(0, 5);
}

export function saveSavedLocations(locations: WeatherLocation[]): void {
  try {
    localStorage.setItem(SAVED_LOCATIONS_KEY, JSON.stringify(locations.slice(0, 8)));
  } catch {
    // ignore
  }
}

export function loadActiveLocation(): WeatherLocation {
  try {
    const raw = localStorage.getItem(ACTIVE_LOCATION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as WeatherLocation;
      if (
        typeof parsed?.id === "string" &&
        typeof parsed?.city === "string" &&
        typeof parsed?.lat === "number" &&
        typeof parsed?.lon === "number"
      ) {
        return parsed;
      }
    }

    // Migrate legacy single-city preference cleanly
    const legacy = localStorage.getItem(LEGACY_CITY_KEY);
    if (legacy) {
      const found = DEFAULT_WEATHER_LOCATIONS.find((c) => c.city === legacy);
      if (found) return found;
    }
  } catch {
    // ignore
  }
  return DEFAULT_WEATHER_LOCATIONS[0];
}

export function saveActiveLocation(loc: WeatherLocation): void {
  try {
    localStorage.setItem(ACTIVE_LOCATION_KEY, JSON.stringify(loc));
    localStorage.setItem(LEGACY_CITY_KEY, loc.city);
  } catch {
    // ignore
  }
}

export function loadCachedWeather(locationId: string): WeatherState | null {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, WeatherState>;
    const cached = map[locationId];
    if (cached && typeof cached.temp === "number" && Array.isArray(cached.hourly)) {
      return { ...cached, isLive: false };
    }
  } catch {
    // ignore
  }
  return null;
}

export function saveCachedWeather(state: WeatherState): void {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    const map: Record<string, WeatherState> = raw ? (JSON.parse(raw) as Record<string, WeatherState>) : {};
    map[state.locationId] = state;
    // Keep cache compact (max 8 recent cities)
    const keys = Object.keys(map);
    if (keys.length > 8) {
      delete map[keys[0]];
    }
    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function makeFallbackWeather(loc: WeatherLocation): WeatherState {
  const cached = loadCachedWeather(loc.id);
  if (cached) return cached;

  const isCoolHighland = loc.city.toLowerCase().includes("bandung");
  const baseTemp = isCoolHighland ? 24 : 30;
  return {
    locationId: loc.id,
    city: loc.city,
    region: loc.region,
    temp: baseTemp,
    feelsLike: baseTemp + 2,
    tempMin: baseTemp - 4,
    tempMax: baseTemp + 3,
    humidity: 72,
    windKmh: 11,
    windDir: "Timur",
    rainChance: 20,
    uvIndex: 5,
    sunrise: "05.45",
    sunset: "17.55",
    isDay: true,
    condition: "Memuat cuaca...",
    icon: "partly-cloudy",
    advice: "Mengambil data cuaca terbaru dari Open-Meteo",
    hourly: [],
    daily: [],
    updatedAt: null,
    isLive: false,
    error: null,
  };
}

export function decodeWmoCode(code: number, isDay: boolean): { condition: string; icon: WeatherIconKind } {
  if (code === 0) {
    return { condition: isDay ? "Cerah" : "Cerah Malam", icon: isDay ? "clear-day" : "clear-night" };
  }
  if (code === 1 || code === 2) {
    return {
      condition: isDay ? "Cerah Berawan" : "Berawan Tipis",
      icon: isDay ? "partly-cloudy" : "clear-night",
    };
  }
  if (code === 3) {
    return { condition: "Berawan", icon: "cloudy" };
  }
  if (code === 45 || code === 48) {
    return { condition: "Berkabut", icon: "fog" };
  }
  if (code >= 51 && code <= 57) {
    return { condition: "Gerimis", icon: "rain" };
  }
  if (code === 61 || code === 80) {
    return { condition: "Hujan Ringan", icon: "rain" };
  }
  if ((code >= 62 && code <= 67) || (code >= 81 && code <= 82)) {
    const heavy = code === 65 || code === 82;
    return { condition: heavy ? "Hujan Lebat" : "Hujan", icon: "rain" };
  }
  if (code >= 71 && code <= 77) {
    return { condition: "Salju", icon: "cloudy" };
  }
  if (code >= 95) {
    return { condition: "Badai Petir", icon: "storm" };
  }
  return { condition: "Berawan", icon: "partly-cloudy" };
}

function compassDirectionId(deg: number | undefined): string {
  if (typeof deg !== "number" || !Number.isFinite(deg)) return "—";
  const dirs = ["Utara", "Timur Laut", "Timur", "Tenggara", "Selatan", "Barat Daya", "Barat", "Barat Laut"];
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}

export function uvCategoryId(uv: number): { label: string; tone: "low" | "mod" | "high" | "extreme" } {
  if (uv >= 8) return { label: "Sangat Tinggi", tone: "extreme" };
  if (uv >= 6) return { label: "Tinggi", tone: "high" };
  if (uv >= 3) return { label: "Sedang", tone: "mod" };
  return { label: "Rendah", tone: "low" };
}

function formatClockFromIso(iso: string | undefined): string | null {
  if (!iso) return null;
  const idx = iso.indexOf("T");
  if (idx < 0) return null;
  const hhmm = iso.slice(idx + 1, idx + 6);
  return hhmm.length === 5 ? hhmm.replace(":", ".") : null;
}

function formatDayLabelId(dateIso: string, idx: number): string {
  if (idx === 0) return "Hari ini";
  if (idx === 1) return "Besok";
  const [y, m, d] = dateIso.split("-").map(Number);
  if (!y || !m || !d) return dateIso;
  const dateObj = new Date(y, m - 1, d);
  return new Intl.DateTimeFormat("id-ID", { weekday: "short" }).format(dateObj);
}

function buildSmartAdvice(params: {
  icon: WeatherIconKind;
  temp: number;
  feelsLike: number;
  rainChance: number;
  uvIndex: number;
  windKmh: number;
  isDay: boolean;
  hourly: HourlyForecastItem[];
}): string {
  const { icon, temp, feelsLike, rainChance, uvIndex, windKmh, isDay, hourly } = params;

  if (icon === "storm") {
    return "Waspada badai petir · hindari aktivitas luar ruangan";
  }
  if (icon === "rain") {
    return "Sedang hujan · siapkan payung atau jas hujan";
  }

  const upcomingRain = hourly.slice(1, 6).find((h) => h.rainChance >= 55);
  if (upcomingRain) {
    return `Peluang hujan ${upcomingRain.rainChance}% sekitar pukul ${upcomingRain.label} · bawa payung`;
  }
  if (rainChance >= 45) {
    return `Peluang hujan ${rainChance}% dalam waktu dekat · siapkan payung`;
  }
  if (isDay && uvIndex >= 7) {
    return `UV ${uvIndex} (${uvCategoryId(uvIndex).label.toLowerCase()}) · gunakan tabir surya di luar`;
  }
  if (windKmh >= 30) {
    return `Angin cukup kencang (${windKmh} km/j) · hati-hati berkendara`;
  }
  if (feelsLike >= 36 || temp >= 34) {
    return "Udara cukup terik · pastikan minum air yang cukup";
  }
  if (temp <= 21) {
    return "Udara sejuk · cocok pakai jaket tipis di luar";
  }
  return isDay
    ? "Cuaca bersahabat untuk aktivitas harian"
    : "Malam tenang dan nyaman untuk beristirahat";
}

interface OpenMeteoResponse {
  current?: {
    time?: string;
    temperature_2m?: number;
    apparent_temperature?: number;
    relative_humidity_2m?: number;
    is_day?: number;
    weather_code?: number;
    wind_speed_10m?: number;
    wind_direction_10m?: number;
  };
  hourly?: {
    time?: string[];
    temperature_2m?: number[];
    weather_code?: number[];
    precipitation_probability?: number[];
    uv_index?: number[];
    is_day?: number[];
  };
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    sunrise?: string[];
    sunset?: string[];
    precipitation_probability_max?: number[];
    uv_index_max?: number[];
  };
}

export async function fetchLiveWeather(loc: WeatherLocation): Promise<WeatherState> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat.toFixed(4)}&longitude=${loc.lon.toFixed(4)}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m,wind_direction_10m` +
    `&hourly=temperature_2m,weather_code,precipitation_probability,uv_index,is_day` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max,uv_index_max` +
    `&forecast_days=5&timezone=auto`;

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8500);

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as OpenMeteoResponse;
    const cur = json.current;
    if (!cur || typeof cur.temperature_2m !== "number") {
      throw new Error("Format respons cuaca tidak valid");
    }

    const isDay = (cur.is_day ?? 1) === 1;
    const { condition, icon } = decodeWmoCode(cur.weather_code ?? 2, isDay);

    // Build next 8 hours aligned cleanly to the location's current local hour
    const hourlyTimes = json.hourly?.time ?? [];
    const hourlyTemps = json.hourly?.temperature_2m ?? [];
    const hourlyCodes = json.hourly?.weather_code ?? [];
    const hourlyRain = json.hourly?.precipitation_probability ?? [];
    const hourlyUv = json.hourly?.uv_index ?? [];
    const hourlyIsDay = json.hourly?.is_day ?? [];

    const curHourPrefix = (cur.time ?? "").slice(0, 13); // "YYYY-MM-DDTHH"
    let startIdx = hourlyTimes.findIndex((t) => t.startsWith(curHourPrefix));
    if (startIdx < 0) startIdx = 0;

    const hourly: HourlyForecastItem[] = [];
    for (let offset = 0; offset < 8; offset++) {
      const i = startIdx + offset;
      if (i >= hourlyTimes.length) break;
      const tIso = hourlyTimes[i];
      const hIsDay = (hourlyIsDay[i] ?? (isDay ? 1 : 0)) === 1;
      const decoded = decodeWmoCode(hourlyCodes[i] ?? cur.weather_code ?? 2, hIsDay);
      const clock = formatClockFromIso(tIso) ?? tIso.slice(11, 16);
      hourly.push({
        timeIso: tIso,
        label: offset === 0 ? "Skrg" : clock,
        temp: Math.round(offset === 0 ? cur.temperature_2m : hourlyTemps[i] ?? cur.temperature_2m),
        icon: offset === 0 ? icon : decoded.icon,
        rainChance: Math.round(hourlyRain[i] ?? 0),
        condition: offset === 0 ? condition : decoded.condition,
        isNow: offset === 0,
      });
    }

    // Build 5-day daily forecast
    const dailyTimes = json.daily?.time ?? [];
    const dailyCodes = json.daily?.weather_code ?? [];
    const dailyMax = json.daily?.temperature_2m_max ?? [];
    const dailyMin = json.daily?.temperature_2m_min ?? [];
    const dailyRain = json.daily?.precipitation_probability_max ?? [];
    const daily: DailyForecastItem[] = [];

    for (let i = 0; i < Math.min(5, dailyTimes.length); i++) {
      const decoded = decodeWmoCode(dailyCodes[i] ?? 2, true);
      daily.push({
        dateIso: dailyTimes[i],
        dayLabel: formatDayLabelId(dailyTimes[i], i),
        minTemp: Math.round(dailyMin[i] ?? cur.temperature_2m - 3),
        maxTemp: Math.round(dailyMax[i] ?? cur.temperature_2m + 3),
        icon: decoded.icon,
        condition: decoded.condition,
        rainChance: Math.round(dailyRain[i] ?? 0),
      });
    }

    const temp = Math.round(cur.temperature_2m);
    const feelsLike = Math.round(cur.apparent_temperature ?? cur.temperature_2m);
    const humidity = Math.round(cur.relative_humidity_2m ?? 70);
    const windKmh = Math.round(cur.wind_speed_10m ?? 0);
    const windDir = compassDirectionId(cur.wind_direction_10m);
    const rainChance = Math.round(hourlyRain[startIdx] ?? dailyRain[0] ?? 0);
    const uvIndex = Math.round(hourlyUv[startIdx] ?? json.daily?.uv_index_max?.[0] ?? 0);
    const tempMin = daily[0]?.minTemp ?? temp - 3;
    const tempMax = daily[0]?.maxTemp ?? temp + 3;
    const sunrise = formatClockFromIso(json.daily?.sunrise?.[0]);
    const sunset = formatClockFromIso(json.daily?.sunset?.[0]);

    const now = new Date();
    const hh = now.getHours().toString().padStart(2, "0");
    const mm = now.getMinutes().toString().padStart(2, "0");

    const state: WeatherState = {
      locationId: loc.id,
      city: loc.city,
      region: loc.region,
      temp,
      feelsLike,
      tempMin,
      tempMax,
      humidity,
      windKmh,
      windDir,
      rainChance,
      uvIndex,
      sunrise,
      sunset,
      isDay,
      condition,
      icon,
      advice: buildSmartAdvice({
        icon,
        temp,
        feelsLike,
        rainChance,
        uvIndex,
        windKmh,
        isDay,
        hourly,
      }),
      hourly,
      daily,
      updatedAt: `${hh}.${mm}`,
      isLive: true,
      error: null,
    };

    saveCachedWeather(state);
    return state;
  } finally {
    window.clearTimeout(timeout);
  }
}

interface GeocodingResponse {
  results?: Array<{
    id?: number;
    name?: string;
    admin1?: string;
    country?: string;
    latitude?: number;
    longitude?: number;
  }>;
}

export async function searchWeatherCities(query: string): Promise<WeatherLocation[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const url =
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(trimmed)}` +
    `&count=6&language=id&format=json`;

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 7000);

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as GeocodingResponse;
    const rows = json.results ?? [];
    return rows
      .filter(
        (r): r is Required<Pick<typeof r, "name" | "latitude" | "longitude">> & typeof r =>
          typeof r.name === "string" &&
          typeof r.latitude === "number" &&
          typeof r.longitude === "number"
      )
      .map((r) => ({
        id: r.id ? `geo:${r.id}` : `geo:${r.latitude.toFixed(3)},${r.longitude.toFixed(3)}`,
        city: r.name.replace(/^Kota\s+/i, "").trim(),
        region: r.admin1,
        country: r.country,
        lat: r.latitude,
        lon: r.longitude,
      }));
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function detectCurrentLocation(): Promise<WeatherLocation> {
  // Primary: GeoJS (HTTPS, CORS-friendly, no key)
  const endpoints = [
    async (): Promise<WeatherLocation | null> => {
      const ctrl = new AbortController();
      const t = window.setTimeout(() => ctrl.abort(), 6000);
      try {
        const res = await fetch("https://get.geojs.io/v1/ip/geo.json", { signal: ctrl.signal });
        if (!res.ok) return null;
        const data = (await res.json()) as {
          city?: string;
          region?: string;
          country?: string;
          latitude?: string;
          longitude?: string;
        };
        const lat = Number(data.latitude);
        const lon = Number(data.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
        return {
          id: `auto:${lat.toFixed(2)},${lon.toFixed(2)}`,
          city: data.city?.trim() || data.region?.trim() || "Lokasi Saya",
          region: data.region?.trim(),
          country: data.country?.trim(),
          lat,
          lon,
          isAuto: true,
        };
      } finally {
        window.clearTimeout(t);
      }
    },
    async (): Promise<WeatherLocation | null> => {
      const ctrl = new AbortController();
      const t = window.setTimeout(() => ctrl.abort(), 6000);
      try {
        const res = await fetch("https://ipwho.is/", { signal: ctrl.signal });
        if (!res.ok) return null;
        const data = (await res.json()) as {
          success?: boolean;
          city?: string;
          region?: string;
          country?: string;
          latitude?: number;
          longitude?: number;
        };
        if (data.success === false) return null;
        if (typeof data.latitude !== "number" || typeof data.longitude !== "number") return null;
        return {
          id: `auto:${data.latitude.toFixed(2)},${data.longitude.toFixed(2)}`,
          city: data.city?.trim() || data.region?.trim() || "Lokasi Saya",
          region: data.region?.trim(),
          country: data.country?.trim(),
          lat: data.latitude,
          lon: data.longitude,
          isAuto: true,
        };
      } finally {
        window.clearTimeout(t);
      }
    },
  ];

  for (const run of endpoints) {
    try {
      const loc = await run();
      if (loc) return loc;
    } catch {
      // try next provider
    }
  }
  throw new Error("Tidak dapat mendeteksi lokasi otomatis");
}

export function playFocusDoneChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99]; // C5 - E5 - G5 soft chord
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.14;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.08, start + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.75);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.8);
    });
  } catch {
    // Ignore if audio context is blocked
  }
}

/** Gentle stereo left-right test chime so users can immediately verify their active output device. */
export function playAudioTestChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const cues: Array<{ freq: number; pan: number; delay: number }> = [
      { freq: 587.33, pan: -0.75, delay: 0.0 }, // D5 Left
      { freq: 783.99, pan: 0.75, delay: 0.15 }, // G5 Right
      { freq: 1046.5, pan: 0.0, delay: 0.31 },  // C6 Center
    ];
    for (const cue of cues) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = cue.freq;
      const start = ctx.currentTime + cue.delay;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.09, start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.36);
      osc.connect(gain);
      if (typeof ctx.createStereoPanner === "function") {
        const panner = ctx.createStereoPanner();
        panner.pan.value = cue.pan;
        gain.connect(panner);
        panner.connect(ctx.destination);
      } else {
        gain.connect(ctx.destination);
      }
      osc.start(start);
      osc.stop(start + 0.4);
    }
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1100);
  } catch {
    // Ignore if audio context is unavailable
  }
}

/** Crisp two-note soft ping for incoming WhatsApp messages. */
export function playMessagePing(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [740, 987.77].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.095;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.075, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.27);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 700);
  } catch {
    // ignore
  }
}

/** Gentle double-pulse ring chime for incoming WhatsApp calls. */
export function playIncomingCallRing(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const pulses = [
      { f: 659.25, t: 0.0 },
      { f: 880.0, t: 0.14 },
      { f: 659.25, t: 0.36 },
      { f: 880.0, t: 0.5 },
    ];
    for (const p of pulses) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = p.f;
      const start = ctx.currentTime + p.t;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.08, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.2);
    }
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1000);
  } catch {
    // ignore
  }
}
