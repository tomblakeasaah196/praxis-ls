/**
 * GENERATED FILE — do not hand-edit.
 * The LABEL keys the client portal renders in Title Case (owner decision D5).
 * Source: scripts/gen/site-copy-case.js — classify a key THERE, then run
 *   node scripts/gen/gen-site-copy-catalogue.js
 * `true` = every key in the section; a list = the keys below it; `not` = every key but
 * these, where that is shorter to download. `*` is an array index.
 */
import type { LabelKeys } from "@/lib/label-case";

export const LABEL_KEYS: LabelKeys = {
  "portal": ["brandFallback"],
  "portal.account": { not: ["deviceOut","forgetBody","nameBody","nameSaved"] },
  "portal.answer": { not: ["acceptBody","sign.about","sign.resent","sign.rolePlaceholder","sign.sending","sign.sentTo"] },
  "portal.ask": { not: ["quick.faster","quick.needMe","quick.other","quick.when","sent"] },
  "portal.audit": { not: ["noMatch","none","searchHint"] },
  "portal.auditorChat": ["ask","attachment","formerStaff","searchPeople","title"],
  "portal.bill": { not: ["docs.downloadOne","docs.info","docs.shared","docs.zipName","howToPayHint","ofTotal","overdueAmount","receiptFile"] },
  "portal.chat": { not: ["caption","download","emptyHint","generalHint","locating","locationFailed","locationOff","locationPlaceholder","micOff","micUnsupported","placeholder","removeFile","retry","seen","sending","sent","tooMany"] },
  "portal.common": { not: ["datePlaceholder","loading"] },
  "portal.docs": true,
  "portal.home": { not: ["allClear","noneMoving"] },
  "portal.install": ["button","done","howLabel","inAppChrome","iosTitle","title"],
  "portal.kind": true,
  "portal.mode": true,
  "portal.nav": { not: ["label"] },
  "portal.noAccess": ["title"],
  "portal.notify": ["blockedTitle","email","infoTitle","push","switchLabel","test","thisDevice","title","topic.BILLING","topic.MESSAGES","topic.PROPOSALS","topic.QUOTES","topic.REQUESTS","topic.SHIPMENTS"],
  "portal.offer": { not: ["accepted","awaiting","daysAfterInvoice","declined","declinedTitle","noneHint","signAgree","sub"] },
  "portal.passkey": { not: ["off","offerBody","on.face","on.finger","on.hello","on.touch","thisDevice"] },
  "portal.pay": { not: ["moreThanPicked","oneCurrency","sent"] },
  "portal.quote": { not: ["detail.added","detail.noDocuments","detail.toBeDetermined","detail.waiting","docCount","knownHint","office.teamHint","sent"] },
  "portal.req": { not: ["acceptedHint","reviewHint","sent"] },
  "portal.setPassword": ["badLinkTitle","confirm","cta","new","title"],
  "portal.share": { not: ["sent"] },
  "portal.ship": true,
  "portal.signin": { not: ["accessNote","checking","codeSent","digit","emailPlaceholder","feature.chat","feature.documents","feature.pay","feature.send","feature.team","feature.track","keepHint","notYou","resendIn","resetSent","sub","themeDark","themeLight"] },
  "portal.team": { not: ["adminHint","inviteSent","nameHint","removeBody","removed","saved","scopeHint.ALL","scopeHint.BILLING","scopeHint.OPERATIONS"] },
  "portal.upload": ["chooseFile","complete","remove","takePhoto"],
};
