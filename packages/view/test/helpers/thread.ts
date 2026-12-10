import { screen, within } from "@testing-library/react";

// The thread pane of a run's page, as the thread tests read it.

/** The time of a message sent on 2026-12-08 at 09:<minute>, as the API sends it. */
export const at = (minute: number): string => `2026-12-08T09:${String(minute).padStart(2, "0")}:00.000Z`;

/** The head of the thread's message that holds `text`, on the run's page that is open. */
export async function headOf(text: string): Promise<string | null | undefined> {
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  const row = (await within(pane).findByText(text)).closest(".msg");
  return row?.querySelector(".mh .to-l")?.textContent;
}
