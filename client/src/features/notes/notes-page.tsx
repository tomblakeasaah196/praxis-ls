/**
 * My Workspace › My Notes: the same notes with the whole screen. The address
 * carries the note (`?note=`), so a result in ⌘K and a refresh land on it.
 */
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { tr } from "@/lib/i18n";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { useNoteSession } from "./note-sessions";
import { NotesPanel } from "./notes-panel";
import { openNote, readyToWrite, showList, useNotes } from "./notes-store";

export function NotesPage() {
  const [params, setParams] = useSearchParams();
  const { key } = useNotes();
  const session = useNoteSession(key);
  const asked = params.get("note");
  // A note that is not saved yet has no address.
  const shown = session && (session.rev > 0 || session.load !== "ready") ? session.id : null;

  // The address and the note on screen follow each other. `handled` is the last
  // address acted on, so a link opened from here is not mistaken for the note
  // that was here.
  const handled = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (asked !== handled.current) {
      handled.current = asked;
      if (asked && asked !== shown) {
        openNote(asked);
        return;
      }
    }
    if (!key || asked === shown) return;
    handled.current = shown;
    setParams(
      (p) => {
        if (shown) p.set("note", shown);
        else p.delete("note");
        return p;
      },
      { replace: true },
    );
  }, [asked, shown, key, setParams]);

  // On a phone the page is reached from a menu, to look something up: the list
  // first, unless a note was asked for.
  const first = React.useRef(true);
  React.useEffect(() => {
    if (!first.current) return;
    first.current = false;
    if (asked) return;
    readyToWrite();
    showList();
  }, [asked]);

  return (
    <div>
      <PageHeader
        eyebrow={<HubCrumb area="My Workspace" to="/workspace" />}
        title={tr("My Notes")}
        description={tr("Your private notebook. Nobody else can open it, whatever their role. It opens over any screen from the left rail, or with Alt+N.")}
      />
      <HubTabs />
      <NotesPanel className="h-[max(26rem,calc(100dvh-17.5rem))] overflow-hidden rounded-lg border border-border bg-background" />
    </div>
  );
}
