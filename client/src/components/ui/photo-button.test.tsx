/** PPL-06: a photo opens large when it is clicked; initials are not a button. */
import { describe, it, expect } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { axe } from "jest-axe";
import { renderScreen } from "@/test/screen-harness";
import { PhotoButton } from "./photo-button";

const PHOTO = "https://files.example.test/photo.webp";

describe("PhotoButton", () => {
  it("opens the photo in a window named after the person, and closes", async () => {
    const { container } = renderScreen(<PhotoButton name="Awa Diallo" src={PHOTO}><span>AD</span></PhotoButton>);
    expect((await axe(container)).violations).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Open the photo of Awa Diallo" }));
    const box = await screen.findByRole("dialog", { name: "Awa Diallo" });
    expect(within(box).getByRole("img", { name: "Photo of Awa Diallo" })).toHaveAttribute("src", PHOTO);
    fireEvent.keyDown(box, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("without a photo the initials are drawn as they were, and nothing can be clicked", () => {
    renderScreen(<PhotoButton name="Awa Diallo" src={null}><span>AD</span></PhotoButton>);
    expect(screen.getByText("AD")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
