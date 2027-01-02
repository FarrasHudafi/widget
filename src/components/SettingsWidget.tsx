import { useState } from "react";
import {
  BellOff,
  Check,
  ChevronUp,
  Crosshair,
  Download,
  Layers,
  Minimize2,
  MousePointerClick,
  Music2,
  Palette,
  SlidersHorizontal,
  Smartphone,
  Volume2,
} from "lucide-react";
import { THEME_PRESETS, type ThemePresetId } from "../lib/albumColor";
import { openWindowsSettings } from "../lib/tauri";

type SettingsSection = "tampilan" | "notifikasi" | "jendela";

interface SettingsWidgetProps {
  themeId: ThemePresetId;
  glassMode: boolean;
  adaptiveTheme: boolean;
  hoverAutoOpen: boolean;
  autoHideTop: boolean;
  autoShowPopout: boolean;
  livePillNotif: boolean;
  waNotifEnabled: boolean;
  waMuteGroups: boolean;
  waConnected: boolean;
  onSelectTheme: (id: ThemePresetId) => void;
  onToggleGlassMode: () => void;
  onToggleAdaptiveTheme: () => void;
  onToggleHoverAutoOpen: () => void;
  onToggleAutoHideTop: () => void;
  onToggleAutoShowPopout: () => void;
  onToggleLivePillNotif: () => void;
  onToggleWaNotif: () => void;
  onToggleWaMuteGroups: () => void;
  onRecenterNotch: () => void;
  onCollapseNow: () => void;
  onTuckUp: () => void;
  onNotify?: (msg: string) => void;
}

function ToggleRow({
  icon: Icon,
  title,
  description,
  checked,
  onToggle,
}: {
  icon: typeof Layers;
  title: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className="flex w-full shrink-0 items-center justify-between gap-3 rounded-[12px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3 py-2 text-left transition-all hover:border-white/18 hover:bg-white/[0.065] active:scale-[0.995]"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <div
          style={
            checked
              ? {
                  backgroundColor: "var(--t-accent-bg)",
                  color: "var(--t-accent-soft)",
                }
              : undefined
          }
          className={`grid h-7 w-7 shrink-0 place-items-center rounded-[9px] transition-colors ${
            checked ? "" : "bg-white/[0.07] text-white/65"
          }`}
        >
          <Icon className="h-3.5 w-3.5" />
        </div>

        <div className="min-w-0">
          <div className="truncate text-[12px] font-semibold leading-tight text-white/95">
            {title}
          </div>
          <div className="mt-0.5 truncate text-[10.5px] text-white/55">
            {description}
          </div>
        </div>
      </div>

      {/* Smooth pill toggle switch */}
      <span
        aria-hidden="true"
        style={
          checked
            ? {
                backgroundColor: "var(--t-accent)",
                borderColor: "var(--t-accent-soft)",
              }
            : undefined
        }
        className={`relative h-[20px] w-[36px] shrink-0 rounded-full border transition-all duration-200 ${
          checked ? "" : "border-white/20 bg-white/[0.08]"
        }`}
      >
        <span
          className={`absolute top-[2px] left-[2px] h-[14px] w-[14px] rounded-full transition-transform duration-200 ease-[cubic-bezier(0.22,1.15,0.36,1)] ${
            checked ? "translate-x-[16px] bg-white" : "translate-x-0 bg-white/70"
          }`}
        />
      </span>
    </button>
  );
}

export function SettingsWidget({
  themeId,
  glassMode,
  adaptiveTheme,
  hoverAutoOpen,
  autoHideTop,
  autoShowPopout,
  livePillNotif,
  waNotifEnabled,
  waMuteGroups,
  waConnected,
  onSelectTheme,
  onToggleGlassMode,
  onToggleAdaptiveTheme,
  onToggleHoverAutoOpen,
  onToggleAutoHideTop,
  onToggleAutoShowPopout,
  onToggleLivePillNotif,
  onToggleWaNotif,
  onToggleWaMuteGroups,
  onRecenterNotch,
  onCollapseNow,
  onTuckUp,
  onNotify,
}: SettingsWidgetProps) {
  const [section, setSection] = useState<SettingsSection>("tampilan");

  const activeTheme = THEME_PRESETS.find((p) => p.id === themeId) ?? THEME_PRESETS[0];

  const tabs: { id: SettingsSection; label: string }[] = [
    { id: "tampilan", label: "Tampilan" },
    { id: "notifikasi", label: "Perilaku & Notif" },
    { id: "jendela", label: "Jendela" },
  ];

  return (
    <div className="flex h-[278px] w-full flex-col gap-2 overflow-hidden">
      {/* Segmented Section Switcher */}
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Kategori pengaturan"
          className="inline-flex items-center gap-0.5 rounded-[11px] border border-white/[0.09] bg-white/[0.045] p-[3px]"
        >
          {tabs.map((tab) => {
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSection(tab.id)}
                style={
                  active
                    ? {
                        backgroundColor: "var(--t-accent-bg)",
                        color: "var(--t-accent-text)",
                        boxShadow: "inset 0 0 0 1px var(--t-accent-ring)",
                      }
                    : undefined
                }
                className={`rounded-[8px] px-2.5 py-1 text-[11.5px] font-semibold transition-all ${
                  active ? "" : "text-white/62 hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[10.5px] font-medium text-white/65">
          <SlidersHorizontal className="h-3 w-3 text-[var(--t-accent-soft)]" />
          <span>{activeTheme.label}</span>
        </span>
      </div>

      {/* SECTION 1: TAMPILAN (Theme Cards + Glass & Cover Art Sync) */}
      {section === "tampilan" && (
        <div className="flex min-h-0 flex-1 flex-col justify-between gap-2">
          {/* Theme Palette Swatch Grid */}
          <div className="flex flex-col gap-1.5 rounded-[14px] border border-[var(--notch-border)] bg-[var(--notch-surface)] p-2.5">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[11.5px] font-semibold text-white/90">
                Warna tema latar
              </span>
              <span className="text-[10.5px] text-white/55">
                {adaptiveTheme ? "Aktif: ikut cover lagu" : `Aktif: ${activeTheme.label}`}
              </span>
            </div>

            <div className="grid grid-cols-5 gap-1.5">
              {THEME_PRESETS.map((preset) => {
                const selected = preset.id === themeId;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onSelectTheme(preset.id)}
                    style={
                      selected
                        ? {
                            borderColor: "var(--t-accent-ring)",
                            backgroundColor: "var(--t-accent-bg)",
                          }
                        : undefined
                    }
                    className={`group relative flex flex-col items-center gap-1.5 rounded-[11px] border p-2 transition-all active:scale-95 ${
                      selected
                        ? ""
                        : "border-white/[0.08] bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.08]"
                    }`}
                  >
                    {/* Mini Notch Preview Pill */}
                    <div
                      style={{
                        background: `linear-gradient(145deg, ${preset.swatchBg} 0%, #090a0e 100%)`,
                        boxShadow: `inset 0 0 0 1px rgba(255,255,255,0.16), 0 4px 10px -4px ${preset.swatchAccent}`,
                      }}
                      className="relative flex h-8 w-full items-end justify-between rounded-[8px] p-1.5"
                    >
                      <span
                        style={{ backgroundColor: preset.swatchAccent }}
                        className="h-2.5 w-2.5 rounded-full shadow-sm"
                      />
                      {selected && (
                        <span
                          style={{ backgroundColor: preset.swatchAccent }}
                          className="grid h-3.5 w-3.5 place-items-center rounded-full text-white"
                        >
                          <Check className="h-2.5 w-2.5 stroke-[3]" />
                        </span>
                      )}
                    </div>

                    <span
                      className={`text-[10.5px] font-semibold ${
                        selected ? "text-white" : "text-white/75 group-hover:text-white"
                      }`}
                    >
                      {preset.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Visual Toggles */}
          <div className="flex flex-col gap-1.5">
            <ToggleRow
              icon={Layers}
              title="Mode kaca transparan"
              description="Efek blur lembut tembus pandang pada panel notch"
              checked={glassMode}
              onToggle={onToggleGlassMode}
            />
            <ToggleRow
              icon={Palette}
              title="Tema ikut warna cover lagu"
              description="Tint latar halus mengikuti album musik yang diputar"
              checked={adaptiveTheme}
              onToggle={onToggleAdaptiveTheme}
            />
          </div>
        </div>
      )}

      {/* SECTION 2: PERILAKU & NOTIFIKASI */}
      {section === "notifikasi" && (
        <div className="orbit-scroll flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
          <ToggleRow
            icon={MousePointerClick}
            title="Buka otomatis saat hover"
            description="Perluas kapsul otomatis saat kursor di atas layar"
            checked={hoverAutoOpen}
            onToggle={onToggleHoverAutoOpen}
          />
          <ToggleRow
            icon={ChevronUp}
            title="Otomatis sembunyi ke atas"
            description="Lipat jadi garis tipis di tepi atas saat idle"
            checked={autoHideTop}
            onToggle={onToggleAutoHideTop}
          />
          <ToggleRow
            icon={Smartphone}
            title="Notifikasi WhatsApp di bawah kapsul"
            description="Tampilkan pop-up pesan masuk & telepon berdering"
            checked={waNotifEnabled}
            onToggle={onToggleWaNotif}
          />
          <ToggleRow
            icon={BellOff}
            title="Bisukan semua notifikasi grup WA"
            description="Sembunyikan pop-up grup, hanya chat pribadi yang muncul"
            checked={waMuteGroups}
            onToggle={onToggleWaMuteGroups}
          />
          <ToggleRow
            icon={Download}
            title="Live aktivitas download & pengingat"
            description="Tampilkan progres unduhan & tugas dekat tenggat di pill"
            checked={livePillNotif}
            onToggle={onToggleLivePillNotif}
          />
          <ToggleRow
            icon={Music2}
            title="Auto-muncul Now Playing saat play"
            description="Buka jendela musik terpisah saat lagu mulai diputar"
            checked={autoShowPopout}
            onToggle={onToggleAutoShowPopout}
          />
        </div>
      )}

      {/* SECTION 3: JENDELA & PINTASAN WINDOWS */}
      {section === "jendela" && (
        <div className="flex min-h-0 flex-1 flex-col justify-between gap-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onRecenterNotch}
              className="flex flex-col items-start gap-1.5 rounded-[13px] border border-[var(--notch-border)] bg-[var(--notch-surface)] p-3 text-left transition-all hover:border-white/20 hover:bg-white/[0.08] active:scale-[0.98]"
            >
              <div className="grid h-7 w-7 place-items-center rounded-[9px] bg-white/[0.08] text-[var(--t-accent-soft)]">
                <Crosshair className="h-3.5 w-3.5" />
              </div>
              <div>
                <div className="text-[12px] font-semibold text-white">Reset Posisi</div>
                <div className="mt-0.5 text-[10.5px] leading-snug text-white/55">
                  Tengah atas monitor aktif
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={onTuckUp}
              style={{
                borderColor: "var(--t-accent-ring)",
                backgroundColor: "var(--t-accent-bg)",
              }}
              className="flex flex-col items-start gap-1.5 rounded-[13px] border p-3 text-left transition-all hover:brightness-110 active:scale-[0.98]"
            >
              <div className="grid h-7 w-7 place-items-center rounded-[9px] bg-white/[0.14] text-[var(--t-accent-text)]">
                <ChevronUp className="h-4 w-4" />
              </div>
              <div>
                <div className="text-[12px] font-semibold text-white">Sembunyikan ke Atas</div>
                <div className="mt-0.5 text-[10.5px] leading-snug text-white/75">
                  Lipat jadi garis tipis di tepi atas
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={onCollapseNow}
              className="flex items-center gap-2.5 rounded-[13px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3 py-2.5 text-left transition-all hover:border-white/20 hover:bg-white/[0.08] active:scale-[0.98]"
            >
              <div className="grid h-7 w-7 shrink-0 place-items-center rounded-[9px] bg-white/[0.08] text-white/80">
                <Minimize2 className="h-3.5 w-3.5" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-[11.5px] font-semibold text-white">Tutup ke Pill</div>
                <div className="truncate text-[10px] text-white/52">Lepas semat &amp; lipat</div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                void openWindowsSettings("sound");
                onNotify?.("Membuka Pengaturan Suara Windows");
              }}
              className="flex items-center gap-2.5 rounded-[13px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3 py-2.5 text-left transition-all hover:border-white/20 hover:bg-white/[0.08] active:scale-[0.98]"
            >
              <div className="grid h-7 w-7 shrink-0 place-items-center rounded-[9px] bg-white/[0.08] text-white/80">
                <Volume2 className="h-3.5 w-3.5" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-[11.5px] font-semibold text-white">
                  Suara Windows
                </div>
                <div className="truncate text-[10px] text-white/52">Output &amp; mixer OS</div>
              </div>
            </button>
          </div>

          {/* Status Footer */}
          <div className="flex items-center justify-between rounded-[12px] border border-white/[0.08] bg-black/22 px-3 py-2 text-[10.5px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-white/75">
              <img
                src="/logo.svg"
                alt=""
                draggable={false}
                className="h-4 w-4 rounded-[4px]"
              />
              <span>Sela Notch · v0.1.0</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-white/60">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  waConnected ? "bg-emerald-400" : "bg-white/30"
                }`}
              />
              {waConnected ? "WhatsApp terhubung" : "WhatsApp belum tertaut"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
