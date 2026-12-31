import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "./tauri";
import type { NowPlayingState } from "../types/widgets";

export type BuiltInMediaCommand =
  | { type: "playPause" }
  | { type: "next" }
  | { type: "prev" }
  | { type: "seek"; sec: number }
  | { type: "shuffle" }
  | { type: "repeat" }
  | { type: "requestSync" };

const STORAGE_KEY = "orbit_notch_builtin_media_v1";
const LOCAL_STATE_EVENT = "orbit-builtin-media-state";
const LOCAL_CMD_EVENT = "orbit-builtin-media-cmd";
const TAURI_STATE_EVENT = "builtin-media-state";
const TAURI_CMD_EVENT = "builtin-media-control";

export function readStoredBuiltInMedia(): NowPlayingState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as NowPlayingState | null;
    return parsed && parsed.hasSession ? parsed : null;
  } catch {
    return null;
  }
}

export function broadcastBuiltInMedia(state: NowPlayingState | null): void {
  try {
    if (state && state.hasSession) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }

  window.dispatchEvent(new CustomEvent<NowPlayingState | null>(LOCAL_STATE_EVENT, { detail: state }));

  if (isTauriRuntime()) {
    void emit(TAURI_STATE_EVENT, state).catch(() => {});
  }
}

export function subscribeBuiltInMedia(
  onChange: (state: NowPlayingState | null) => void
): () => void {
  const onLocal = (e: Event) => {
    onChange((e as CustomEvent<NowPlayingState | null>).detail ?? null);
  };

  const onStorage = (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY) return;
    if (!e.newValue) {
      onChange(null);
      return;
    }
    try {
      const parsed = JSON.parse(e.newValue) as NowPlayingState | null;
      onChange(parsed && parsed.hasSession ? parsed : null);
    } catch {
      onChange(null);
    }
  };

  window.addEventListener(LOCAL_STATE_EVENT, onLocal);
  window.addEventListener("storage", onStorage);

  let active = true;
  let unlisten: UnlistenFn | undefined;
  if (isTauriRuntime()) {
    void listen<NowPlayingState | null>(TAURI_STATE_EVENT, (e) => {
      if (active) {
        onChange(e.payload && e.payload.hasSession ? e.payload : null);
      }
    }).then((fn) => {
      unlisten = fn;
    });
  }

  return () => {
    active = false;
    window.removeEventListener(LOCAL_STATE_EVENT, onLocal);
    window.removeEventListener("storage", onStorage);
    if (unlisten) unlisten();
  };
}

export function sendBuiltInMediaControl(cmd: BuiltInMediaCommand): void {
  window.dispatchEvent(new CustomEvent<BuiltInMediaCommand>(LOCAL_CMD_EVENT, { detail: cmd }));
  if (isTauriRuntime()) {
    void emit(TAURI_CMD_EVENT, cmd).catch(() => {});
  }
}

export function subscribeBuiltInMediaControl(
  onCmd: (cmd: BuiltInMediaCommand) => void
): () => void {
  const onLocal = (e: Event) => {
    const detail = (e as CustomEvent<BuiltInMediaCommand>).detail;
    if (detail) onCmd(detail);
  };

  window.addEventListener(LOCAL_CMD_EVENT, onLocal);

  let active = true;
  let unlisten: UnlistenFn | undefined;
  if (isTauriRuntime()) {
    void listen<BuiltInMediaCommand>(TAURI_CMD_EVENT, (e) => {
      if (active && e.payload) onCmd(e.payload);
    }).then((fn) => {
      unlisten = fn;
    });
  }

  return () => {
    active = false;
    window.removeEventListener(LOCAL_CMD_EVENT, onLocal);
    if (unlisten) unlisten();
  };
}
