/**
 * My Notes beside the page being read (components/reader), where there is room
 * for both. It is the same My Notes as the window, which stands aside for it:
 * the same note, open or closed as the window was.
 */
import { tr } from "@/lib/i18n";
import { PanelCloseIcon } from "@/components/ui/icons";
import { BarButton, NotesPanel } from "./notes-panel";
import { closeNotes } from "./notes-store";

export default function NotesBeside() {
  return (
    <aside aria-label={tr("My Notes")} data-notes-beside="" className="flex w-[22rem] shrink-0 flex-col border-l bg-background xl:w-[25rem]">
      <NotesPanel
        bar={{
          props: { className: "bg-card" },
          title: (words) => <h2 className="ml-1.5 shrink-0 text-sm font-semibold">{words}</h2>,
          controls: (
            <BarButton label={tr("Close My Notes")} onClick={closeNotes}>
              <PanelCloseIcon width={17} height={17} />
            </BarButton>
          ),
        }}
      />
    </aside>
  );
}
