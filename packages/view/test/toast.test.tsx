import { toast as sdkToast } from "@ui-sdk/react/toast";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { toast, Toasts } from "../src/ui/toast.tsx";

/**
 * The toasts that show this text. A toast is a list item of the Notifications region, which leaves
 * the page when the last toast closes. The SDK also keeps each message in a screen-reader live region
 * in the body (role "status") until the next announcement replaces it, and writes it 100 to 500 ms
 * after the toast shows. A query on the whole screen finds that copy after the toast has closed.
 */
const toastsSaying = (text: string) =>
  screen.queryAllByRole("listitem").filter((item) => within(item).queryByText(text) !== null);

afterEach(() => {
  act(() => sdkToast.dismiss());
  vi.useRealTimers();
});

describe("toasts", () => {
  test("Undo runs the undo and closes the toast", async () => {
    const undo = vi.fn();
    render(<Toasts />);
    act(() => void toast("Removed r-2c8f1d", { undo }));
    await vi.waitFor(() => expect(toastsSaying("Removed r-2c8f1d")).toHaveLength(1));
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(toastsSaying("Removed r-2c8f1d")).toHaveLength(0));
  });

  test("shows the sous command beside the message", async () => {
    render(<Toasts />);
    act(() => void toast("Stopped r-2c8f1d", { command: "sous stop r-2c8f1d" }));
    await vi.waitFor(() => expect(toastsSaying("sous stop r-2c8f1d")).toHaveLength(1));
  });

  test("the timer ends a toast: 5 seconds, or 8 with an Undo", () => {
    vi.useFakeTimers();
    render(<Toasts />);
    act(() => {
      toast("Answer sent");
      toast("Removed r-2c8f1d", { undo: () => {} });
    });
    expect(toastsSaying("Answer sent")).toHaveLength(1);
    act(() => vi.advanceTimersByTime(5_100));
    expect(toastsSaying("Answer sent")).toHaveLength(0);
    expect(toastsSaying("Removed r-2c8f1d")).toHaveLength(1);
    act(() => vi.advanceTimersByTime(3_000));
    expect(toastsSaying("Removed r-2c8f1d")).toHaveLength(0);
  });

  test("two toasts with the same words and different ids both keep their Undo", async () => {
    const first = vi.fn();
    const second = vi.fn();
    render(<Toasts />);
    act(() => {
      toast("Removed slow", { id: "removed:r-1", undo: first });
      toast("Removed slow", { id: "removed:r-2", undo: second });
    });
    await vi.waitFor(() => expect(toastsSaying("Removed slow")).toHaveLength(2));
    const undos = screen.getAllByRole("button", { name: "Undo" });
    expect(undos).toHaveLength(2);
    for (const undo of undos) await userEvent.click(undo);
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
  });
});
