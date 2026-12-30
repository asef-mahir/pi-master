import { TOTAL_AVAILABLE_DIGITS } from "@/lib/pi-engine";

export interface TrainingChunkSet {
  id: string;
  name: string;
  from: number;
  to: number;
  chunkSizes: number[];
}

const STORAGE_KEY = "pi-training-chunk-sets";

function isValidChunkSet(value: unknown): value is TrainingChunkSet {
  if (!value || typeof value !== "object") return false;
  const set = value as Partial<TrainingChunkSet>;
  return typeof set.id === "string"
    && typeof set.name === "string"
    && set.name.trim().length > 0
    && Number.isInteger(set.from)
    && Number.isInteger(set.to)
    && (set.from as number) >= 1
    && (set.to as number) <= TOTAL_AVAILABLE_DIGITS
    && (set.to as number) >= (set.from as number)
    && Array.isArray(set.chunkSizes)
    && set.chunkSizes.length > 0
    && set.chunkSizes.every((size) => Number.isInteger(size) && size > 0)
    && set.chunkSizes.reduce((sum, size) => sum + size, 0) === (set.to as number) - (set.from as number) + 1;
}

export function loadTrainingChunkSets(): TrainingChunkSet[] {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return [];
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed.filter(isValidChunkSet) : [];
  } catch {
    return [];
  }
}

export function saveTrainingChunkSets(sets: TrainingChunkSet[]): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sets));
    return true;
  } catch {
    return false;
  }
}
