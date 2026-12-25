-- French names of the mail set-up, corrected (24/12/2026).
--
-- The team addresses (10724) and the lines a company sends from (10726) carry
-- their French beside their English, and Email Setup draws it as it is stored.
-- Three of them said « cotation » for a quotation, where the whole application
-- says « devis », and two said « courriel » where it says « e-mail », one with a
-- long dash in it. Only the exact old sentences are touched, so a text a company
-- changed keeps its own words. Safe to run twice: the second run matches nothing.

WITH reword(old_text, new_text) AS (
  VALUES
    ('Demandes de cotation, propositions et prospects.',
     'Demandes de devis, propositions et prospects.')
)
UPDATE mail_shared_catalogue c
   SET description_fr = w.new_text
  FROM reword w
 WHERE c.description_fr = w.old_text;

UPDATE mail_send_point
   SET label_fr = 'Devis envoyé'
 WHERE label_fr = 'Cotation envoyée';

WITH reword(old_text, new_text) AS (
  VALUES
    ('Une cotation envoyée à un prospect ou un client.',
     'Un devis envoyé à un prospect ou à un client.'),
    ('Le message que reçoit un visiteur du site avec la référence de sa demande de cotation.',
     'Le message que reçoit un visiteur du site avec la référence de sa demande de devis.'),
    ('Une notification de l''application envoyée aussi par courriel.',
     'Une notification de l''application, envoyée aussi par e-mail.'),
    ('Aucun code n''est envoyé par courriel aujourd''hui — la double authentification utilise une application. Réservé pour plus tard.',
     'Aucun code n''est envoyé par e-mail aujourd''hui : la double authentification utilise une application. Réservé pour plus tard.')
)
UPDATE mail_send_point p
   SET description_fr = w.new_text
  FROM reword w
 WHERE p.description_fr = w.old_text;

-- DOWN
-- The old sentences are only wording; to restore them, run the three UPDATEs above with old_text and
-- new_text swapped, and 'Cotation envoyée' for 'Devis envoyé'.
