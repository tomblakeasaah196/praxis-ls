import * as React from "react";
import { useTranslation } from "react-i18next";

const ID = "signer-name";

/**
 * The name before the code, on both links. A greyed button said nothing about
 * why: pressed with no name, it now asks for one and goes to the box. `field`
 * goes on the name's input; `then` runs the press once there is a name.
 */
export function useNameFirst(name: string) {
  const { t } = useTranslation();
  const [asked, setAsked] = React.useState(false);
  const ok = name.trim().length > 1;
  return {
    field: { id: ID, error: asked && !ok ? t("site.signing.nameFirst") : null },
    then: (go: () => void) => {
      if (ok) return go();
      setAsked(true);
      document.getElementById(ID)?.focus();
    },
  };
}
