/** Press an act that stands behind the three dots of a worksheet, named as its menu is ("Cash advance actions"). */
import { screen } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

export async function behindDots(user: UserEvent, menu: string, act: string): Promise<void> {
  await user.click(await screen.findByRole("button", { name: menu }));
  await user.click(await screen.findByRole("menuitem", { name: act }));
}
