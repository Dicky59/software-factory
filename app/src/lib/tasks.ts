export type Task = {
  id: string;
  title: string;
  done: boolean;
};

export const MAX_TITLE_LENGTH = 100;

/** Returns the same list if the trimmed title is empty or too long. */
export function addTask(tasks: Task[], title: string, id: string): Task[] {
  const trimmed = title.trim();
  if (trimmed === "" || trimmed.length > MAX_TITLE_LENGTH) return tasks;
  return [...tasks, { id, title: trimmed, done: false }];
}

export function toggleTask(tasks: Task[], id: string): Task[] {
  return tasks.map((task) => (task.id === id ? { ...task, done: !task.done } : task));
}

export function removeTask(tasks: Task[], id: string): Task[] {
  return tasks.filter((task) => task.id !== id);
}
