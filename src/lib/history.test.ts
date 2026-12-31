import { beforeEach, describe, expect, it } from "vitest";
import { getTrainingSetProgress, logSession } from "./history";

describe("training chunk-set progress", () => {
  beforeEach(() => localStorage.clear());

  it("aggregates sessions only for the requested saved set", () => {
    logSession({ game: "training", score: 6, correct: 6, total: 10, trainingSetId: "set-a" });
    logSession({ game: "training", score: 10, correct: 10, total: 10, trainingSetId: "set-a" });
    logSession({ game: "training", score: 8, correct: 8, total: 10, trainingSetId: "set-b" });
    logSession({ game: "training", score: 9, correct: 9, total: 10 });

    const progress = getTrainingSetProgress("set-a");

    expect(progress.sessionCount).toBe(2);
    expect(progress.bestAccuracy).toBe(100);
    expect(progress.lastPracticed).toEqual(expect.any(Number));
  });

  it("handles older history entries without a chunk-set ID", () => {
    localStorage.setItem("pi-history", JSON.stringify([
      { id: "old-session", date: "2026-12-31", timestamp: 1, game: "training", score: 5, correct: 5, total: 10 },
    ]));

    expect(getTrainingSetProgress("set-a")).toEqual({
      sessionCount: 0,
      lastPracticed: null,
      bestAccuracy: null,
    });
  });
});
