import { useCan, useCanOpenRoute } from "@/lib/route-access";

/** How this person may send a note. To read the chat, or the mail, is not to write in it. */
export function useWaysToSend(): { chat: boolean; mail: boolean } {
  const canOpen = useCanOpenRoute();
  const inChat = useCan("MOD-64T");
  const inMail = useCan("MOD-72");
  return { chat: canOpen("/comms") && inChat("create"), mail: canOpen("/comms/mail") && inMail("create") };
}
