/** Every reason a Quick PIN is refused has its French: the screen says it as the person types. */
import { afterEach, expect, it } from "vitest";
import { quickPin } from "@shared";
import i18n from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";

afterEach(() => void i18n.changeLanguage("en"));

it.each(["12", "7777", "1234", "9876", "1212", "1122", "2000"])("says why %s is refused in French", (pin) => {
  const why = quickPin.weakPinReason(pin);
  expect(why).toBeTruthy();
  void i18n.changeLanguage("fr");
  expect(serverWords(why as string)).toMatch(/code PIN/);
});
