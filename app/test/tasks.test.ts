import { describe, expect, it } from "vitest";
import { addTask, MAX_TITLE_LENGTH, removeTask, toggleTask, type Task } from "../src/lib/tasks";

const milk: Task = { id: "1", title: "Buy milk", done: false };

describe("addTask", () => {
  it("appends a trimmed task", () => {
    expect(addTask([], "  Buy milk  ", "1")).toEqual([milk]);
  });

  it.each(["", "   ", "x".repeat(MAX_TITLE_LENGTH + 1)])("rejects the title %j", (title) => {
    expect(addTask([milk], title, "2")).toEqual([milk]);
  });
});

describe("toggleTask", () => {
  it("flips only the matching task", () => {
    const eggs: Task = { id: "2", title: "Buy eggs", done: false };
    expect(toggleTask([milk, eggs], "1")).toEqual([{ ...milk, done: true }, eggs]);
  });
});

describe("removeTask", () => {
  it("drops the matching task", () => {
    expect(removeTask([milk], "1")).toEqual([]);
  });
});
