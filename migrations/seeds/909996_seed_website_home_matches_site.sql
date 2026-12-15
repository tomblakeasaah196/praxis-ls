-- ============================================================================
-- TENANT SEED: 909996 the seeded Home page says what the site says.
-- Settings & Admin audit 15/12/2026, finding WP-03, owner decision D12.
--
-- 9086 seeded the home page's hero, its three steps and its closing call "as
-- the dictionary text, transcribed", so that publishing an unedited Home would
-- change nothing a visitor sees. The dictionary moved on and the seed did not:
-- the seeded hero said "Your cargo, tracked end to end" while the site says
-- "Freight that moves your business forward", the steps and the closing call
-- had drifted too, and the seed and the shipped hero lead both carried em
-- dashes. Publishing Home would have changed the live home page.
--
-- 9086 has run everywhere and cannot be edited (check-migration-idempotency),
-- so this rewrites its three blocks to the shipped text (public-web
-- src/lib/i18n-dict.ts: site.hero.*, site.how.*, site.quote.title / .sub /
-- .bandCta), with no dashes.
--
-- ONLY A BLOCK NOBODY HAS TOUCHED. Each UPDATE matches the block's content
-- against exactly what 9086 wrote (jsonb equality ignores layout), so a block
-- a person has edited is the company's own words and is left alone. 9086's
-- em dashes are spelled `<mdash>` and put back with chr(8212), so this file
-- carries none (check:dashes reads the website seeds). A fresh
-- organisation gets 9086's rows and this rewrite in the same run.
--
-- Runs in both schemas like every seed. Since tenant migration 15295 the
-- website lives in LIVE only, so on the sandbox pass of an existing tenant it
-- finds no home page and changes nothing.
--
-- Safe to run twice: the second run matches nothing.
-- ============================================================================

UPDATE site_block b
   SET content = $j$
   {
     "kicker": {"fr": "Logistique · Douane · Entreposage", "en": "Logistics · Customs · Warehousing"},
     "title":  {"fr": "Le fret qui fait avancer votre entreprise",
                "en": "Freight that moves your business forward"},
     "lead":   {"fr": "Logistique maritime, aérienne et terrestre dans la région OHADA/CEMAC : une équipe, une plateforme, une visibilité totale.",
                "en": "Sea, air and hinterland logistics across the OHADA/CEMAC region, with one team, one platform, and total visibility."},
     "cta":    {"label": {"fr": "Demander un devis", "en": "Request a quote"},
                "href": "/quote"}
   }
   $j$::jsonb
  FROM site_page p
 WHERE p.page_id = b.page_id
   AND p.key = 'home'
   AND b.type = 'hero'
   AND b.content = replace($j$
   {
     "kicker": {"fr": "Transit et logistique", "en": "Freight forwarding and logistics"},
     "title":  {"fr": "Votre marchandise, suivie de bout en bout",
                "en": "Your cargo, tracked end to end"},
     "lead":   {"fr": "Le transport, les formalités et les documents sur un seul dossier <mdash> et une page où vous voyez où en est votre expédition.",
                "en": "Transport, formalities and paperwork on one file <mdash> and a page where you can see where your shipment is."},
     "cta":    {"label": {"fr": "Demander un devis", "en": "Request a quote"},
                "href": "/quote"}
   }
   $j$, '<mdash>', chr(8212))::jsonb;

UPDATE site_block b
   SET content = $j$
   {
     "title": {"fr": "Ce que travailler avec nous veut dire", "en": "What working with us looks like"},
     "items": [
       {
         "title": {"fr": "Vous nous décrivez l’envoi", "en": "You send the shipment"},
         "text":  {"fr": "Une demande de devis ou un appel : origine, destination et ce que vous transportez.",
                   "en": "A quote request or a phone call, with the origin, the destination and what you are moving."}
       },
       {
         "title": {"fr": "Nous chiffrons et réservons", "en": "We price and book"},
         "text":  {"fr": "Routage, transporteur, traitement douanier et une proposition écrite à transmettre à qui doit l’approuver.",
                   "en": "Routing, carrier, customs treatment and a written proposal you can forward to whoever approves it."}
       },
       {
         "title": {"fr": "Vous suivez l’avancement", "en": "You watch it move"},
         "text":  {"fr": "Chaque étape sur une page de suivi, et chaque document dans votre portail, sans relance par courriel.",
                   "en": "Every stage on a tracking page, and every document in your portal. No chasing by email."}
       }
     ]
   }
   $j$::jsonb
  FROM site_page p
 WHERE p.page_id = b.page_id
   AND p.key = 'home'
   AND b.type = 'feature_list'
   AND b.content = replace($j$
   {
     "title": {"fr": "Comment cela se passe", "en": "What working with us looks like"},
     "items": [
       {
         "title": {"fr": "Vous nous décrivez l'expédition", "en": "You send us the shipment"},
         "text":  {"fr": "Une demande de devis ou un appel, avec l'origine, la destination et ce que vous déplacez.",
                   "en": "A quote request or a phone call, with the origin, the destination and what you are moving."}
       },
       {
         "title": {"fr": "Nous chiffrons et réservons", "en": "We price and book"},
         "text":  {"fr": "Itinéraire, transporteur, traitement douanier et une proposition écrite que vous pouvez transmettre à qui décide.",
                   "en": "Routing, carrier, customs treatment and a written proposal you can forward to whoever approves it."}
       },
       {
         "title": {"fr": "Vous suivez le mouvement", "en": "You watch it move"},
         "text":  {"fr": "Chaque étape sur une page de suivi, chaque document dans votre portail <mdash> sans relancer par courriel.",
                   "en": "Every stage on a tracking page, and every document in your portal <mdash> no chasing by email."}
       }
     ]
   }
   $j$, '<mdash>', chr(8212))::jsonb;

UPDATE site_block b
   SET content = $j$
   {
     "title": {"fr": "Demander un devis", "en": "Get a quote"},
     "text":  {"fr": "Décrivez votre expédition et nous revenons vers vous avec un prix.",
               "en": "Tell us about your shipment and we'll come back with a price."},
     "cta":   {"label": {"fr": "Demander un devis", "en": "Start a quote"},
               "href": "/quote"}
   }
   $j$::jsonb
  FROM site_page p
 WHERE p.page_id = b.page_id
   AND p.key = 'home'
   AND b.type = 'cta_band'
   AND b.content = $j$
   {
     "title": {"fr": "Demander un devis", "en": "Get a quote"},
     "text":  {"fr": "Décrivez-nous votre expédition et nous revenons vers vous avec un prix.",
               "en": "Tell us about your shipment and we will come back with a price."},
     "cta":   {"label": {"fr": "Commencer une demande", "en": "Start a quote"},
               "href": "/quote"}
   }
   $j$::jsonb;

-- ============================================================================
-- VERIFY
--   SELECT b.type, b.content->'title'->>'en'
--     FROM site_block b JOIN site_page p USING (page_id)
--    WHERE p.key = 'home' AND b.type IN ('hero', 'feature_list', 'cta_band');
--   -- hero: Freight that moves your business forward
--
-- DOWN
--   Nothing worth restoring: the old text had drifted from the site and
--   carried em dashes. To undo, set the three blocks back from 9086's file.
-- ============================================================================
