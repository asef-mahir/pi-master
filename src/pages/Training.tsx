import { useState, useCallback, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Check, X, RotateCcw, Plus, Pencil, Trash2, Play, Pause, ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { getDigitColor, getRawDigits, validateInput, TRAINING_LEVELS } from "@/lib/pi-engine";
import { getTrainingSetProgress, logSession } from "@/lib/history";
import {
  loadTrainingChunkSets,
  saveTrainingChunkSets,
  type TrainingChunkSet,
} from "@/lib/training-chunk-sets";

const QUICK_PRACTICE_DEFAULT_COUNT = 50;
const DEFAULT_GROUP_SIZE = 5;

interface ChunkSetDraft {
  id: string | null;
  name: string;
  from: string;
  visibleCount: number;
  endAt: number;
  breaks: number[];
}

interface TrainingSession {
  name: string;
  from: number;
  chunkSizes: number[];
}

function groupDigits(digits: string, sizes: number[]): string[] {
  const chunks: string[] = [];
  let offset = 0;
  for (const size of sizes) {
    chunks.push(digits.slice(offset, offset + size));
    offset += size;
  }
  return chunks;
}

function sizesFromBreaks(endAt: number, breaks: number[]): number[] {
  const boundaries = [...new Set(breaks.filter((position) => position > 0 && position < endAt))].sort((a, b) => a - b);
  boundaries.push(endAt);
  let previous = 0;
  return boundaries.map((boundary) => {
    const size = boundary - previous;
    previous = boundary;
    return size;
  });
}

function breaksFromSizes(sizes: number[]): number[] {
  let position = 0;
  return sizes.slice(0, -1).map((size) => {
    position += size;
    return position;
  });
}

function groupsOfFive(count: number): number[] {
  return Array.from({ length: Math.ceil(count / DEFAULT_GROUP_SIZE) }, (_, index) =>
    Math.min(DEFAULT_GROUP_SIZE, count - index * DEFAULT_GROUP_SIZE)
  );
}

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function Training() {
  const [savedSets, setSavedSets] = useState<TrainingChunkSet[]>(loadTrainingChunkSets);
  const [draft, setDraft] = useState<ChunkSetDraft | null>(null);
  const [activeTab, setActiveTab] = useState<"levels" | "quick" | "sets">("levels");
  const [quickFrom, setQuickFrom] = useState("1");
  const [quickCount, setQuickCount] = useState(String(QUICK_PRACTICE_DEFAULT_COUNT));
  const [selectedLevel, setSelectedLevel] = useState<number | null>(null);
  const [selectedSet, setSelectedSet] = useState<TrainingChunkSet | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TrainingChunkSet | null>(null);
  const [phase, setPhase] = useState<"study" | "recall" | "follow-along" | "result">("study");
  const [input, setInput] = useState("");
  const [result, setResult] = useState<{ correct: boolean; count: number } | null>(null);
  const [successPending, setSuccessPending] = useState(false);
  const [scrollMode, setScrollMode] = useState<"static" | "playing" | "paused" | "finished">("static");
  const [scrollSpeed, setScrollSpeed] = useState(1);
  const inputRef = useRef<HTMLInputElement>(null);
  const digitViewportRef = useRef<HTMLDivElement>(null);
  const digitTrackRef = useRef<HTMLDivElement>(null);
  const scrollPositionRef = useRef(0);
  const wasAutoScrollingRef = useRef(false);
  const digitPanRef = useRef<{ pointerId: number; startX: number; startScrollLeft: number } | null>(null);
  const typingFocusRef = useRef<{ wasFocused: boolean; selectionStart: number | null; selectionEnd: number | null } | null>(null);
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chunkEditorRef = useRef<HTMLDivElement>(null);
  const modePanelRef = useRef<HTMLDivElement>(null);
  const shouldScrollToEditor = useRef(false);
  const deleteDialogRef = useRef<HTMLDivElement>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);
  const autoScroll = scrollMode === "playing";

  const level = selectedLevel !== null ? TRAINING_LEVELS[selectedLevel] : null;
  const sessionFrom = selectedSet?.from ?? 1;
  const sessionSizes = selectedSet?.chunkSizes ?? (level ? Array.from({ length: Math.ceil(level.digits / 5) }, (_, i) => Math.min(5, level.digits - i * 5)) : []);
  const totalDigits = sessionSizes.reduce((sum, size) => sum + size, 0);
  const targetDigits = totalDigits > 0 ? getRawDigits(sessionFrom - 1, totalDigits) : "";
  const targetChunks = groupDigits(targetDigits, sessionSizes);
  const liveValidation = phase === "recall" || phase === "follow-along" ? validateInput(input, sessionFrom - 1) : null;
  const cursorPosition = liveValidation?.correctCount ?? input.length;
  const hasLiveMismatch = liveValidation !== null && !liveValidation.correct;
  const sessionName = selectedSet?.name ?? (level ? `${level.label} — ${level.digits} digits` : "");
  const hasSession = selectedSet !== null || selectedLevel !== null;
  const trackedTrainingSetId = selectedSet && savedSets.some((set) => set.id === selectedSet.id)
    ? selectedSet.id
    : undefined;

  const maxDigits = getRawDigits().length;
  const quickStartNumber = Number(quickFrom);
  const quickCountNumber = Number(quickCount);
  const quickPracticeValid = Number.isInteger(quickStartNumber)
    && Number.isInteger(quickCountNumber)
    && quickStartNumber >= 1
    && quickCountNumber >= 1
    && quickStartNumber + quickCountNumber - 1 <= maxDigits;
  const draftFrom = Number(draft?.from);
  const isChunkEditorOpen = draft !== null;
  const availableFromStart = Number.isInteger(draftFrom) && draftFrom >= 1 && draftFrom <= maxDigits
    ? maxDigits - draftFrom + 1
    : 0;
  const visibleCount = draft ? Math.min(draft.visibleCount, availableFromStart) : 0;
  const draftSizes = draft ? sizesFromBreaks(draft.endAt, draft.breaks) : [];
  const draftRangeValid = !!draft
    && Number.isInteger(draftFrom)
    && draftFrom >= 1
    && draftFrom <= maxDigits
    && draft.endAt >= 1
    && draft.endAt <= visibleCount;
  const draftPatternValid = !!draft && draftRangeValid && draftSizes.length > 0;
  const draftValid = !!draft && draft.name.trim().length > 0 && draftPatternValid;
  const draftTo = draftPatternValid ? draftFrom + draft.endAt - 1 : 0;
  const draftPreview = draftPatternValid
    ? groupDigits(getRawDigits(draftFrom - 1, draft.endAt), draftSizes)
    : [];
  const draftVisibleDigits = draftRangeValid
    ? getRawDigits(draftFrom - 1, visibleCount)
    : "";

  const openNewDraft = (from = 1, count = QUICK_PRACTICE_DEFAULT_COUNT) => {
    const visible = Math.min(count, maxDigits - from + 1);
    setActiveTab("sets");
    shouldScrollToEditor.current = true;
    setDraft({
      id: null,
      name: "",
      from: String(from),
      visibleCount: visible,
      endAt: visible,
      breaks: breaksFromSizes(groupsOfFive(visible)),
    });
  };

  const openEditDraft = (set: TrainingChunkSet) => {
    const count = set.to - set.from + 1;
    setActiveTab("sets");
    shouldScrollToEditor.current = true;
    setDraft({
      id: set.id,
      name: set.name,
      from: String(set.from),
      visibleCount: count,
      endAt: count,
      breaks: breaksFromSizes(set.chunkSizes),
    });
  };

  const persistSets = (nextSets: TrainingChunkSet[]) => {
    if (!saveTrainingChunkSets(nextSets)) {
      toast.error("Could not save this chunk set in your browser.");
      return false;
    }
    setSavedSets(nextSets);
    return true;
  };

  const saveDraft = () => {
    if (!draft || !draftValid) return;
    const nextSet: TrainingChunkSet = {
      id: draft.id ?? makeId(),
      name: draft.name.trim(),
      from: draftFrom,
      to: draftTo,
      chunkSizes: draftSizes,
    };
    const nextSets = draft.id
      ? savedSets.map((set) => set.id === draft.id ? nextSet : set)
      : [...savedSets, nextSet];
    if (persistSets(nextSets)) setDraft(null);
  };

  const toggleBreak = (position: number) => {
    if (!draft) return;
    const hasBreak = draft.breaks.includes(position);
    setDraft({
      ...draft,
      breaks: hasBreak ? draft.breaks.filter((item) => item !== position) : [...draft.breaks, position],
    });
  };

  const showMoreDigits = () => {
    if (!draft) return;
    const nextCount = Math.min(visibleCount + 25, availableFromStart);
    setDraft({
      ...draft,
      visibleCount: nextCount,
      endAt: draft.endAt === visibleCount ? nextCount : draft.endAt,
    });
  };

  const deleteSet = (set: TrainingChunkSet) => {
    setDeleteTarget(set);
  };

  const confirmDeleteSet = () => {
    if (!deleteTarget) return;
    if (persistSets(savedSets.filter((saved) => saved.id !== deleteTarget.id))) {
      setDeleteTarget(null);
    }
  };

  const startClassicLevel = (index: number) => {
    setSelectedSet(null);
    setSelectedLevel(index);
    setInput("");
    setResult(null);
    setPhase("study");
  };

  const startChunkSet = (set: TrainingChunkSet) => {
    setSelectedLevel(null);
    setSelectedSet(set);
    setInput("");
    setResult(null);
    setPhase("study");
  };

  const startQuickPractice = () => {
    if (!quickPracticeValid) return;
    startChunkSet({
      id: "quick-practice",
      name: `Quick practice · ${quickCountNumber} digits`,
      from: quickStartNumber,
      to: quickStartNumber + quickCountNumber - 1,
      chunkSizes: groupsOfFive(quickCountNumber),
    });
  };

  const practiceDraft = () => {
    if (!draftPatternValid) return;
    startChunkSet({
      id: "unsaved-custom-practice",
      name: draft.name.trim() || `Custom practice · digits ${draftFrom}–${draftTo}`,
      from: draftFrom,
      to: draftTo,
      chunkSizes: draftSizes,
    });
    setDraft(null);
  };

  const captureTypingFocus = () => {
    const inputElement = inputRef.current;
    const wasFocused = document.activeElement === inputElement;
    typingFocusRef.current = {
      wasFocused,
      selectionStart: wasFocused ? inputElement?.selectionStart ?? null : null,
      selectionEnd: wasFocused ? inputElement?.selectionEnd ?? null : null,
    };
  };

  const restoreTypingFocus = () => {
    const savedFocus = typingFocusRef.current;
    typingFocusRef.current = null;
    if (!savedFocus?.wasFocused) return;
    requestAnimationFrame(() => {
      const inputElement = inputRef.current;
      if (!inputElement) return;
      inputElement.focus({ preventScroll: true });
      if (savedFocus.selectionStart !== null && savedFocus.selectionEnd !== null) {
        inputElement.setSelectionRange(savedFocus.selectionStart, savedFocus.selectionEnd);
      }
    });
  };

  const handleDigitPanStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (scrollMode === "playing") {
      scrollPositionRef.current = event.currentTarget.scrollLeft;
      setScrollMode("paused");
    }
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    event.preventDefault();
    digitPanRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: event.currentTarget.scrollLeft,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleDigitPanMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const pan = digitPanRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    const nextScroll = pan.startScrollLeft - (event.clientX - pan.startX);
    event.currentTarget.scrollLeft = nextScroll;
    scrollPositionRef.current = event.currentTarget.scrollLeft;
  };

  const handleDigitPanEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (digitPanRef.current?.pointerId !== event.pointerId) return;
    digitPanRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const startRecall = useCallback(() => {
    if (successTimerRef.current) clearTimeout(successTimerRef.current);
    successTimerRef.current = null;
    setPhase("recall");
    setInput("");
    setResult(null);
    setSuccessPending(false);
    setScrollMode("static");
    setTimeout(() => inputRef.current?.focus(), 100);
  }, []);

  const startFollowAlong = useCallback(() => {
    if (successTimerRef.current) clearTimeout(successTimerRef.current);
    successTimerRef.current = null;
    setPhase("follow-along");
    setInput("");
    setResult(null);
    setSuccessPending(false);
    setScrollMode("static");
    setScrollSpeed(1);
    setTimeout(() => inputRef.current?.focus(), 100);
  }, []);

  const toggleAutoScroll = () => {
    const viewport = digitViewportRef.current;
    if (!viewport || viewport.scrollWidth <= viewport.clientWidth + 1) {
      toast.info("All these digits fit on screen, so auto-scroll isn't needed.");
      return;
    }
    if (scrollMode === "playing") {
      scrollPositionRef.current = viewport.scrollLeft;
      setScrollMode("paused");
      return;
    }
    if (scrollMode === "finished") {
      viewport.scrollLeft = 0;
      scrollPositionRef.current = 0;
      wasAutoScrollingRef.current = false;
    } else {
      scrollPositionRef.current = viewport.scrollLeft;
    }
    setScrollMode("playing");
  };

  const completeRecall = useCallback((answer: string) => {
    const validation = validateInput(answer, sessionFrom - 1);
    setResult({ correct: validation.correct && validation.correctCount === totalDigits, count: validation.correctCount });
    logSession({
      game: "training",
      score: validation.correctCount,
      correct: validation.correctCount,
      total: totalDigits,
      ...(trackedTrainingSetId ? { trainingSetId: trackedTrainingSetId } : {}),
    });
    setPhase("result");
  }, [sessionFrom, totalDigits, trackedTrainingSetId]);

  const handleRecallInput = useCallback((raw: string) => {
    if (successTimerRef.current) clearTimeout(successTimerRef.current);
    successTimerRef.current = null;
    setSuccessPending(false);
    const clean = raw.replace(/[^0-9]/g, "");
    if (clean.length > totalDigits && input.length >= totalDigits) {
      toast.info(`You've reached ${totalDigits} digits`, { id: "training-max-digits" });
    }
    const nextInput = clean.slice(0, totalDigits);
    setInput(nextInput);
    const validation = validateInput(nextInput, sessionFrom - 1);
    if (!validation.correct) setScrollMode((mode) => mode === "playing" ? "paused" : mode);
    if (nextInput.length === totalDigits && validation.correct) {
      setScrollMode((mode) => mode === "playing" ? "paused" : mode);
      setSuccessPending(true);
      successTimerRef.current = setTimeout(() => {
        successTimerRef.current = null;
        setSuccessPending(false);
        completeRecall(nextInput);
      }, 700);
    }
  }, [completeRecall, input.length, sessionFrom, totalDigits]);

  const checkAnswer = useCallback(() => {
    if (successTimerRef.current) clearTimeout(successTimerRef.current);
    successTimerRef.current = null;
    setSuccessPending(false);
    completeRecall(input);
  }, [completeRecall, input]);

  const reset = () => {
    if (successTimerRef.current) clearTimeout(successTimerRef.current);
    successTimerRef.current = null;
    setPhase("study");
    setInput("");
    setResult(null);
    setSuccessPending(false);
  };

  const backToSets = () => {
    setSelectedLevel(null);
    setSelectedSet(null);
    reset();
  };

  useEffect(() => {
    if (phase === "recall" || phase === "follow-along") inputRef.current?.focus();
  }, [phase]);

  useEffect(() => {
    if (phase === "follow-along" && digitViewportRef.current) {
      digitViewportRef.current.scrollLeft = 0;
      scrollPositionRef.current = 0;
      wasAutoScrollingRef.current = false;
    }
  }, [phase]);

  useEffect(() => {
    if (phase !== "follow-along" || scrollMode !== "playing") return;
    const viewport = digitViewportRef.current;
    const track = digitTrackRef.current;
    if (!viewport || !track) return;

    let frame = 0;
    let previousTime = 0;
    const animateScroll = (now: number) => {
      if (previousTime === 0) previousTime = now;
      const elapsedSeconds = (now - previousTime) / 1000;
      previousTime = now;

      const maxScroll = viewport.scrollWidth - viewport.clientWidth;
      if (maxScroll <= 0) {
        setScrollMode("finished");
        return;
      }
      const pixelsPerSecond = (track.scrollWidth / Math.max(1, totalDigits)) * (0.4 * scrollSpeed);
      const nextScroll = Math.min(scrollPositionRef.current + pixelsPerSecond * elapsedSeconds, maxScroll);
      scrollPositionRef.current = nextScroll;
      viewport.scrollLeft = nextScroll;

      if (nextScroll >= maxScroll) {
        setScrollMode("finished");
        return;
      }
      frame = requestAnimationFrame(animateScroll);
    };

    wasAutoScrollingRef.current = true;
    frame = requestAnimationFrame(animateScroll);
    return () => cancelAnimationFrame(frame);
  }, [phase, scrollMode, scrollSpeed, totalDigits]);

  useEffect(() => {
    const wasPlaying = wasAutoScrollingRef.current && scrollMode !== "playing";
    wasAutoScrollingRef.current = scrollMode === "playing";
    if (phase !== "follow-along" || scrollMode === "playing" || wasPlaying) return;

    const viewport = digitViewportRef.current;
    const cursor = viewport?.querySelector<HTMLElement>(`[data-digit-position="${cursorPosition}"]`);
    if (!viewport || !cursor) return;

    const viewportRect = viewport.getBoundingClientRect();
    const cursorRect = cursor.getBoundingClientRect();
    const comfortableRightEdge = viewportRect.left + viewport.clientWidth * 0.76;
    if (cursorRect.right > comfortableRightEdge) {
      viewport.scrollTo({
        left: viewport.scrollLeft + cursorRect.right - comfortableRightEdge,
        behavior: "smooth",
      });
    }
  }, [cursorPosition, phase, scrollMode]);

  useEffect(() => () => {
    if (successTimerRef.current) clearTimeout(successTimerRef.current);
  }, []);

  useEffect(() => {
    if (!draft || !shouldScrollToEditor.current) return;
    shouldScrollToEditor.current = false;
    chunkEditorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [draft]);

  useEffect(() => {
    if (!isChunkEditorOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDraft(null);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isChunkEditorOpen]);

  useEffect(() => {
    if (!deleteTarget) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    cancelDeleteRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDeleteTarget(null);
        return;
      }
      if (event.key !== "Tab") return;
      const buttons = deleteDialogRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
      if (!buttons?.length) return;
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
      if (deleteTriggerRef.current?.isConnected) deleteTriggerRef.current.focus();
    };
  }, [deleteTarget]);

  const renderDigitSequence = (keyPrefix: string) => {
    let offset = 0;
    return (
      <div className="flex w-max items-center gap-x-6 whitespace-nowrap">
        {sessionFrom === 1 && <span className="shrink-0 font-mono text-4xl sm:text-5xl font-bold text-muted-foreground">3.</span>}
        {targetChunks.map((chunk, chunkIndex) => {
          const chunkOffset = offset;
          offset += chunk.length;
          return (
            <span key={`${keyPrefix}-chunk-${chunkIndex}`} className="inline-flex shrink-0 items-center font-mono text-4xl sm:text-5xl font-bold tracking-[0.06em]">
              {chunk.split("").map((digit, digitIndex) => {
                const position = chunkOffset + digitIndex;
                return (
                  <span
                    key={`${keyPrefix}-${chunkIndex}-${digitIndex}`}
                    data-digit-position={position}
                    className={`rounded-md px-0.5 py-0.5 transition-colors ${getDigitColor(digit)} ${position === cursorPosition ? "bg-primary/20 ring-1 ring-primary/50 shadow-[0_0_16px_hsl(var(--primary)/0.22)]" : ""}`}
                  >
                    {digit}
                  </span>
                );
              })}
            </span>
          );
        })}
      </div>
    );
  };

  if (!hasSession) {
    return (
      <div className="container mx-auto px-4 py-12">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
          <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
            <div>
              <h1 className="text-3xl font-bold mb-2">Training</h1>
              <p className="text-muted-foreground">Choose a path, set your pace, and build your pi memory.</p>
            </div>
            {activeTab === "sets" && (
              <button
                type="button"
                onClick={() => openNewDraft()}
                className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-primary to-accent font-semibold text-primary-foreground inline-flex items-center gap-2"
              >
                <Plus className="w-4 h-4" /> Create chunk set
              </button>
            )}
          </div>

          <div role="group" aria-label="Training modes" className="mb-6 inline-flex max-w-full flex-wrap gap-1 rounded-2xl bg-secondary/50 p-1">
            {([
              ["levels", "Classic levels"],
              ["quick", "Quick practice"],
              ["sets", `My chunk sets${savedSets.length ? ` · ${savedSets.length}` : ""}`],
            ] as const).map(([tab, label]) => (
              <button
                key={tab}
                type="button"
                aria-pressed={activeTab === tab}
                onClick={() => {
                  setActiveTab(tab);
                  if (tab !== "sets" && draft) setDraft(null);
                  requestAnimationFrame(() => {
                    modePanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                  });
                }}
                className={`rounded-xl px-4 py-2.5 text-sm font-semibold transition-all ${activeTab === tab ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
              >
                {label}
              </button>
            ))}
          </div>

          <AnimatePresence>
          {draft && (
            <motion.div
              key="chunk-set-editor"
              ref={chunkEditorRef}
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              className="glass rounded-2xl border border-primary/15 p-5 shadow-lg sm:p-6 mb-6"
            >
              <div className="flex items-start justify-between gap-4 mb-5 sm:mb-6">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    {draft.id ? <Pencil className="h-5 w-5" /> : <Plus className="h-5 w-5" />}
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary mb-1">Personalize your practice</p>
                    <h2 id="chunk-editor-title" className="text-xl font-semibold">{draft.id ? "Edit chunk set" : "Create a chunk set"}</h2>
                    <p className="text-sm text-muted-foreground mt-1">Name your pattern, choose where it starts, then tap the digit gaps to group it.</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  aria-label="Close chunk set editor"
                  className="rounded-xl p-2 text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="grid sm:grid-cols-2 gap-4 mb-4">
                <label className="text-sm font-medium">
                  Set name
                  <input
                    value={draft.name}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                    maxLength={40}
                    placeholder="e.g. My favorite grouping"
                    className="mt-1.5 w-full rounded-lg border border-input bg-background px-3 py-2 text-foreground outline-none focus:ring-2 focus:ring-ring"
                  />
                </label>
                <label className="text-sm font-medium">
                  Start at pi digit
                  <input
                    type="number"
                    min={1}
                    max={maxDigits}
                    value={draft.from}
                    onChange={(event) => {
                      const nextFrom = event.target.value;
                      const nextStart = Number(nextFrom);
                      const available = Number.isInteger(nextStart) && nextStart >= 1 && nextStart <= maxDigits
                        ? maxDigits - nextStart + 1
                        : draft.visibleCount;
                      const nextVisibleCount = Math.min(draft.visibleCount, available);
                      setDraft({
                        ...draft,
                        from: nextFrom,
                        visibleCount: nextVisibleCount,
                        endAt: Math.min(draft.endAt, nextVisibleCount),
                      });
                    }}
                    className="mt-1.5 w-full rounded-lg border border-input bg-background px-3 py-2 text-foreground outline-none focus:ring-2 focus:ring-ring"
                  />
                </label>
              </div>

              <div className="mb-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <p className="text-sm font-medium">Tap a digit to set the end; tap a gap to add or remove a chunk break.</p>
                </div>
                <div className="max-h-64 overflow-y-auto rounded-xl border border-border/60 bg-secondary/30 p-3 sm:p-4">
                  <div className="flex flex-wrap items-start gap-y-2" aria-label="Pi digits chunk editor">
                    {draftVisibleDigits.split("").map((digit, index) => {
                      const position = index + 1;
                      const afterEnd = position > draft.endAt;
                      const hasBreak = draft.breaks.includes(position);
                      return (
                        <span key={index} className={`inline-flex items-start ${afterEnd ? "opacity-40" : ""}`}>
                          <span className="inline-flex flex-col items-center">
                            <button
                              type="button"
                              onClick={() => setDraft({ ...draft, endAt: position })}
                              aria-label={`Set last included pi digit to ${draftFrom + index}`}
                              aria-pressed={draft.endAt === position}
                              className={`rounded-md px-0.5 font-mono text-xl sm:text-2xl leading-10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${draft.endAt === position ? "bg-primary/20 text-primary ring-1 ring-primary/40" : "text-foreground hover:bg-primary/10"}`}
                            >
                              {digit}
                            </button>
                            {draft.endAt === position && (
                              <span className="rounded-b bg-primary px-1 text-[9px] font-bold leading-3 tracking-wide text-primary-foreground">END</span>
                            )}
                          </span>
                          {position < visibleCount && (
                            <button
                              type="button"
                              onClick={() => toggleBreak(position)}
                              aria-label={`${hasBreak ? "Remove" : "Add"} chunk break after pi digit ${draftFrom + index}`}
                              aria-pressed={hasBreak}
                              className="group -mx-1 flex h-10 w-5 shrink-0 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <span className={`h-6 rounded-full transition-all ${hasBreak ? "w-1.5 bg-accent shadow-[0_0_12px_hsl(var(--accent)/0.55)]" : "w-px bg-muted-foreground/80 group-hover:bg-primary"}`} />
                            </button>
                          )}
                        </span>
                      );
                    })}
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-muted-foreground">Showing {visibleCount} digits from pi digit {draftFrom || "—"}.</p>
                  <button
                    type="button"
                    onClick={showMoreDigits}
                    disabled={visibleCount >= availableFromStart}
                    className="text-sm font-medium text-primary hover:text-primary/80 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Show 25 more digits
                  </button>
                </div>
              </div>

              {draftRangeValid && (
                <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl bg-secondary/40 px-3 py-2.5 text-sm">
                  <span className="text-muted-foreground">Selected range: </span>
                  <span className="font-mono font-bold text-foreground">{draftFrom}–{draftFrom + draft.endAt - 1}</span>
                  <span className="text-xs text-muted-foreground"> · {draft.endAt} digits · {draftSizes.length} groups</span>
                </div>
              )}
              {draftPreview.length > 0 && (
                <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-border/60 bg-secondary/30 px-3 py-2.5" aria-label="Chunk pattern preview">
                  <span className="mr-1 text-xs font-medium text-muted-foreground">Live pattern</span>
                  {draftPreview.map((chunk, index) => (
                    <span key={index} className="rounded-md bg-background/80 px-2 py-1 font-mono text-sm font-semibold text-primary">{chunk}</span>
                  ))}
                </div>
              )}
              {!draft.name.trim() && <p className="text-xs text-destructive mb-3">Give this chunk set a name to save it.</p>}
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={saveDraft}
                  disabled={!draftValid}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-primary to-accent font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {draft.id ? "Save changes" : "Save chunk set"}
                </button>
                <button
                  type="button"
                  onClick={practiceDraft}
                  disabled={!draftPatternValid}
                  className="px-5 py-2.5 rounded-xl glass font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Practice without saving
                </button>
              </div>
            </motion.div>
          )}
          </AnimatePresence>

          <div ref={modePanelRef} key={activeTab} className="scroll-mt-24">
          {activeTab === "quick" && (
          <section className="glass rounded-2xl p-5 sm:p-6 mb-10 max-w-5xl">
            <div className="flex flex-wrap items-start justify-between gap-4 mb-5">
              <div>
                <h2 className="text-xl font-semibold">Quick practice</h2>
                <p className="text-sm text-muted-foreground mt-1">Choose any range. Digits are grouped by 5, with a shorter final group when needed.</p>
              </div>
            </div>
            <div className="grid sm:grid-cols-[1fr_1fr_auto] gap-4 items-end">
              <label className="text-sm font-medium">
                Start at pi digit
                <input
                  type="number"
                  min={1}
                  max={maxDigits}
                  value={quickFrom}
                  onChange={(event) => setQuickFrom(event.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-input bg-background px-3 py-2 text-foreground outline-none focus:ring-2 focus:ring-ring"
                />
              </label>
              <label className="text-sm font-medium">
                Number of digits
                <input
                  type="number"
                  min={1}
                  max={quickStartNumber >= 1 && quickStartNumber <= maxDigits ? maxDigits - quickStartNumber + 1 : maxDigits}
                  value={quickCount}
                  onChange={(event) => setQuickCount(event.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-input bg-background px-3 py-2 text-foreground outline-none focus:ring-2 focus:ring-ring"
                />
              </label>
              <button
                type="button"
                onClick={startQuickPractice}
                disabled={!quickPracticeValid}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-primary to-accent font-semibold text-primary-foreground inline-flex items-center justify-center gap-2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Play className="w-4 h-4" /> Start
              </button>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Up to {quickStartNumber >= 1 && quickStartNumber <= maxDigits ? maxDigits - quickStartNumber + 1 : maxDigits} digits available from this start.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground mr-1">Quick picks:</span>
              {[25, 50, 100].map((count) => (
                <button
                  type="button"
                  key={count}
                  onClick={() => setQuickCount(String(count))}
                  className={`rounded-lg px-3 py-1 text-xs font-medium transition-colors ${Number(quickCount) === count ? "bg-primary/15 text-primary" : "bg-secondary/60 text-muted-foreground hover:text-foreground"}`}
                >
                  {count}
                </button>
              ))}
              <button
                type="button"
                onClick={() => openNewDraft(quickPracticeValid ? quickStartNumber : 1, quickPracticeValid ? quickCountNumber : QUICK_PRACTICE_DEFAULT_COUNT)}
                disabled={!quickPracticeValid}
                className="ml-auto text-xs font-semibold text-primary hover:text-primary/80 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Customize grouping
              </button>
            </div>
            {!quickPracticeValid && (
              <p role="alert" className="mt-3 text-sm text-destructive">Enter a valid starting digit and count within the available pi digits.</p>
            )}
          </section>
          )}

          {activeTab === "sets" && (
          <section className="mb-10">
            <h2 className="text-xl font-semibold mb-4">Your chunk sets</h2>
            {savedSets.length === 0 ? (
              <p className="text-sm text-muted-foreground">Your saved custom patterns will appear here.</p>
            ) : (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 max-w-5xl">
                {savedSets.map((set) => {
                  const progress = getTrainingSetProgress(set.id);
                  return (
                  <div key={set.id} className="glass rounded-2xl p-5 flex flex-col">
                    <div className="flex items-start justify-between gap-3 mb-3">
                      <div className="min-w-0">
                        <h3 className="font-semibold truncate">{set.name}</h3>
                        <p className="text-xs text-muted-foreground mt-1">Digits {set.from}–{set.to} · {set.chunkSizes.length} groups</p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button type="button" onClick={() => openEditDraft(set)} aria-label={`Edit ${set.name}`} title="Edit" className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary/60">
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            deleteTriggerRef.current = event.currentTarget;
                            deleteSet(set);
                          }}
                          aria-label={`Delete ${set.name}`}
                          title="Delete"
                          className="p-2 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground font-mono mb-4">{set.chunkSizes.join(" · ")} digits per group</p>
                    <div className="mb-4 grid grid-cols-2 gap-2">
                      <div className="rounded-lg bg-secondary/40 px-3 py-2">
                        <p className="text-[11px] text-muted-foreground">Practice sessions</p>
                        <p className="mt-0.5 font-mono text-sm font-semibold">{progress.sessionCount}</p>
                      </div>
                      <div className="rounded-lg bg-secondary/40 px-3 py-2">
                        <p className="text-[11px] text-muted-foreground">Best accuracy</p>
                        <p className="mt-0.5 font-mono text-sm font-semibold">{progress.bestAccuracy === null ? "—" : `${progress.bestAccuracy}%`}</p>
                      </div>
                    </div>
                    <p className="mb-4 text-xs text-muted-foreground">
                      {progress.lastPracticed === null
                        ? "Not practiced yet"
                        : `Last practiced ${new Date(progress.lastPracticed).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`}
                    </p>
                    <button
                      type="button"
                      onClick={() => startChunkSet(set)}
                      className="mt-auto w-full px-4 py-2 rounded-xl bg-gradient-to-r from-primary to-accent font-semibold text-primary-foreground inline-flex items-center justify-center gap-2"
                    >
                      <Play className="w-4 h-4" /> Practice set
                    </button>
                  </div>
                  );
                })}
              </div>
            )}
          </section>
          )}

          {activeTab === "levels" && (
          <section>
            <h2 className="text-xl font-semibold mb-4">Classic levels</h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 max-w-4xl">
              {TRAINING_LEVELS.map((lvl, i) => (
                <motion.button
                  key={i}
                  whileHover={{ scale: 1.03 }}
                  whileTap={{ scale: 0.97 }}
                  onClick={() => startClassicLevel(i)}
                  className="glass rounded-2xl p-4 sm:p-5 text-left hover:border-primary/30 transition-all group"
                >
                  <div className={`w-10 h-10 rounded-lg bg-gradient-to-br ${lvl.color} flex items-center justify-center mb-3 group-hover:scale-110 transition-transform`}>
                    <span className="font-mono font-bold text-sm text-primary-foreground">{lvl.digits}</span>
                  </div>
                  <h3 className="font-semibold text-lg">{lvl.label}</h3>
                  <p className="text-muted-foreground text-sm">{lvl.digits} digits of π</p>
                </motion.button>
              ))}
            </div>
          </section>
          )}
          </div>
        </motion.div>

        {createPortal(
        <AnimatePresence>
          {deleteTarget && (
            <motion.div
              key="delete-confirmation"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) setDeleteTarget(null);
              }}
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
            >
              <motion.div
                ref={deleteDialogRef}
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="delete-chunk-title"
                aria-describedby="delete-chunk-description"
                initial={{ opacity: 0, y: 12, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.98 }}
                className="glass-strong w-full max-w-md rounded-2xl p-6 shadow-2xl"
              >
                <div className="mb-5 flex items-start gap-4">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
                    <Trash2 className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 id="delete-chunk-title" className="text-lg font-bold">Delete this chunk set?</h2>
                    <p id="delete-chunk-description" className="mt-1 text-sm text-muted-foreground">
                      “{deleteTarget.name}” will be removed from this browser. This can’t be undone.
                    </p>
                  </div>
                </div>
                <div className="flex justify-end gap-3">
                  <button
                    ref={cancelDeleteRef}
                    type="button"
                    onClick={() => setDeleteTarget(null)}
                    className="rounded-xl glass px-4 py-2.5 font-medium hover:border-primary/40 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={confirmDeleteSet}
                    className="rounded-xl bg-destructive px-4 py-2.5 font-semibold text-destructive-foreground hover:opacity-90 transition-opacity"
                  >
                    Delete set
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
        )}
      </div>
    );
  }

  return (
    <div className={`container mx-auto px-4 max-w-5xl ${phase === "follow-along" ? "py-4 sm:py-6" : "py-12"}`}>
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
        <div className={`flex items-center justify-between ${phase === "follow-along" ? "mb-3 sm:mb-4" : "mb-8"}`}>
          <div>
            <h1 className="text-2xl font-bold">{sessionName}</h1>
            <p className="text-muted-foreground text-sm">{phase === "follow-along" ? "Follow Along" : `${phase[0].toUpperCase()}${phase.slice(1)} phase`}</p>
          </div>
          <button onClick={backToSets} className="text-muted-foreground hover:text-foreground text-sm inline-flex items-center gap-1">
            <ArrowLeft className="w-4 h-4" /> Back
          </button>
        </div>

        <AnimatePresence mode="wait">
          {phase === "study" && (
            <motion.div key="study" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <div className="glass rounded-2xl p-6 mb-6">
                <p className="text-sm text-muted-foreground mb-4">Memorize digits {sessionFrom}–{sessionFrom + totalDigits - 1} of π:</p>
                <p className="digit-font text-2xl leading-relaxed tracking-[0.16em] break-all text-primary flex flex-wrap gap-x-5 gap-y-2">
                  {sessionFrom === 1 && <span>3.</span>}
                  {targetChunks.map((chunk, index) => <span key={index}>{chunk}</span>)}
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={startFollowAlong}
                  className="py-3 rounded-xl bg-gradient-to-r from-primary to-accent font-semibold text-primary-foreground glow-primary inline-flex items-center justify-center gap-2"
                >
                  <Play className="w-4 h-4" /> Follow Along
                </motion.button>
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={startRecall}
                  className="py-3 rounded-xl glass font-semibold"
                >
                  I'm ready — Recall from memory
                </motion.button>
              </div>
            </motion.div>
          )}

          {phase === "recall" && (
            <motion.div key="recall" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <div className={`glass rounded-2xl p-6 mb-6 transition-colors ${hasLiveMismatch ? "border-red-400/70 ring-1 ring-red-500/30 dark:border-red-300/70 dark:ring-red-300/30" : ""}`}>
                <p className="text-sm text-muted-foreground mb-4">
                  {sessionFrom === 1 ? "Type the digits of π after 3.:" : `Type digits ${sessionFrom}–${sessionFrom + totalDigits - 1} of π:`}
                </p>
                <div className="flex items-center gap-2 digit-font text-2xl">
                  {sessionFrom === 1 && <span className="text-muted-foreground">3.</span>}
                  <input
                    ref={inputRef}
                    value={input}
                    onChange={(event) => handleRecallInput(event.target.value)}
                    onKeyDown={(event) => event.key === "Enter" && checkAnswer()}
                    className="flex-1 min-w-0 bg-transparent outline-none text-primary tracking-[0.2em] placeholder:text-muted-foreground/30"
                    placeholder="Type digits..."
                    autoComplete="off"
                    inputMode="numeric"
                    autoCapitalize="off"
                    autoCorrect="off"
                    maxLength={totalDigits}
                  />
                </div>
                {hasLiveMismatch && liveValidation && (
                  <p role="status" aria-live="polite" className="mt-3 text-sm font-medium text-red-700 dark:text-red-300">
                    Mismatch at pi digit {sessionFrom + liveValidation.correctCount}: expected {liveValidation.expected}. You can correct it and keep going.
                  </p>
                )}
                {successPending && (
                  <p role="status" aria-live="polite" className="mt-3 text-sm font-semibold text-success">
                    All digits correct! Nice work…
                  </p>
                )}
                <p className="text-xs text-muted-foreground mt-3">{input.length} / {totalDigits} digits entered</p>
              </div>
              <motion.button
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                onClick={checkAnswer}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-primary to-accent font-semibold text-primary-foreground glow-primary"
              >
                Check Answer
              </motion.button>
            </motion.div>
          )}

          {phase === "follow-along" && (
            <motion.div key="follow-along" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <div className="glass rounded-2xl p-4 sm:p-5 mb-3">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                  <div>
                    <p className="font-semibold">Follow the digits, then type them below.</p>
                    <p className="mt-1 text-sm text-muted-foreground">Digits {sessionFrom}–{sessionFrom + totalDigits - 1} · groups follow your saved pattern</p>
                  </div>
                  <button
                    type="button"
                    onPointerDown={captureTypingFocus}
                    onClick={() => {
                      toggleAutoScroll();
                      restoreTypingFocus();
                    }}
                    aria-pressed={autoScroll}
                    className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${autoScroll ? "bg-primary/15 text-primary" : "glass text-muted-foreground hover:text-foreground"}`}
                  >
                    {autoScroll ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                    {scrollMode === "playing"
                      ? "Pause scroll"
                      : scrollMode === "paused"
                        ? "Resume scroll"
                        : scrollMode === "finished"
                          ? "Start again"
                          : "Auto-scroll"}
                  </button>
                </div>

                <label className="flex items-center gap-3 text-xs text-muted-foreground mb-3">
                  <span className="shrink-0">Scroll speed</span>
                  <input
                    type="range"
                    min={1}
                    max={5}
                    step={1}
                    value={scrollSpeed}
                    onChange={(event) => setScrollSpeed(Number(event.target.value))}
                    aria-label="Auto-scroll speed"
                    className="w-32 accent-primary"
                  />
                  <span className="w-8 font-mono text-foreground">{scrollSpeed}×</span>
                </label>

    <div
                  ref={digitViewportRef}
                  className="digit-pan-viewport rounded-xl border border-border/60 bg-secondary/30 py-4"
                  aria-label="Pi digits to copy"
                  aria-describedby="follow-along-scroll-help"
                  tabIndex={0}
                  onPointerDown={handleDigitPanStart}
                  onPointerMove={handleDigitPanMove}
                  onPointerUp={handleDigitPanEnd}
                  onPointerCancel={handleDigitPanEnd}
                  onScroll={(event) => {
                    if (scrollMode !== "playing") scrollPositionRef.current = event.currentTarget.scrollLeft;
                  }}
                  onWheel={() => {
                    if (scrollMode === "playing") setScrollMode("paused");
                  }}
                >
                  <div ref={digitTrackRef} className="w-max px-5">
                    {renderDigitSequence("follow-along")}
                  </div>
                </div>
                <p id="follow-along-scroll-help" className="mt-2 text-xs text-muted-foreground">
                  Each digit keeps its own color; spaces show your chunks. Swipe, drag, or use Shift+scroll to revisit digits.
                </p>
              </div>

              <div className={`glass rounded-2xl p-4 mb-2 transition-colors ${hasLiveMismatch ? "border-red-400/70 ring-1 ring-red-500/30 dark:border-red-300/70 dark:ring-red-300/30" : ""}`}>
                <label htmlFor="follow-along-input" className="mb-2 block text-sm font-medium">Type the digits you see</label>
                <div className="flex items-center gap-2 digit-font text-2xl">
                  {sessionFrom === 1 && <span className="text-muted-foreground">3.</span>}
                  <input
                    id="follow-along-input"
                    ref={inputRef}
                    value={input}
                    onChange={(event) => handleRecallInput(event.target.value)}
                    onKeyDown={(event) => event.key === "Enter" && checkAnswer()}
                    className="flex-1 min-w-0 rounded-lg bg-background/60 px-3 py-2 text-foreground outline-none ring-1 ring-border focus:ring-2 focus:ring-ring font-mono tracking-[0.2em] placeholder:text-muted-foreground/50"
                    placeholder="Start typing…"
                    autoComplete="off"
                    inputMode="numeric"
                    autoCapitalize="off"
                    autoCorrect="off"
                    maxLength={totalDigits}
                  />
                </div>
                {hasLiveMismatch && liveValidation && (
                  <p role="status" aria-live="polite" className="mt-3 text-sm font-medium text-red-700 dark:text-red-300">
                    Mismatch at pi digit {sessionFrom + liveValidation.correctCount}: expected {liveValidation.expected}. Correct it and keep going.
                  </p>
                )}
                {successPending && (
                  <p role="status" aria-live="polite" className="mt-3 text-sm font-semibold text-success">
                    All digits correct! Nice work…
                  </p>
                )}
                <p className="mt-2 text-xs text-muted-foreground">{input.length} / {totalDigits} digits entered</p>
              </div>
              <button
                type="button"
                onClick={checkAnswer}
                className="w-full rounded-xl glass py-2.5 font-semibold"
              >
                Check Answer
              </button>
            </motion.div>
          )}

          {phase === "result" && result && (
            <motion.div key="result" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
              <div className={`glass rounded-2xl p-8 text-center mb-6 ${result.correct ? "glow-success" : ""}`}>
                <div className={`w-16 h-16 rounded-full mx-auto mb-4 flex items-center justify-center ${result.correct ? "bg-success/20" : "bg-destructive/20"}`}>
                  {result.correct ? <Check className="w-8 h-8 text-success" /> : <X className="w-8 h-8 text-destructive" />}
                </div>
                <h2 className="text-2xl font-bold mb-2">{result.correct ? "Perfect!" : "Keep Practicing!"}</h2>
                <p className="text-muted-foreground">
                  You got <span className="text-primary font-mono font-bold">{result.count}</span> out of{" "}
                  <span className="font-mono font-bold">{totalDigits}</span> digits correct
                </p>
              </div>
              <div className="flex gap-3">
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={reset}
                  className="flex-1 py-3 rounded-xl glass font-semibold flex items-center justify-center gap-2"
                >
                  <RotateCcw className="w-4 h-4" /> Try Again
                </motion.button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
