/**
 * PhotoButton: a photo that opens large when it is clicked (PPL-06).
 *
 * Photos are stored at 512 pixels and drawn at 36 to 128, so there is more to
 * see than an avatar shows. Wrap the avatar with it wherever the avatar is the
 * subject: the person card, a group's info, an employee's record.
 *
 * NO PHOTO, NO BUTTON. Initials enlarged say nothing, so with no `src`, or one
 * that does not load, the child is drawn as it was and nothing is clickable.
 *
 * Not for an avatar inside a row that is itself a button: a button cannot hold
 * a button. There the row opens the person, and the photo opens from there.
 *
 * @example
 * <PhotoButton name={person.full_name} src={person.avatar_ref}>
 *   <Avatar name={person.full_name} src={person.avatar_ref} />
 * </PhotoButton>
 */
import * as React from "react";
import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/cn";
import { tv } from "@/lib/i18n";
import { useImageFallback } from "@/lib/use-image-fallback";

export function PhotoButton({
  name,
  src,
  children,
  className,
}: {
  /** Whose photo it is: the title of the large view, and what a screen reader says. */
  name: string;
  src?: string | null;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const photo = useImageFallback(src);
  if (!src || photo.failed) return <>{children}</>;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={tv("Open the photo of {{name}}", { name })}
        title={tv("Open the photo of {{name}}", { name })}
        className={cn(
          "shrink-0 cursor-zoom-in rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
      >
        {children}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={name} size="lg" bodyClassName="p-0">
        <img
          ref={photo.ref}
          src={src}
          alt={tv("Photo of {{name}}", { name })}
          className="mx-auto max-h-[75vh] w-full object-contain"
        />
      </Dialog>
    </>
  );
}
