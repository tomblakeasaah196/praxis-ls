"use strict";
/**
 * The privacy policy's first draft, in English and French, written from the
 * companies the website publishes.
 *
 * ── A DRAFT, FOR A PERSON TO READ ──────────────────────────────────────────
 *
 * `site_brand.service.draftPrivacy` writes this into the DRAFT columns of the
 * `privacy-policy` document. Nothing here reaches the site until an editor has
 * read it and pressed Publish, which is the point: a privacy notice is a legal
 * statement by the tenant, and the product supplies the structure and the
 * facts it already holds (who the companies are, where they sit, how to reach
 * them), never the final word.
 *
 * ── NO ONE COUNTRY'S LAW (WS-06, 15/12/2026) ───────────────────────────────
 *
 * The first version wrote English and German with German law in it (the
 * Commercial Code, a German supervisory authority, GDPR articles), for every
 * tenant, on a product that serves a French-speaking corridor. It now drafts in
 * the site's two languages and states the legal bases in plain words. The one
 * rule it names is the OHADA accounting retention, which is the region's, not
 * one country's. A tenant whose companies answer to a particular statute adds
 * it by hand before publishing.
 *
 * ── WHAT IT STATES, AND WHY ONLY THAT ──────────────────────────────────────
 *
 * Only what the product itself does: the enquiry, message, quote, tracking,
 * portal and careers flows, the security check, the absence of advertising or
 * analytics cookies, the two pieces of browser storage the site uses. A tenant
 * that adds a tool the product does not ship adds its paragraph by hand.
 */

const { legalNameWithForm, phoneDisplay } = require("@praxis/shared/text/display");

const has = (v) => v !== null && v !== undefined && String(v).trim() !== "";

/** One company as the controller paragraph prints it. */
function controllerBlock(e, L) {
  const name = legalNameWithForm(e.legal_name, e.legal_form);
  const lines = [`**${name}**`, ...e.address_lines];
  const reps = e.representatives.map((r) => r.name).filter(has);
  if (reps.length) lines.push(`${L.represented}: ${reps.join(", ")}`);
  if (has(e.email)) lines.push(`${L.email}: ${e.email}`);
  if (has(e.phone)) lines.push(`${L.phone}: ${phoneDisplay(e.phone)}`);
  return lines.join("  \n");
}

const EN = {
  title: "Privacy Policy",
  summary: "Who is responsible for your personal data when you use this website, what we collect, why, for how long, and the rights you have.",
  represented: "Represented by",
  email: "Email",
  phone: "Phone",
  contactFallback: "the address above",
  body: (ctrl, contact) => `## Who Is Responsible

${ctrl.length > 1
    ? "The following companies are responsible for the personal data processed through this website, each for the enquiries and shipments it handles:"
    : "The following company is responsible for the personal data processed through this website:"}

${ctrl.join("\n\n")}

For any question about your data, write to ${contact}. Your message reaches the people who decide how your data is used.

## What We Collect, and Why

**Visiting the website.** Our servers record the address your device connects from, the page asked for, the time, and the browser it was asked by. We use these records to deliver the page, to keep the site secure and to investigate misuse, and we delete them once they are no longer needed for that purpose. We do this because we have a legitimate interest in a secure, working website.

**Messages and enquiries.** When you write to us through the contact form or the message button, we receive what you give us: your email address, your message, and anything else you choose to add, such as your name, company, telephone number and attached documents. We use it to answer you and, where you ask for it, to prepare an offer, and we keep a record of what was agreed. Your email address is kept in your browser for the length of your visit, so you do not have to type it twice; it is erased when you close the browser.

**Quote requests.** A quote request carries the details of your cargo, the places it moves between and how to reach you. We use them to price and plan the shipment you asked about.

**Tracking a shipment.** Tracking needs only the file reference. We do not ask who you are, and the reference is not linked to you on this website.

**The client portal.** If you have an account, we process your name, email address and the shipments and documents of the company you work for, to give you access to them under our contract with that company.

**Applying for a job.** An application carries what you send us, usually your name, contact details, career history and CV. We use it only to consider you for the position, or for future positions if you agree to that.

**The security check.** Our forms are protected against automated misuse by Cloudflare Turnstile, which assesses signals from your browser to tell a person from a program, without asking you to solve a puzzle. Cloudflare, Inc. processes these signals on our behalf, because we have a legitimate interest in forms that are not flooded with spam.

We use no advertising cookies, no analytics and no tracking across other websites. Apart from the email address mentioned above, the site keeps one setting in your browser: whether you chose the light or the dark display.

## Who Receives Your Data

Our own staff, as far as their work requires it. Service providers who host the website and handle our email, under contracts that bind them to our instructions. And, when you ask us to move goods, the carriers, customs authorities, port operators and agents who must have the data to move them, as far as the shipment needs it. We disclose data to public authorities only where the law obliges us to.

## Transfers to Other Countries

A shipment crosses borders, and your data travels with it: when you ask us to move goods, we pass the data the shipment needs to the carriers, agents and authorities in the countries it moves through, because that is necessary to carry out what you asked for. Wherever it is held, your data is protected by the law that applies there and by our own controls.

## How Long We Keep It

As long as we need it for the purpose it was collected for, and then no longer. Enquiries that lead to no business are deleted once they are no longer needed to answer you. Records of shipments, offers, invoices and correspondence are kept for the periods commercial and tax law require, which is ten years under the OHADA Uniform Act on accounting. Applications are deleted six months after the position is filled, unless you have agreed that we keep yours for longer.

## Your Rights

You may ask us at any time what data we hold about you and receive a copy of it; have it corrected; have it erased or its use restricted; and object to its use where we rely on our legitimate interest. Where you gave consent, you may withdraw it at any time, without affecting what was done before. Write to ${contact}.

You may also complain to the authority responsible for the protection of personal data in the country where you live or work, or where our company is established.

## Changes to This Policy

We update this policy when what we do with data changes. The version and date at the top tell you which one you are reading.
`,
};

const FR = {
  title: "Politique de confidentialité",
  summary: "Qui est responsable de vos données personnelles lorsque vous utilisez ce site, ce que nous collectons, pourquoi, pendant combien de temps, et vos droits.",
  represented: "Représentée par",
  email: "E-mail",
  phone: "Téléphone",
  contactFallback: "l'adresse ci-dessus",
  body: (ctrl, contact) => `## Qui est responsable

${ctrl.length > 1
    ? "Les sociétés suivantes sont responsables des données personnelles traitées par ce site, chacune pour les demandes et les expéditions qu'elle traite :"
    : "La société suivante est responsable des données personnelles traitées par ce site :"}

${ctrl.join("\n\n")}

Pour toute question sur vos données, écrivez à ${contact}. Votre message parvient aux personnes qui décident de l'usage de vos données.

## Ce que nous collectons, et pourquoi

**La visite du site.** Nos serveurs enregistrent l'adresse depuis laquelle votre appareil se connecte, la page demandée, l'heure et le navigateur utilisé. Nous utilisons ces enregistrements pour afficher la page, protéger le site et enquêter sur les abus, et nous les supprimons dès qu'ils ne sont plus nécessaires à cette fin. Nous le faisons parce que nous avons un intérêt légitime à un site sûr et qui fonctionne.

**Les messages et les demandes.** Lorsque vous nous écrivez par le formulaire de contact ou le bouton de message, nous recevons ce que vous nous donnez : votre adresse e-mail, votre message et tout ce que vous choisissez d'ajouter, comme votre nom, votre société, votre numéro de téléphone et des documents joints. Nous les utilisons pour vous répondre et, si vous le demandez, pour préparer une offre, et nous gardons une trace de ce qui a été convenu. Votre adresse e-mail est conservée dans votre navigateur pendant votre visite, pour que vous n'ayez pas à la saisir deux fois ; elle est effacée lorsque vous fermez le navigateur.

**Les demandes de devis.** Une demande de devis contient les informations sur votre marchandise, les lieux entre lesquels elle circule et la façon de vous joindre. Nous les utilisons pour chiffrer et organiser l'expédition demandée.

**Le suivi d'une expédition.** Le suivi ne demande que la référence du dossier. Nous ne vous demandons pas qui vous êtes, et la référence n'est pas liée à votre personne sur ce site.

**Le portail client.** Si vous avez un compte, nous traitons votre nom, votre adresse e-mail ainsi que les expéditions et les documents de la société pour laquelle vous travaillez, afin de vous y donner accès dans le cadre de notre contrat avec cette société.

**Les candidatures.** Une candidature contient ce que vous nous envoyez, en général votre nom, vos coordonnées, votre parcours et votre CV. Nous l'utilisons uniquement pour examiner votre candidature au poste, ou à de futurs postes si vous l'acceptez.

**La vérification de sécurité.** Nos formulaires sont protégés contre les abus automatisés par Cloudflare Turnstile, qui analyse des signaux de votre navigateur pour distinguer une personne d'un programme, sans vous demander de résoudre une énigme. Cloudflare, Inc. traite ces signaux pour notre compte, parce que nous avons un intérêt légitime à des formulaires qui ne sont pas submergés de spam.

Nous n'utilisons aucun cookie publicitaire, aucun outil de mesure d'audience et aucun suivi sur d'autres sites. En dehors de l'adresse e-mail mentionnée plus haut, le site conserve un seul réglage dans votre navigateur : l'affichage clair ou sombre que vous avez choisi.

## Qui reçoit vos données

Notre propre personnel, dans la mesure où son travail l'exige. Les prestataires qui hébergent le site et gèrent nos e-mails, sous des contrats qui les obligent à suivre nos instructions. Et, lorsque vous nous demandez de transporter des marchandises, les transporteurs, les autorités douanières, les opérateurs portuaires et les agents qui ont besoin des données pour les acheminer, dans la mesure où l'expédition l'exige. Nous ne communiquons des données aux autorités publiques que lorsque la loi nous y oblige.

## Transferts vers d'autres pays

Une expédition franchit des frontières, et vos données voyagent avec elle : lorsque vous nous demandez de transporter des marchandises, nous transmettons les données nécessaires aux transporteurs, agents et autorités des pays traversés, parce que c'est nécessaire pour exécuter ce que vous avez demandé. Où qu'elles soient conservées, vos données sont protégées par la loi qui s'y applique et par nos propres contrôles.

## Combien de temps nous les conservons

Aussi longtemps que nécessaire pour la finalité de leur collecte, et pas plus. Les demandes qui n'aboutissent à aucune affaire sont supprimées dès qu'elles ne sont plus nécessaires pour vous répondre. Les pièces relatives aux expéditions, offres, factures et correspondances sont conservées pendant les durées exigées par le droit commercial et fiscal, soit dix ans selon l'Acte uniforme OHADA relatif au droit comptable. Les candidatures sont supprimées six mois après que le poste a été pourvu, sauf si vous avez accepté que nous conservions la vôtre plus longtemps.

## Vos droits

Vous pouvez à tout moment nous demander quelles données nous détenons sur vous et en recevoir une copie ; les faire rectifier ; les faire effacer ou en limiter l'usage ; et vous opposer à leur usage lorsque nous nous fondons sur notre intérêt légitime. Lorsque vous avez donné votre consentement, vous pouvez le retirer à tout moment, sans effet sur ce qui a été fait auparavant. Écrivez à ${contact}.

Vous pouvez aussi adresser une réclamation à l'autorité chargée de la protection des données personnelles du pays où vous vivez ou travaillez, ou de celui où notre société est établie.

## Modifications de cette politique

Nous mettons cette politique à jour lorsque l'usage que nous faisons des données change. La version et la date en haut de page indiquent celle que vous lisez.
`,
};

/**
 * @param {Array} legal  `site_brand.service.publicLegal()` output
 * @returns {{en: {title, summary, body}, fr: {title, summary, body}}}
 */
function draft(legal) {
  const email = legal.map((e) => e.email).find(has);
  const out = {};
  for (const [lang, L] of [["en", EN], ["fr", FR]]) {
    const contact = email || L.contactFallback;
    out[lang] = {
      title: L.title,
      summary: L.summary,
      body: L.body(legal.map((e) => controllerBlock(e, L)), contact),
    };
  }
  return out;
}

module.exports = { draft };
