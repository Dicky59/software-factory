"use client";

import { useState, type SubmitEvent } from "react";
import { addTask, MAX_TITLE_LENGTH, removeTask, toggleTask, type Task } from "../lib/tasks";

export function TaskList() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [title, setTitle] = useState("");

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setTasks((current) => addTask(current, title, crypto.randomUUID()));
    setTitle("");
  }

  return (
    <>
      <form onSubmit={handleSubmit}>
        <input
          aria-label="New task"
          value={title}
          maxLength={MAX_TITLE_LENGTH}
          onChange={(event) => setTitle(event.target.value)}
        />
        <button type="submit">Add</button>
      </form>

      {tasks.length === 0 ? (
        <p>No tasks yet.</p>
      ) : (
        <ul>
          {tasks.map((task) => (
            <li key={task.id}>
              <label className={task.done ? "done" : undefined}>
                <input
                  type="checkbox"
                  checked={task.done}
                  onChange={() => setTasks((current) => toggleTask(current, task.id))}
                />
                {task.title}
              </label>
              <button
                type="button"
                aria-label={`Delete ${task.title}`}
                onClick={() => setTasks((current) => removeTask(current, task.id))}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
