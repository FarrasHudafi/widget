export interface AdaptiveGlassPalette {
  surfaceTop: string;
  surfaceMid: string;
  surfaceBottom: string;
  surfaceTopGlass: string;
  surfaceMidGlass: string;
  surfaceBottomGlass: string;
  dockBg: string;
  innerSurface: string;
  glow: string;
  rim: string;
  rimTop: string;
  accent: string;
  accentDeep: string;
  accentSoft: string;
  accentBg: string;
  accentRing: string;
  accentText: string;
}

export type ThemePresetId = "obsidian" | "carbon" | "midnight" | "emerald" | "amethyst";

export interface ThemePreset {
  id: ThemePresetId;
  label: string;
  swatchBg: string;
  swatchAccent: string;
  palette: AdaptiveGlassPalette;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "obsidian",
    label: "Obsidian",
    swatchBg: "#141720",
    swatchAccent: "#3b82f6",
    palette: {
      surfaceTop: "rgba(14, 15, 19, 0.96)",
      surfaceMid: "rgba(18, 20, 26, 0.96)",
      surfaceBottom: "rgba(24, 27, 35, 0.97)",
      surfaceTopGlass: "rgba(14, 15, 19, 0.82)",
      surfaceMidGlass: "rgba(18, 20, 26, 0.80)",
      surfaceBottomGlass: "rgba(24, 27, 35, 0.85)",
      dockBg: "rgba(10, 11, 15, 0.92)",
      innerSurface: "rgba(14, 16, 22, 0.50)",
      glow: "rgba(96, 165, 250, 0.14)",
      rim: "rgba(255, 255, 255, 0.13)",
      rimTop: "rgba(255, 255, 255, 0.22)",
      accent: "#3b82f6",
      accentDeep: "#1d4ed8",
      accentSoft: "#93c5fd",
      accentBg: "rgba(59, 130, 246, 0.22)",
      accentRing: "rgba(147, 197, 253, 0.45)",
      accentText: "#eff6ff",
    },
  },
  {
    id: "carbon",
    label: "Carbon",
    swatchBg: "#181513",
    swatchAccent: "#f97316",
    palette: {
      surfaceTop: "rgba(18, 16, 14, 0.96)",
      surfaceMid: "rgba(24, 21, 18, 0.96)",
      surfaceBottom: "rgba(31, 26, 22, 0.97)",
      surfaceTopGlass: "rgba(18, 16, 14, 0.82)",
      surfaceMidGlass: "rgba(24, 21, 18, 0.80)",
      surfaceBottomGlass: "rgba(31, 26, 22, 0.85)",
      dockBg: "rgba(13, 12, 11, 0.92)",
      innerSurface: "rgba(20, 17, 15, 0.50)",
      glow: "rgba(249, 115, 22, 0.15)",
      rim: "rgba(255, 244, 234, 0.13)",
      rimTop: "rgba(255, 244, 234, 0.22)",
      accent: "#f97316",
      accentDeep: "#c2410c",
      accentSoft: "#fdba74",
      accentBg: "rgba(234, 88, 12, 0.24)",
      accentRing: "rgba(253, 186, 116, 0.45)",
      accentText: "#fff7ed",
    },
  },
  {
    id: "midnight",
    label: "Midnight",
    swatchBg: "#0f192d",
    swatchAccent: "#38bdf8",
    palette: {
      surfaceTop: "rgba(10, 16, 29, 0.96)",
      surfaceMid: "rgba(15, 24, 42, 0.96)",
      surfaceBottom: "rgba(21, 35, 58, 0.97)",
      surfaceTopGlass: "rgba(10, 16, 29, 0.82)",
      surfaceMidGlass: "rgba(15, 24, 42, 0.80)",
      surfaceBottomGlass: "rgba(21, 35, 58, 0.85)",
      dockBg: "rgba(8, 13, 24, 0.92)",
      innerSurface: "rgba(11, 18, 32, 0.50)",
      glow: "rgba(56, 189, 248, 0.18)",
      rim: "rgba(224, 242, 254, 0.15)",
      rimTop: "rgba(224, 242, 254, 0.24)",
      accent: "#0ea5e9",
      accentDeep: "#0369a1",
      accentSoft: "#7dd3fc",
      accentBg: "rgba(14, 165, 233, 0.24)",
      accentRing: "rgba(125, 211, 252, 0.46)",
      accentText: "#f0f9ff",
    },
  },
  {
    id: "emerald",
    label: "Emerald",
    swatchBg: "#0f1e19",
    swatchAccent: "#10b981",
    palette: {
      surfaceTop: "rgba(10, 18, 16, 0.96)",
      surfaceMid: "rgba(14, 26, 22, 0.96)",
      surfaceBottom: "rgba(20, 37, 31, 0.97)",
      surfaceTopGlass: "rgba(10, 18, 16, 0.82)",
      surfaceMidGlass: "rgba(14, 26, 22, 0.80)",
      surfaceBottomGlass: "rgba(20, 37, 31, 0.85)",
      dockBg: "rgba(8, 14, 12, 0.92)",
      innerSurface: "rgba(11, 20, 17, 0.50)",
      glow: "rgba(16, 185, 129, 0.17)",
      rim: "rgba(209, 250, 229, 0.14)",
      rimTop: "rgba(209, 250, 229, 0.22)",
      accent: "#10b981",
      accentDeep: "#047857",
      accentSoft: "#6ee7b7",
      accentBg: "rgba(16, 185, 129, 0.22)",
      accentRing: "rgba(110, 231, 183, 0.45)",
      accentText: "#ecfdf5",
    },
  },
  {
    id: "amethyst",
    label: "Amethyst",
    swatchBg: "#181426",
    swatchAccent: "#8b5cf6",
    palette: {
      surfaceTop: "rgba(15, 13, 22, 0.96)",
      surfaceMid: "rgba(21, 18, 32, 0.96)",
      surfaceBottom: "rgba(29, 24, 44, 0.97)",
      surfaceTopGlass: "rgba(15, 13, 22, 0.82)",
      surfaceMidGlass: "rgba(21, 18, 32, 0.80)",
      surfaceBottomGlass: "rgba(29, 24, 44, 0.85)",
      dockBg: "rgba(11, 10, 17, 0.92)",
      innerSurface: "rgba(16, 14, 24, 0.50)",
      glow: "rgba(139, 92, 246, 0.18)",
      rim: "rgba(237, 233, 254, 0.14)",
      rimTop: "rgba(237, 233, 254, 0.22)",
      accent: "#8b5cf6",
      accentDeep: "#6d28d9",
      accentSoft: "#c4b5fd",
      accentBg: "rgba(139, 92, 246, 0.24)",
      accentRing: "rgba(196, 181, 253, 0.46)",
      accentText: "#f5f3ff",
    },
  },
];

// Default sleek Obsidian Graphite palette
export const DEFAULT_ADAPTIVE_PALETTE: AdaptiveGlassPalette = THEME_PRESETS[0].palette;

const THEME_STORAGE_KEY = "orbit_notch_theme_preset_v1";

export function loadSavedThemeId(): ThemePresetId {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (THEME_PRESETS.some((p) => p.id === raw)) {
      return raw as ThemePresetId;
    }
  } catch {
    // ignore
  }
  return "obsidian";
}

export function saveThemeId(id: ThemePresetId): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, id);
  } catch {
    // ignore
  }
}

export function getThemePresetPalette(id: ThemePresetId): AdaptiveGlassPalette {
  return THEME_PRESETS.find((p) => p.id === id)?.palette ?? DEFAULT_ADAPTIVE_PALETTE;
}

const paletteCache = new Map<string, AdaptiveGlassPalette>();

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
  }

  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;

  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    "#" +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0"))
      .join("")
  );
}

/** Builds a refined, smoked dark obsidian tint from an album art hue (never garish or muddy). */
function buildSmokedAdaptivePalette(h: number, rawS: number, opacity = 0.96): AdaptiveGlassPalette {
  const safeHue = h;
  const bgSat = Math.min(0.28, Math.max(0.12, rawS * 0.34));
  const accentSat = Math.min(0.76, Math.max(0.48, rawS * 0.82));

  const [rTop, gTop, bTop] = hslToRgb(safeHue, bgSat * 0.7, 0.068);
  const [rMid, gMid, bMid] = hslToRgb(safeHue, bgSat * 0.85, 0.095);
  const [rBot, gBot, bBot] = hslToRgb(safeHue, bgSat, 0.13);
  const [rDock, gDock, bDock] = hslToRgb(safeHue, bgSat * 0.75, 0.055);
  const [rGlow, gGlow, bGlow] = hslToRgb(safeHue, accentSat, 0.52);
  const [rRim, gRim, bRim] = hslToRgb(safeHue, Math.min(0.32, bgSat + 0.08), 0.9);
  const [rAcc, gAcc, bAcc] = hslToRgb(safeHue, accentSat, 0.55);
  const [rDeep, gDeep, bDeep] = hslToRgb(safeHue, accentSat * 0.92, 0.38);
  const [rSoft, gSoft, bSoft] = hslToRgb(safeHue, Math.min(0.84, accentSat + 0.1), 0.78);
  const [rTxt, gTxt, bTxt] = hslToRgb(safeHue, Math.min(0.7, accentSat), 0.95);

  const glassOp = Math.max(0.74, opacity - 0.14);

  return {
    surfaceTop: `rgba(${rTop}, ${gTop}, ${bTop}, ${opacity})`,
    surfaceMid: `rgba(${rMid}, ${gMid}, ${bMid}, ${opacity})`,
    surfaceBottom: `rgba(${rBot}, ${gBot}, ${bBot}, ${Math.min(0.98, opacity + 0.01)})`,
    surfaceTopGlass: `rgba(${rTop}, ${gTop}, ${bTop}, ${glassOp})`,
    surfaceMidGlass: `rgba(${rMid}, ${gMid}, ${bMid}, ${glassOp})`,
    surfaceBottomGlass: `rgba(${rBot}, ${gBot}, ${bBot}, ${Math.min(0.88, glassOp + 0.04)})`,
    dockBg: `rgba(${rDock}, ${gDock}, ${bDock}, 0.92)`,
    innerSurface: `rgba(${rTop}, ${gTop}, ${bTop}, 0.5)`,
    glow: `rgba(${rGlow}, ${gGlow}, ${bGlow}, 0.22)`,
    rim: `rgba(${rRim}, ${gRim}, ${bRim}, 0.16)`,
    rimTop: `rgba(${rRim}, ${gRim}, ${bRim}, 0.24)`,
    accent: rgbToHex(rAcc, gAcc, bAcc),
    accentDeep: rgbToHex(rDeep, gDeep, bDeep),
    accentSoft: rgbToHex(rSoft, gSoft, bSoft),
    accentBg: `rgba(${rAcc}, ${gAcc}, ${bAcc}, 0.24)`,
    accentRing: `rgba(${rSoft}, ${gSoft}, ${bSoft}, 0.45)`,
    accentText: rgbToHex(rTxt, gTxt, bTxt),
  };
}

export async function extractAdaptivePalette(
  thumbnail: string | null,
  opacity = 0.96,
  fallback: AdaptiveGlassPalette = DEFAULT_ADAPTIVE_PALETTE
): Promise<AdaptiveGlassPalette> {
  if (!thumbnail) return fallback;

  const cacheKey = `${thumbnail.slice(0, 48)}:${thumbnail.length}:${opacity.toFixed(2)}`;
  const cached = paletteCache.get(cacheKey);
  if (cached) return cached;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const size = 24;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          resolve(fallback);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let totalW = 0;
        let satSum = 0;
        let satCount = 0;

        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 140) continue;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const [, s, l] = rgbToHsl(r, g, b);
          if (l < 0.08 || l > 0.92) continue;
          satSum += s;
          satCount += 1;
          if (s < 0.2) continue;
          const weight = s * s * 3.0 * (1 - Math.abs(l - 0.5));
          sumR += r * weight;
          sumG += g * weight;
          sumB += b * weight;
          totalW += weight;
        }

        const avgImageSat = satCount > 0 ? satSum / satCount : 0;

        if (totalW <= 0.15 || avgImageSat < 0.16) {
          resolve(fallback);
          return;
        }

        const [h, s] = rgbToHsl(sumR / totalW, sumG / totalW, sumB / totalW);
        const palette = buildSmokedAdaptivePalette(h, s, opacity);
        paletteCache.set(cacheKey, palette);
        resolve(palette);
      } catch {
        resolve(fallback);
      }
    };
    img.onerror = () => resolve(fallback);
    img.src = thumbnail;
  });
}
