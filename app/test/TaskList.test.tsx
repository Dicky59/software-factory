import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TaskList } from "../src/components/TaskList";

describe("TaskList", () => {
  it("adds, completes and deletes a task", async () => {
    const user = userEvent.setup();
    render(<TaskList />);

    await user.type(screen.getByRole("textbox", { name: "New task" }), "Buy milk{Enter}");
    const checkbox = screen.getByRole("checkbox", { name: "Buy milk" });
    expect(checkbox).not.toBeChecked();
    expect(screen.getByRole("textbox", { name: "New task" })).toHaveValue("");

    await user.click(checkbox);
    expect(checkbox).toBeChecked();

    await user.click(screen.getByRole("button", { name: "Delete Buy milk" }));
    expect(screen.getByText("No tasks yet.")).toBeInTheDocument();
  });
});
