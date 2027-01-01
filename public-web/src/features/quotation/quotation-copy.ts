/**
 * The public quotation page's own words (`/q/<token>`, lean revamp §3.4 "The
 * link"), EN and FR, kept OUT of `lib/i18n-dict.ts` for the reason
 * `verify-copy.ts` gives: the entry dictionary is downloaded by every visitor,
 * and these keys are read only by someone holding a quotation link.
 *
 * Everything the quotation SAYS (its lines, totals, terms) arrives from the
 * server as the pages the PDF prints. This file holds only the page furniture
 * and the two answers around it.
 *
 * NO IMPORTS, NO TYPE ANNOTATIONS, NO EXPRESSIONS: two object literals and an
 * `as const`, read as data by `scripts/gen/gen-site-copy-catalogue.js` and
 * `public-web/scripts/check-i18n.mjs`. The registration is `quotation-i18n.ts`.
 */

export const en = {
  title: "Quotation",
  pages: {
    page: "Quotation, page {{n}} of {{total}}",
    loading: "Preparing the quotation.",
    failed: "The quotation cannot be shown here right now. Try again, or download the PDF.",
    more: "The rest of this quotation is in the PDF.",
  },
  total: "Total, VAT included",
  contact: "Your Contact",
  version: "Version {{n}}",
  validUntil: "Valid until {{date}}",
  status: {
    SENT: "Waiting for your answer",
    ACCEPTED: "Accepted",
    CONVERTED: "Accepted",
    REJECTED: "Declined",
    EXPIRED: "No longer valid",
  },
  answer: "Your Answer",
  goToAnswer: "Go to Your Answer",
  accept: "Accept",
  notListed: "You are not an authorised signatory of this company. We have told the team. Reply to the email this quotation came with to be added, then try again.",
  card: {
    STAMP: "Stamp with my name",
    DRAWN: "Draw my signature",
  },
  agree: "Signing accepts this quotation and its terms.",
  sign: "Sign and Accept",
  confirmBody: "Your acceptance is recorded with your name and the time, and the team is told at once.",
  confirm: "Accept the Quotation",
  declineSend: "Decline the Quotation",
  accepted: "Accepted. Thank you, the team will be in touch.",
  declined: "Declined. The team will be in touch.",
  answeredAlready: "This quotation has already been answered.",
  expired: "This quotation is no longer valid. Ask your contact for an updated one.",
  signingUnavailable: "Online signing is not available right now. To accept this quotation, reply to the email it came with and the team will help you.",
  ship: {
    title: "Start Your Shipment",
    body: "Optional. Tell us what you know now and your file starts with it. You can skip this.",
    bodyAsked: "We still need to know where your goods leave from. If you do not know it yet, say so. The rest is optional.",
    ready: "Cargo Ready Date",
    pickup: "Pickup Contact",
    delivery: "Delivery Contact",
    name: "Name",
    phone: "Phone",
    datePlaceholder: "dd/mm/yyyy",
    calendar: "Open Calendar",
    send: "Send Answers",
    skip: "Skip",
    sent: "Thank you. Your file starts with these answers.",
  },
  unavailable: "This link is no longer valid.",
  unavailableHint: "Ask your contact for an updated one.",
} as const;

export const fr = {
  title: "Devis",
  pages: {
    page: "Devis, page {{n}} sur {{total}}",
    loading: "Préparation du devis.",
    failed: "Le devis ne peut pas s’afficher ici pour le moment. Réessayez, ou téléchargez le PDF.",
    more: "La suite de ce devis est dans le PDF.",
  },
  total: "Total TTC",
  contact: "Votre contact",
  version: "Version {{n}}",
  validUntil: "Valable jusqu’au {{date}}",
  status: {
    SENT: "En attente de votre réponse",
    ACCEPTED: "Accepté",
    CONVERTED: "Accepté",
    REJECTED: "Refusé",
    EXPIRED: "Plus valable",
  },
  answer: "Votre réponse",
  goToAnswer: "Aller à votre réponse",
  accept: "Accepter",
  notListed: "Vous n’êtes pas un signataire autorisé de cette société. L’équipe est prévenue. Répondez à l’e-mail qui accompagnait ce devis pour être ajouté, puis réessayez.",
  card: {
    STAMP: "Cachet à mon nom",
    DRAWN: "Dessiner ma signature",
  },
  agree: "Signer vaut acceptation de ce devis et de ses conditions.",
  sign: "Signer et accepter",
  confirmBody: "Votre acceptation est enregistrée avec votre nom et l’heure, et l’équipe est prévenue aussitôt.",
  confirm: "Accepter le devis",
  declineSend: "Refuser le devis",
  accepted: "Accepté. Merci, l’équipe va vous recontacter.",
  declined: "Refusé. L’équipe va vous recontacter.",
  answeredAlready: "Ce devis a déjà reçu une réponse.",
  expired: "Ce devis n’est plus valable. Demandez-en un nouveau à votre contact.",
  signingUnavailable: "La signature en ligne n’est pas disponible pour le moment. Pour accepter ce devis, répondez à l’e-mail qui l’accompagnait et l’équipe vous aidera.",
  ship: {
    title: "Lancer votre expédition",
    body: "Facultatif. Indiquez ce que vous savez déjà et votre dossier démarre avec. Vous pouvez passer cette étape.",
    bodyAsked: "Il nous manque le lieu de départ de votre marchandise. Si vous ne le connaissez pas encore, dites-le. Le reste est facultatif.",
    ready: "Date à laquelle la marchandise est prête",
    pickup: "Contact à l’enlèvement",
    delivery: "Contact à la livraison",
    name: "Nom",
    phone: "Téléphone",
    datePlaceholder: "jj/mm/aaaa",
    calendar: "Ouvrir le calendrier",
    send: "Envoyer les réponses",
    skip: "Passer",
    sent: "Merci. Votre dossier démarre avec ces réponses.",
  },
  unavailable: "Ce lien n’est plus valide.",
  unavailableHint: "Demandez-en un nouveau à votre contact.",
} as const;
