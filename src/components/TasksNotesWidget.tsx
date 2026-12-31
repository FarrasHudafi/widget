import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  Check,
  CheckCircle2,
  ClipboardList,
  ClipboardPaste,
  Copy,
  ExternalLink,
  ListPlus,
  Pencil,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import { openExternalUrl } from "../lib/tauri";
import type { TaskItem, WorkspaceData, WorkspaceTab } from "../types/widgets";

export interface NotifyOptions {
  undoLabel?: string;
  onUndo?: () => void;
}

interface TasksNotesWidgetProps {
  workspace: WorkspaceData;
  onChangeWorkspace: (updater: (prev: WorkspaceData) => WorkspaceData) => void;
  activeTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  privacyMode?: boolean;
  onNotify?: (msg: string, options?: NotifyOptions) => void;
}

const WORKSPACE_TABS: { id: WorkspaceTab; label: string }[] = [
  { id: "notes", label: "Catatan" },
  { id: "tasks", label: "Tugas" },
  { id: "clipboard", label: "Clipboard" },
  { id: "memos", label: "Memo" },
];

type QuickReminderPreset = "10m" | "30m" | "1h" | "tomorrow9";

function computePresetDueAt(preset: QuickReminderPreset): number {
  const now = new Date();
  if (preset === "10m") return now.getTime() + 10 * 60_000;
  if (preset === "30m") return now.getTime() + 30 * 60_000;
  if (preset === "1h") return now.getTime() + 60 * 60_000;
  const tmr = new Date(now);
  tmr.setDate(tmr.getDate() + 1);
  tmr.setHours(9, 0, 0, 0);
  return tmr.getTime();
}

function computeCustomTimeDueAt(hhmm: string): number | null {
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  const target = new Date();
  target.setHours(h, m, 0, 0);
  if (target.getTime() <= Date.now()) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime();
}

function formatDueAtId(dueAt: number, nowMs: number): string {
  const d = new Date(dueAt);
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDue = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOfDue - startOfToday) / 86_400_000);
  const timeStr = `${d.getHours().toString().padStart(2, "0")}.${d
    .getMinutes()
    .toString()
    .padStart(2, "0")}`;

  if (dayDiff === 0) return `Hari ini, ${timeStr}`;
  if (dayDiff === -1) return `Kemarin, ${timeStr}`;
  if (dayDiff === 1) return `Besok, ${timeStr}`;

  const datePart = new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
  }).format(d);
  return `${datePart}, ${timeStr}`;
}

export function TasksNotesWidget({
  workspace,
  onChangeWorkspace,
  activeTab,
  onTabChange,
  privacyMode = false,
  onNotify,
}: TasksNotesWidgetProps) {
  const [taskInput, setTaskInput] = useState("");
  const [draftDueAt, setDraftDueAt] = useState<number | null>(null);
  const [showDraftReminderPicker, setShowDraftReminderPicker] = useState(false);
  const [editingReminderId, setEditingReminderId] = useState<string | null>(null);

  // Inline task editing state
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTaskText, setEditingTaskText] = useState("");

  // Instant visual copy checkmark feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copiedTimerRef = useRef<number | null>(null);

  const [memoInput, setMemoInput] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15_000);
    return () => {
      window.clearInterval(id);
      if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const openCount = useMemo(
    () => workspace.tasks.filter((t) => !t.done).length,
    [workspace.tasks]
  );
  const doneCount = workspace.tasks.length - openCount;
  const wordCount = useMemo(() => {
    const trimmed = workspace.notes.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [workspace.notes]);

  const markCopied = (key: string) => {
    setCopiedKey(key);
    if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1200);
  };

  const copyToClipboard = async (text: string, toastMsg = "Disalin", key?: string) => {
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      onChangeWorkspace((prev) => ({
        ...prev,
        clipboard: [text, ...prev.clipboard.filter((c) => c !== text)].slice(0, 15),
      }));
      if (key) markCopied(key);
      onNotify?.(toastMsg);
    } catch {
      onNotify?.("Clipboard tidak tersedia");
    }
  };

  const readClipboard = async (): Promise<string | null> => {
    try {
      return await navigator.clipboard.readText();
    } catch {
      onNotify?.("Clipboard tidak dapat dibaca");
      return null;
    }
  };

  // --- Task Actions ---
  const addTask = (customText?: string) => {
    const trimmed = (customText ?? taskInput).trim();
    if (!trimmed) return;
    const nextItem: TaskItem = {
      id: `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      text: trimmed,
      done: false,
      dueAt: customText === undefined ? draftDueAt : null,
    };
    onChangeWorkspace((prev) => ({
      ...prev,
      tasks: [nextItem, ...prev.tasks],
    }));
    if (customText === undefined) {
      setTaskInput("");
      setDraftDueAt(null);
      setShowDraftReminderPicker(false);
    }
  };

  const pasteTasksFromClipboard = async () => {
    const text = await readClipboard();
    if (!text || !text.trim()) {
      onNotify?.("Clipboard kosong");
      return;
    }
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*([-*•]|\[\s*[xX]?\s*\]|\d+\.)\s*/, "").trim())
      .filter(Boolean);

    if (lines.length === 0) {
      onNotify?.("Clipboard kosong");
      return;
    }

    const baseTs = Date.now();
    const items: TaskItem[] = lines.map((line, i) => ({
      id: `t-${baseTs}-${i}`,
      text: line,
      done: false,
      dueAt: null,
    }));

    onChangeWorkspace((prev) => ({
      ...prev,
      tasks: [...items, ...prev.tasks],
      clipboard: [text.trim(), ...prev.clipboard.filter((c) => c !== text.trim())].slice(0, 15),
    }));
    onNotify?.(items.length === 1 ? "1 tugas ditempel" : `${items.length} tugas ditempel`);
  };

  const deleteTaskWithUndo = (task: TaskItem) => {
    const index = workspace.tasks.findIndex((t) => t.id === task.id);
    onChangeWorkspace((prev) => ({
      ...prev,
      tasks: prev.tasks.filter((t) => t.id !== task.id),
    }));
    onNotify?.("Tugas dihapus", {
      undoLabel: "Urungkan",
      onUndo: () => {
        onChangeWorkspace((prev) => {
          if (prev.tasks.some((t) => t.id === task.id)) return prev;
          const next = [...prev.tasks];
          next.splice(Math.max(0, Math.min(index, next.length)), 0, task);
          return { ...prev, tasks: next };
        });
      },
    });
  };

  const clearDoneTasks = () => {
    if (doneCount === 0) return;
    const removedSnapshot = workspace.tasks;
    onChangeWorkspace((prev) => ({
      ...prev,
      tasks: prev.tasks.filter((t) => !t.done),
    }));
    onNotify?.(`${doneCount} tugas selesai dihapus`, {
      undoLabel: "Urungkan",
      onUndo: () => {
        onChangeWorkspace((prev) => ({ ...prev, tasks: removedSnapshot }));
      },
    });
  };

  const copyAllTasks = async () => {
    if (workspace.tasks.length === 0) return;
    const formatted = workspace.tasks
      .map((t) => `- [${t.done ? "x" : " "}] ${t.text}`)
      .join("\n");
    await copyToClipboard(formatted, "Daftar tugas disalin", "tasks-copy");
  };

  const beginEditTask = (task: TaskItem) => {
    setEditingTaskId(task.id);
    setEditingTaskText(task.text);
  };

  const commitEditTask = () => {
    if (!editingTaskId) return;
    const trimmed = editingTaskText.trim();
    if (trimmed) {
      onChangeWorkspace((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === editingTaskId ? { ...t, text: trimmed } : t)),
      }));
    }
    setEditingTaskId(null);
    setEditingTaskText("");
  };

  const snoozeTask = (id: string, minutes = 10) => {
    const nextDue = Date.now() + minutes * 60_000;
    onChangeWorkspace((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => (t.id === id ? { ...t, dueAt: nextDue } : t)),
    }));
    setNowMs(Date.now());
    onNotify?.(`Ditunda +${minutes} mnt`);
  };

  const setTaskReminder = (id: string, dueAt: number | null) => {
    onChangeWorkspace((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => (t.id === id ? { ...t, dueAt } : t)),
    }));
    setEditingReminderId(null);
    setNowMs(Date.now());
  };

  // --- Notes / Clipboard / Memo Actions ---
  const pasteIntoNotes = async () => {
    const text = await readClipboard();
    if (!text) return;
    onChangeWorkspace((prev) => ({
      ...prev,
      notes: prev.notes ? `${prev.notes}\n${text}` : text,
    }));
    onNotify?.("Ditempel ke catatan");
  };

  const clearNotesWithUndo = () => {
    if (!workspace.notes) return;
    const prevNotes = workspace.notes;
    onChangeWorkspace((prev) => ({ ...prev, notes: "" }));
    onNotify?.("Catatan dibersihkan", {
      undoLabel: "Urungkan",
      onUndo: () => onChangeWorkspace((prev) => ({ ...prev, notes: prevNotes })),
    });
  };

  const captureClipboardItem = async () => {
    const text = await readClipboard();
    if (!text || !text.trim()) {
      onNotify?.("Clipboard kosong");
      return;
    }
    const clean = text.trim();
    onChangeWorkspace((prev) => ({
      ...prev,
      clipboard: [clean, ...prev.clipboard.filter((c) => c !== clean)].slice(0, 15),
    }));
    onNotify?.("Clipboard disimpan");
  };

  const clearClipboardWithUndo = () => {
    if (workspace.clipboard.length === 0) return;
    const snapshot = workspace.clipboard;
    onChangeWorkspace((prev) => ({ ...prev, clipboard: [] }));
    onNotify?.("Riwayat clipboard dibersihkan", {
      undoLabel: "Urungkan",
      onUndo: () => onChangeWorkspace((prev) => ({ ...prev, clipboard: snapshot })),
    });
  };

  const addMemo = (customText?: string) => {
    const trimmed = (customText ?? memoInput).trim();
    if (!trimmed) return;
    const now = new Date();
    const createdAt = `${now.getHours().toString().padStart(2, "0")}.${now
      .getMinutes()
      .toString()
      .padStart(2, "0")}`;
    onChangeWorkspace((prev) => ({
      ...prev,
      memos: [{ id: `m-${Date.now()}`, text: trimmed, createdAt }, ...prev.memos],
    }));
    if (customText === undefined) setMemoInput("");
  };

  const pasteIntoMemo = async () => {
    const text = await readClipboard();
    if (!text || !text.trim()) {
      onNotify?.("Clipboard kosong");
      return;
    }
    addMemo(text.trim());
    onNotify?.("Memo ditempel");
  };

  const deleteMemoWithUndo = (memoId: string) => {
    const snapshot = workspace.memos;
    onChangeWorkspace((prev) => ({
      ...prev,
      memos: prev.memos.filter((item) => item.id !== memoId),
    }));
    onNotify?.("Memo dihapus", {
      undoLabel: "Urungkan",
      onUndo: () => onChangeWorkspace((prev) => ({ ...prev, memos: snapshot })),
    });
  };

  const tabCounts: Record<WorkspaceTab, number> = {
    notes: 0,
    tasks: openCount,
    clipboard: workspace.clipboard.length,
    memos: workspace.memos.length,
  };

  return (
    <div className="flex h-[278px] w-full flex-col rounded-[16px] border border-[var(--notch-border)] bg-[var(--notch-surface)] px-3.5 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
      <div className="flex min-h-0 flex-1 flex-col">
        {/* 4-Tab Segmented Pill Bar with subtle live item counts */}
        <div
          role="tablist"
          aria-label="Tab Catatan dan Tugas"
          className="mb-2 grid h-[29px] w-full shrink-0 grid-cols-4 rounded-full border border-white/[0.09] bg-black/25 p-[3px]"
        >
          {WORKSPACE_TABS.map((tab) => {
            const active = activeTab === tab.id;
            const count = tabCounts[tab.id];
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onTabChange(tab.id)}
                className={`flex items-center justify-center gap-1 rounded-full text-[11px] transition-all duration-150 ${
                  active
                    ? "bg-white/[0.14] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
                    : "font-medium text-white/55 hover:text-white/85"
                }`}
              >
                <span>{tab.label}</span>
                {count > 0 && (
                  <span
                    className={`rounded-full px-1.5 text-[9.5px] leading-[15px] tabular-nums ${
                      active ? "bg-white/18 text-white" : "bg-white/[0.08] text-white/60"
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* 1. TASKS TAB */}
        {activeTab === "tasks" && (
          <div className="flex min-h-0 flex-1 flex-col gap-2">
            {/* Input + Tambah + Tempel row */}
            <div className="flex shrink-0 items-center gap-1.5">
              <div className="relative flex min-w-0 flex-1 items-center">
                <input
                  type="text"
                  value={taskInput}
                  onChange={(e) => setTaskInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") addTask();
                  }}
                  placeholder="Tambah tugas lalu tekan Enter..."
                  className="h-[32px] w-full rounded-[11px] border border-white/[0.11] bg-black/22 pr-8 pl-3 text-[12px] text-white placeholder:text-white/38 transition-colors focus:border-[var(--t-accent-ring)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowDraftReminderPicker((v) => !v)}
                  title={
                    draftDueAt
                      ? `Pengingat: ${formatDueAtId(draftDueAt, nowMs)}`
                      : "Atur pengingat (opsional)"
                  }
                  aria-label="Atur pengingat tugas"
                  style={draftDueAt ? { color: "var(--t-accent-soft)" } : undefined}
                  className={`absolute right-1.5 grid h-6 w-6 place-items-center rounded-full transition-colors ${
                    draftDueAt
                      ? "bg-white/12"
                      : "text-white/40 hover:bg-white/10 hover:text-white/85"
                  }`}
                >
                  <Bell className="h-3 w-3" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => addTask()}
                disabled={!taskInput.trim()}
                style={
                  taskInput.trim()
                    ? {
                        backgroundColor: "var(--t-accent-bg)",
                        borderColor: "var(--t-accent-ring)",
                        color: "var(--t-accent-text)",
                      }
                    : undefined
                }
                className={`h-[32px] shrink-0 rounded-full border px-3 text-[11.5px] font-semibold transition-all active:scale-95 ${
                  taskInput.trim()
                    ? "hover:brightness-110"
                    : "border-white/[0.08] bg-white/[0.05] text-white/40"
                }`}
              >
                Tambah
              </button>

              <button
                type="button"
                onClick={() => void pasteTasksFromClipboard()}
                title="Tempel 1 atau banyak baris dari clipboard jadi tugas"
                className="h-[32px] shrink-0 rounded-full border border-white/[0.11] bg-white/[0.08] px-3 text-[11.5px] font-semibold text-white/90 transition-all hover:bg-white/[0.15] active:scale-95"
              >
                Tempel
              </button>
            </div>

            {/* Active draft reminder chip OR quick picker with custom time */}
            {(showDraftReminderPicker || draftDueAt !== null) && (
              <div className="timer-settings-enter flex shrink-0 flex-wrap items-center justify-between gap-1.5 rounded-xl border border-white/[0.08] bg-black/25 px-2.5 py-1.5 text-[10.5px]">
                {showDraftReminderPicker ? (
                  <>
                    <div className="flex flex-wrap items-center gap-1">
                      {(
                        [
                          { id: "10m", label: "+10 mnt" },
                          { id: "30m", label: "+30 mnt" },
                          { id: "1h", label: "+1 jam" },
                          { id: "tomorrow9", label: "Besok 09.00" },
                        ] as const
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setDraftDueAt(computePresetDueAt(p.id));
                            setShowDraftReminderPicker(false);
                          }}
                          className="rounded-full border border-white/[0.08] bg-white/[0.06] px-2 py-0.5 font-medium text-white/85 transition-colors hover:bg-white/[0.14] hover:text-white"
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1">
                      <input
                        type="time"
                        aria-label="Pilih jam pengingat"
                        onChange={(e) => {
                          const ts = computeCustomTimeDueAt(e.target.value);
                          if (ts) {
                            setDraftDueAt(ts);
                            setShowDraftReminderPicker(false);
                          }
                        }}
                        className="h-[22px] rounded-full border border-white/[0.12] bg-white/[0.06] px-2 text-[10px] text-white/90 focus:border-[var(--t-accent-ring)] focus:outline-none"
                      />
                      {draftDueAt && (
                        <button
                          type="button"
                          onClick={() => {
                            setDraftDueAt(null);
                            setShowDraftReminderPicker(false);
                          }}
                          className="rounded-full px-1.5 py-0.5 text-white/45 hover:text-rose-300"
                        >
                          Hapus
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="flex w-full items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setShowDraftReminderPicker(true)}
                      style={{ color: "var(--t-accent-soft)" }}
                      className="flex items-center gap-1.5 font-medium hover:underline"
                    >
                      <Bell className="h-3 w-3" />
                      <span>Pengingat: {formatDueAtId(draftDueAt as number, nowMs)}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDraftDueAt(null)}
                      aria-label="Batalkan pengingat"
                      className="grid h-4 w-4 place-items-center rounded-full text-white/50 hover:bg-white/10 hover:text-white"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Status count + Clear done & Copy pills */}
            <div className="flex shrink-0 items-center justify-between gap-2 px-0.5">
              <span className="text-[11px] font-medium text-white/55 tabular-nums">
                {openCount} aktif · {doneCount} selesai
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={clearDoneTasks}
                  disabled={doneCount === 0}
                  className="rounded-full border border-white/[0.09] bg-white/[0.06] px-2.5 py-1 text-[10.5px] font-semibold text-white/85 transition-all hover:bg-white/[0.14] active:scale-95 disabled:opacity-35"
                >
                  Hapus selesai
                </button>
                <button
                  type="button"
                  onClick={() => void copyAllTasks()}
                  disabled={workspace.tasks.length === 0}
                  className="flex items-center gap-1 rounded-full border border-white/[0.09] bg-white/[0.06] px-2.5 py-1 text-[10.5px] font-semibold text-white/85 transition-all hover:bg-white/[0.14] active:scale-95 disabled:opacity-35"
                >
                  {copiedKey === "tasks-copy" && <Check className="h-2.5 w-2.5 text-emerald-300" />}
                  <span>{copiedKey === "tasks-copy" ? "Disalin" : "Salin"}</span>
                </button>
              </div>
            </div>

            {/* Task List Container — clean empty state when no history */}
            <div
              className={`orbit-scroll min-h-0 flex-1 overflow-y-auto rounded-[14px] border border-white/[0.09] bg-black/20 ${
                privacyMode ? "blur-[4px]" : ""
              }`}
            >
              {workspace.tasks.length === 0 ? (
                <div className="flex h-full min-h-[108px] flex-col items-center justify-center gap-1 px-4 text-center">
                  <CheckCircle2 className="h-4 w-4 text-white/22" />
                  <span className="text-[11.5px] font-medium text-white/45">
                    Belum ada tugas
                  </span>
                  <span className="text-[10px] text-white/28">
                    Ketik di atas lalu tekan Enter, atau klik Tempel
                  </span>
                </div>
              ) : (
                <div className="divide-y divide-white/[0.065]">
                  {workspace.tasks.map((task) => {
                    const hasDue = typeof task.dueAt === "number" && task.dueAt > 0;
                    const isOverdue = hasDue && !task.done && (task.dueAt as number) <= nowMs;
                    const isEditingReminder = editingReminderId === task.id;
                    const isEditingText = editingTaskId === task.id;

                    return (
                      <div
                        key={task.id}
                        className="group/row px-3 py-2 transition-colors hover:bg-white/[0.03]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-start gap-2.5">
                            <button
                              type="button"
                              aria-label={task.done ? "Tandai belum selesai" : "Tandai selesai"}
                              onClick={() =>
                                onChangeWorkspace((prev) => ({
                                  ...prev,
                                  tasks: prev.tasks.map((t) =>
                                    t.id === task.id ? { ...t, done: !t.done } : t
                                  ),
                                }))
                              }
                              style={
                                task.done
                                  ? {
                                      backgroundColor: "var(--t-accent)",
                                      borderColor: "var(--t-accent-soft)",
                                    }
                                  : undefined
                              }
                              className={`mt-[1px] grid h-[17px] w-[17px] shrink-0 place-items-center rounded-[5px] border transition-all ${
                                task.done
                                  ? "text-white shadow-[0_0_10px_var(--t-glow)]"
                                  : "border-white/22 bg-white/[0.03] hover:border-white/45"
                              }`}
                            >
                              {task.done && <Check className="h-3 w-3 stroke-[3]" />}
                            </button>

                            <div className="min-w-0 flex-1">
                              {isEditingText ? (
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingTaskText}
                                  onChange={(e) => setEditingTaskText(e.target.value)}
                                  onBlur={commitEditTask}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") commitEditTask();
                                    if (e.key === "Escape") {
                                      setEditingTaskId(null);
                                      setEditingTaskText("");
                                    }
                                  }}
                                  className="w-full rounded-md border border-[var(--t-accent-ring)] bg-black/35 px-2 py-0.5 text-[12px] text-white focus:outline-none"
                                />
                              ) : (
                                <div
                                  onDoubleClick={() => beginEditTask(task)}
                                  title="Klik dua kali untuk mengubah"
                                  className={`cursor-text truncate text-[12.5px] leading-snug ${
                                    task.done
                                      ? "font-normal text-white/36 line-through"
                                      : "font-medium text-white/92"
                                  }`}
                                >
                                  {task.text}
                                </div>
                              )}

                              {hasDue && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingReminderId((cur) =>
                                      cur === task.id ? null : task.id
                                    )
                                  }
                                  title="Klik untuk ubah pengingat"
                                  style={isOverdue ? { color: "var(--t-accent-soft)" } : undefined}
                                  className={`mt-0.5 inline-flex items-center gap-1 text-[10.5px] font-medium transition-opacity hover:opacity-85 ${
                                    isOverdue
                                      ? ""
                                      : task.done
                                      ? "text-white/28"
                                      : "text-white/50"
                                  }`}
                                >
                                  <Bell className="h-2.5 w-2.5 shrink-0" />
                                  <span>{formatDueAtId(task.dueAt as number, nowMs)}</span>
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {(() => {
                              const urlMatch = task.text.match(/https?:\/\/[^\s]+/i);
                              if (!urlMatch || task.done) return null;
                              const href = urlMatch[0];
                              return (
                                <button
                                  type="button"
                                  onClick={() => void openExternalUrl(href)}
                                  title={`Buka tautan: ${href}`}
                                  aria-label="Buka tautan"
                                  className="grid h-6 w-6 place-items-center rounded-full text-[var(--t-accent-soft)] transition-colors hover:bg-white/10 hover:text-white"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                </button>
                              );
                            })()}

                            {isOverdue && (
                              <button
                                type="button"
                                onClick={() => snoozeTask(task.id, 10)}
                                title="Tunda pengingat 10 menit"
                                className="rounded-full border border-white/[0.12] bg-white/[0.08] px-2.5 py-0.5 text-[10.5px] font-semibold text-white/90 transition-all hover:bg-white/[0.16] active:scale-95"
                              >
                                +10 mnt
                              </button>
                            )}

                            {!isEditingText && !task.done && (
                              <button
                                type="button"
                                onClick={() => beginEditTask(task)}
                                title="Edit tugas"
                                aria-label="Edit tugas"
                                className="grid h-6 w-6 place-items-center rounded-full text-white/35 opacity-0 transition-all group-hover/row:opacity-100 hover:bg-white/10 hover:text-white/85"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                            )}

                            {!hasDue && !task.done && (
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingReminderId((cur) => (cur === task.id ? null : task.id))
                                }
                                title="Tambah pengingat"
                                aria-label="Tambah pengingat"
                                className="grid h-6 w-6 place-items-center rounded-full text-white/35 opacity-0 transition-all group-hover/row:opacity-100 hover:bg-white/10 hover:text-white/85"
                              >
                                <Bell className="h-3 w-3" />
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => deleteTaskWithUndo(task)}
                              title="Hapus tugas"
                              aria-label="Hapus tugas"
                              className="grid h-6 w-6 place-items-center rounded-full text-white/38 transition-colors hover:bg-white/10 hover:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {isEditingReminder && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1 pl-6 text-[10px]">
                            {(
                              [
                                { id: "10m", label: "+10 mnt" },
                                { id: "30m", label: "+30 mnt" },
                                { id: "1h", label: "+1 jam" },
                                { id: "tomorrow9", label: "Besok 09.00" },
                              ] as const
                            ).map((p) => (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => setTaskReminder(task.id, computePresetDueAt(p.id))}
                                className="rounded-full border border-white/[0.08] bg-white/[0.06] px-2 py-0.5 font-medium text-white/80 hover:bg-white/[0.14] hover:text-white"
                              >
                                {p.label}
                              </button>
                            ))}
                            <input
                              type="time"
                              aria-label="Pilih jam pengingat"
                              onChange={(e) => {
                                const ts = computeCustomTimeDueAt(e.target.value);
                                if (ts) setTaskReminder(task.id, ts);
                              }}
                              className="h-[20px] rounded-full border border-white/[0.12] bg-white/[0.06] px-2 text-[10px] text-white/90 focus:border-[var(--t-accent-ring)] focus:outline-none"
                            />
                            {hasDue && (
                              <button
                                type="button"
                                onClick={() => setTaskReminder(task.id, null)}
                                className="rounded-full px-1.5 py-0.5 text-white/45 hover:text-rose-300"
                              >
                                Hapus
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 2. NOTES TAB */}
        {activeTab === "notes" && (
          <div className="flex min-h-0 flex-1 flex-col gap-2">
            <div className="flex shrink-0 items-center justify-between gap-2 px-0.5">
              <span className="text-[11px] font-medium text-white/50 tabular-nums">
                {wordCount > 0 ? `${wordCount} kata · Tersimpan otomatis` : "Tersimpan otomatis"}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void pasteIntoNotes()}
                  className="rounded-full border border-white/[0.09] bg-white/[0.06] px-2.5 py-1 text-[10.5px] font-semibold text-white/85 transition-all hover:bg-white/[0.14] active:scale-95"
                >
                  Tempel
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void copyToClipboard(workspace.notes, "Catatan disalin", "notes-copy")
                  }
                  disabled={!workspace.notes.trim()}
                  className="flex items-center gap-1 rounded-full border border-white/[0.09] bg-white/[0.06] px-2.5 py-1 text-[10.5px] font-semibold text-white/85 transition-all hover:bg-white/[0.14] active:scale-95 disabled:opacity-35"
                >
                  {copiedKey === "notes-copy" && <Check className="h-2.5 w-2.5 text-emerald-300" />}
                  <span>{copiedKey === "notes-copy" ? "Disalin" : "Salin"}</span>
                </button>
                <button
                  type="button"
                  onClick={clearNotesWithUndo}
                  disabled={!workspace.notes}
                  className="rounded-full border border-white/[0.09] bg-white/[0.06] px-2.5 py-1 text-[10.5px] font-semibold text-white/75 transition-all hover:bg-white/[0.14] hover:text-rose-200 active:scale-95 disabled:opacity-35"
                >
                  Bersihkan
                </button>
              </div>
            </div>

            <textarea
              value={workspace.notes}
              onChange={(e) =>
                onChangeWorkspace((prev) => ({ ...prev, notes: e.target.value }))
              }
              placeholder="Tulis catatan cepat di sini..."
              className={`orbit-scroll min-h-0 flex-1 resize-none rounded-[14px] border border-white/[0.09] bg-black/20 p-3 text-[12px] leading-relaxed text-white/90 placeholder:text-white/35 focus:border-[var(--t-accent-ring)] focus:outline-none ${
                privacyMode ? "blur-[4px]" : ""
              }`}
            />
          </div>
        )}

        {/* 3. CLIPBOARD TAB */}
        {activeTab === "clipboard" && (
          <div className="flex min-h-0 flex-1 flex-col gap-2">
            <div className="flex shrink-0 items-center justify-between gap-2 px-0.5">
              <span className="text-[11px] font-medium text-white/50 tabular-nums">
                {workspace.clipboard.length} riwayat · Klik item untuk salin
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void captureClipboardItem()}
                  className="flex items-center gap-1 rounded-full border border-white/[0.09] bg-white/[0.08] px-2.5 py-1 text-[10.5px] font-semibold text-white/90 transition-all hover:bg-white/[0.15] active:scale-95"
                >
                  <ClipboardPaste className="h-3 w-3" />
                  Simpan Clipboard
                </button>
                <button
                  type="button"
                  onClick={clearClipboardWithUndo}
                  disabled={workspace.clipboard.length === 0}
                  className="rounded-full border border-white/[0.09] bg-white/[0.06] px-2.5 py-1 text-[10.5px] font-semibold text-white/75 transition-all hover:bg-white/[0.14] hover:text-rose-200 active:scale-95 disabled:opacity-35"
                >
                  Bersihkan
                </button>
              </div>
            </div>

            <div
              className={`orbit-scroll min-h-0 flex-1 overflow-y-auto rounded-[14px] border border-white/[0.09] bg-black/20 ${
                privacyMode ? "blur-[4px]" : ""
              }`}
            >
              {workspace.clipboard.length === 0 ? (
                <div className="flex h-full min-h-[110px] flex-col items-center justify-center gap-2 px-4 text-center">
                  <ClipboardList className="h-4 w-4 text-white/22" />
                  <span className="text-[11.5px] font-medium text-white/45">
                    Belum ada riwayat clipboard
                  </span>
                  <button
                    type="button"
                    onClick={() => void captureClipboardItem()}
                    className="rounded-full border border-white/[0.1] bg-white/[0.07] px-3 py-1 text-[10.5px] font-medium text-white/80 transition-colors hover:bg-white/[0.14] hover:text-white active:scale-95"
                  >
                    Ambil dari Clipboard
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-white/[0.065]">
                  {workspace.clipboard.map((item, idx) => {
                    const rowKey = `clip-${idx}`;
                    const isJustCopied = copiedKey === rowKey;
                    return (
                      <div
                        key={`${item}-${idx}`}
                        className="group/row flex items-center justify-between gap-2 px-3 py-2 transition-colors hover:bg-white/[0.04]"
                      >
                        <button
                          type="button"
                          onClick={() => void copyToClipboard(item, "Disalin", rowKey)}
                          title="Klik untuk menyalin"
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          {isJustCopied ? (
                            <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                          ) : (
                            <Copy className="h-3 w-3 shrink-0 text-white/40" />
                          )}
                          <span className="truncate font-mono text-[11.5px] text-white/85">
                            {item}
                          </span>
                        </button>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              addTask(item);
                              onNotify?.("Ditambahkan ke Tugas");
                            }}
                            title="Jadikan tugas"
                            aria-label="Jadikan tugas"
                            className="grid h-6 w-6 place-items-center rounded-full text-white/38 opacity-0 transition-all group-hover/row:opacity-100 hover:bg-white/10 hover:text-white"
                          >
                            <ListPlus className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const snap = workspace.clipboard;
                              onChangeWorkspace((prev) => ({
                                ...prev,
                                clipboard: prev.clipboard.filter((_, i) => i !== idx),
                              }));
                              onNotify?.("Item clipboard dihapus", {
                                undoLabel: "Urungkan",
                                onUndo: () =>
                                  onChangeWorkspace((prev) => ({ ...prev, clipboard: snap })),
                              });
                            }}
                            title="Hapus"
                            aria-label="Hapus item clipboard"
                            className="grid h-6 w-6 place-items-center rounded-full text-white/35 hover:bg-white/10 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 4. MEMOS TAB */}
        {activeTab === "memos" && (
          <div className="flex min-h-0 flex-1 flex-col gap-2">
            <div className="flex shrink-0 items-center gap-1.5">
              <input
                type="text"
                value={memoInput}
                onChange={(e) => setMemoInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") addMemo();
                }}
                placeholder="Simpan memo cepat lalu tekan Enter..."
                className="h-[32px] min-w-0 flex-1 rounded-[11px] border border-white/[0.11] bg-black/22 px-3 text-[12px] text-white placeholder:text-white/38 focus:border-[var(--t-accent-ring)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => addMemo()}
                disabled={!memoInput.trim()}
                style={
                  memoInput.trim()
                    ? {
                        backgroundColor: "var(--t-accent-bg)",
                        borderColor: "var(--t-accent-ring)",
                        color: "var(--t-accent-text)",
                      }
                    : undefined
                }
                className={`h-[32px] shrink-0 rounded-full border px-3 text-[11.5px] font-semibold transition-all active:scale-95 ${
                  memoInput.trim()
                    ? ""
                    : "border-white/[0.08] bg-white/[0.05] text-white/40"
                }`}
              >
                Simpan
              </button>
              <button
                type="button"
                onClick={() => void pasteIntoMemo()}
                title="Tempel dari clipboard sebagai memo"
                className="h-[32px] shrink-0 rounded-full border border-white/[0.11] bg-white/[0.08] px-3 text-[11.5px] font-semibold text-white/90 transition-all hover:bg-white/[0.15] active:scale-95"
              >
                Tempel
              </button>
            </div>

            <div
              className={`orbit-scroll min-h-0 flex-1 overflow-y-auto rounded-[14px] border border-white/[0.09] bg-black/20 ${
                privacyMode ? "blur-[4px]" : ""
              }`}
            >
              {workspace.memos.length === 0 ? (
                <div className="flex h-full min-h-[110px] flex-col items-center justify-center gap-1 px-4 text-center">
                  <StickyNote className="h-4 w-4 text-white/22" />
                  <span className="text-[11.5px] font-medium text-white/45">
                    Belum ada memo
                  </span>
                  <span className="text-[10px] text-white/28">
                    Simpan info singkat atau klik Tempel untuk menyimpan cepat
                  </span>
                </div>
              ) : (
                <div className="divide-y divide-white/[0.065]">
                  {workspace.memos.map((m) => {
                    const rowKey = `memo-${m.id}`;
                    const isJustCopied = copiedKey === rowKey;
                    return (
                      <div
                        key={m.id}
                        className="group/row flex items-start justify-between gap-2 px-3 py-2 transition-colors hover:bg-white/[0.04]"
                      >
                        <button
                          type="button"
                          onClick={() => void copyToClipboard(m.text, "Memo disalin", rowKey)}
                          title="Klik untuk menyalin memo"
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5 text-[12px] leading-snug text-white/90">
                            {isJustCopied && (
                              <Check className="h-3 w-3 shrink-0 text-emerald-300" />
                            )}
                            <span className="break-words">{m.text}</span>
                          </div>
                          <div className="mt-0.5 text-[10px] text-white/42">{m.createdAt}</div>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteMemoWithUndo(m.id)}
                          title="Hapus memo"
                          aria-label="Hapus memo"
                          className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-white/35 hover:bg-white/10 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
