/**
 * Copy a link a person will paste elsewhere (a chat, an email), with a toast
 * saying whether it worked. Used by Feature Feedback's links.
 */
import { useToast } from "@/components/Toast";

export async function copyLink(link: string, toast: (m: string, k?: "ok" | "bad") => void) {
  try {
    await navigator.clipboard.writeText(link);
    toast("Link copied. Paste it in a chat or an email.");
  } catch {
    toast("Couldn’t copy. Select the link and copy it by hand.", "bad");
  }
}

export function useCopyLink() {
  const { toast } = useToast();
  return (link: string) => void copyLink(link, toast);
}
