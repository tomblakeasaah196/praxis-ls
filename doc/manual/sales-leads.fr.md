---
title: Ventes et CRM · Prospects
summary: Suivre chaque société de sa première demande jusqu'à l'affaire gagnée : le pipeline ouvert, la fiche de la société, sa prochaine étape, l'écrire, lui demander ses documents, faire chiffrer une demande par les opérations, puis chiffrer, faire approuver et envoyer le devis, et ce que rapportent vos devis.
---

**Leads** (« Prospects ») est l'endroit où une vente commence et se termine. Une société arrive, vous ouvrez sa
fiche, et tout ce que vous faites pour elle se fait depuis là : lui écrire, lui demander ses documents,
enregistrer la demande, la faire chiffrer par les opérations, chiffrer et envoyer le devis, puis en faire un client quand
l'affaire est gagnée. Les commerciaux y travaillent chaque jour ; les opérations ne voient que les prix qu'on
leur demande, dans **Costing Requests** (« Demandes de chiffrage »).

## Par où commencer aux ventes {#sales-begin}

Un commercial amène des sociétés, trouve ce que chacune veut faire transporter, obtient un prix et rapporte le oui du
client. Praxis garde tout cela sur une page par société.

### Les mots que vous rencontrerez {#sales-begin-words}

| Mot | Ce que cela signifie |
|---|---|
| Prospect, *lead* en anglais | Une société qui peut acheter chez vous. Leur liste est **Leads** (« Prospects ») |
| **Prospect** | Une société qui n'a pas encore acheté. Elle devient **Client** quand elle dit oui pour la première fois |
| Demande | Ce que la société veut faire transporter : quelles marchandises, d'où, jusqu'où |
| Chiffrage | Ce que le travail coûtera à votre propre entreprise. Les opérations le préparent |
| Devis | Le papier qui donne votre prix au client |
| Marge | Le prix moins le coût : ce que gagne votre entreprise |
| **Next Step** (« Prochaine étape ») | Ce que quelqu'un doit faire ensuite pour la société, avec une date |
| Incoterm | Le terme de commerce qui dit qui paie quelle partie du transport, par exemple FOB ou CIF. Demandez au client lequel est sur son contrat |
| HT et TTC | Le prix avant la TVA, et le prix avec la TVA |

### Ce que vous faites chaque jour {#sales-begin-day}

1. Ouvrez [Sales & CRM · Leads](/sales/leads). Appuyez sur **Overdue** (« En retard »), puis sur **Due Today** (« Pour
   aujourd'hui »). Ouvrez chaque société et faites sa **Next Step** ([Faire la prochaine étape](#sales-lead-step)).
2. Appuyez sur **All** (« Tous »). Une société marquée **No Owner Yet** (« Pas encore de responsable ») n'est à
   personne : [prenez-la](#sales-leads-take).
3. Ouvrez [Demandes de contact](/sales/enquiries) et répondez aux nouveaux messages
   ([Répondre à un message](#sw-enquiry-reply)).
4. Ouvrez [Sales & CRM · Quotations](/sales/quotations) et appuyez sur **Draft** (« Brouillon »). Un devis qui y porte un
   numéro est approuvé et attend que vous l'envoyiez. Un devis sans numéro n'est pas encore approuvé.
5. Appuyez sur **Sent** (« Envoyé »). Appelez les clients qui n'ont pas répondu, en commençant par la date **Valid Until**
   (« Valable jusqu'au ») la plus proche.

Appuyez sur la cloche en haut de l'écran pour lire vos alertes. Vous en recevez une quand un chiffrage est prêt, quand un
devis est approuvé ou refusé, et quand un client répond.

### Du premier appel au oui du client {#sales-begin-path}

| Étape | Qui la fait | Où |
|---|---|---|
| 1. Noter la société | Les ventes | [Saisir un prospect](#sales-leads-capture) |
| 2. Noter ce qu'elle veut faire transporter | Les ventes | [Enregistrer une demande](#sales-lead-request) |
| 3. Demander ses documents | Les ventes | [Demander des documents](#sales-lead-documents) |
| 4. Demander ce que coûte le travail | Les ventes | [Demander un chiffrage](#sales-lead-costing) |
| 5. Calculer le coût | Les opérations | [Chiffrer une demande](#sales-costing-price) |
| 6. Approuver le coût | Le DG dans une nouvelle entreprise | [Control · Approvals](/control/approvals) |
| 7. Faire le devis et fixer le prix | Les ventes | [Créer le devis](#sales-lead-quote) |
| 8. Approuver le devis | Le DG dans une nouvelle entreprise | [Control · Approvals](/control/approvals) |
| 9. L'envoyer | Les ventes | [Envoyer le devis](#sales-quotations-send) |
| 10. Dire oui ou non | Le client, en ligne | [Ce que voit le client](#sales-quotations-client) |
| 11. Faire le travail | Les opérations, sur le dossier qui s'ouvre tout seul | [Operations · Files](/operations/files) |

### Qui voit les coûts et les marges {#sales-begin-money}

- Le client ne voit que vos prix. Aucun coût, aucune marge et aucune note du chiffrage n'est sur le devis, son PDF, son
  e-mail ou sa page web.
- Toute personne qui peut ouvrir un devis y voit le coût et la marge. Dans une nouvelle entreprise : les ventes, la
  direction, les Finances, le DG et le super administrateur.
- L'onglet **Margins** (« Marges »), ainsi que le coût et la marge dans la liste des devis, sont pour les rôles qui voient
  les marges. Dans une nouvelle entreprise, les ventes ne les voient pas.

## Prospects {#sales-leads screen=/sales/leads}

Le pipeline ouvert : chaque prospect, et chaque client avec une affaire en cours. Un client sans rien en
cours quitte la liste mais reste dans Master Data ; une nouvelle demande le fait revenir.

![La liste Leads](shot:sales-leads)

| Élément | Ce qu'il signifie |
|---|---|
| **All** (« Tous ») | Toutes les sociétés du pipeline. La liste s'ouvre toujours ici. |
| **Mine** (« Les miens ») | Seulement les sociétés dont vous êtes responsable. |
| **Prospects** | Les sociétés qui ne sont pas encore clientes. |
| **Clients** | Les clients avec une demande ou une prochaine étape en cours. |
| **More Views** (« Autres vues ») | **Archived** (« Archivé »), les sociétés que vous avez clôturées, et **All Clients** (« Tous les clients »), qui ouvre la liste de tous les clients dans Master Data. |
| **Due Today** (« Pour aujourd'hui ») et **Overdue** (« En retard ») | Les sociétés dont la prochaine étape est due aujourd'hui, ou en retard. |
| **Open Value** (« Valeur en cours ») | Ce que valent les demandes en cours, si votre rôle peut voir les montants. |
| **List** (« Liste ») et **Board** (« Tableau ») | Les mêmes sociétés en lignes, ou en colonnes selon leur avancement. |
| **Sort by** (« Trier par ») | L'ordre de la liste. Elle s'ouvre avec la prochaine étape la plus proche en premier. |
| Le bouton en forme de roue, **Task Settings** (« Réglages des tâches ») | À qui un nouveau prospect est envoyé, et son degré d'urgence ([Choisir de qui viennent les tâches automatiques](#ws-tasks-settings)). Affiché aux personnes qui peuvent approuver dans My Workspace. |

Chaque ligne montre le nom de la société, s'il s'agit d'un **Prospect** ou d'un **Client**, et sa prochaine
étape avec sa date. Une société marquée **No next step** (« Pas de prochaine étape ») en a besoin : ouvrez-la
et fixez-en une.

### Prendre un nouveau prospect {#sales-leads-take needs="MOD-20 edit"}

Quand quelqu'un demande un devis sur votre site, dans le portail client ou par e-mail, la société rejoint la
liste avec **No Owner Yet** (« Pas encore de responsable »), et toutes les personnes qui travaillent sur les
prospects reçoivent aussitôt la tâche dans [Chat](#sc-chat-task). La première qui la prend devient responsable
du prospect.

1. Appuyez sur **Take It** (« Je m'en occupe ») sur le message dans Chat, ou ouvrez la société et appuyez sur
   **Take It** dans **Next Step** (« Prochaine étape »). **This lead is yours** (« Ce prospect est à vous »)
   s'affiche.
2. Répondez-lui : [écrivez à la société](#sales-lead-email), ou appelez et [notez-le](#sales-lead-log).

La tâche se ferme toute seule dès que vous avez répondu, avec une note qui dit comment et quand. Une relance
est fixée deux jours ouvrés plus tard ; appuyez sur **Change** (« Modifier ») dans **Next Step** pour choisir
un autre jour. Quand personne ne l'a prise dans les 4 heures ouvrées, tout le monde est prévenu une seconde
fois, et le dirigeant de votre entreprise aussi.

Une demande d'une société qui a déjà un responsable va à ce responsable seulement.

### Trouver une société {#sales-leads-find}

1. Ouvrez [Sales & CRM · Leads](/sales/leads).
2. Tapez dans **Search companies** (« Rechercher une société ») : une société, un contact, un numéro de
   téléphone ou la référence d'une demande.
3. Appuyez sur une ligne. La fiche de la société s'ouvre à côté de la liste.

### Saisir un prospect {#sales-leads-capture needs="MOD-20 create"}

1. Ouvrez [Sales & CRM · Leads](/sales/leads).
2. Tapez d'abord le nom de la société dans **Search companies** (« Rechercher une société ») : elle y est peut-être déjà.
3. Appuyez sur **Capture Lead** (« Saisir un prospect »).
4. Saisissez **Company or Person** (« Société ou personne ») et **Phone or Email** (« Téléphone ou e-mail »). Dans **What Do
   They Need?** (« De quoi ont-ils besoin ? »), choisissez le service si vous le connaissez.
5. Dans **Next Step** (« Prochaine étape »), écrivez ce que vous ferez ensuite, par exemple *Rappeler*, et choisissez le jour
   sous **Due** (« Échéance »).
6. Appuyez sur **More Details** (« Plus de détails ») pour ajouter **Contact Person** (« Personne à contacter »),
   **Address** (« Adresse ») et le reste. Vous pouvez aussi les ajouter plus tard.
7. Appuyez sur **Capture Lead** en bas. La fiche de la société s'ouvre. Elle est à vous, et rien n'est envoyé à la société.

Si **Already here** (« Déjà enregistrée ») s'affiche, Praxis connaît cette société. Appuyez sur **Open It** (« L'ouvrir ») et
travaillez sur celle-là.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| The pipeline is empty | Aucune société n'est ouverte dans cette vue. | Appuyez sur **Show All** (« Tout afficher »), ou sur **Capture Lead** pour en ajouter une. |
| No companies match | Rien ne correspond à ce que vous avez tapé. | Vérifiez l'orthographe, ou cherchez le contact ou le numéro de téléphone. |

## La fiche d'une société {#sales-lead-record screen=/sales/leads}

La fiche raconte toute l'histoire d'une société. Son nom et son statut sont en haut, avec deux boutons :
l'enveloppe, qui écrit un e-mail, et le bouton principal, la prochaine étape. Tout le reste de ce que vous
pouvez faire se trouve sous **Company Actions** (« Actions sur la société »), le bouton ⋯.

![La fiche d'une société](shot:sales-lead-record)

Le bouton principal propose toujours l'étape qui fait avancer la société :

| Où en est la société | Le bouton principal |
|---|---|
| Archivée | **Reopen** (« Rouvrir ») |
| Un prospect dont la demande est gagnée | **Make Client** (« Passer en client ») |
| Rien en cours | **New Request** (« Nouvelle demande ») |
| Une demande sans chiffrage demandé et sans devis | **Request Costing** (« Demander un chiffrage ») |
| Les opérations la chiffrent | **Log Activity** (« Noter une activité »), pour relancer la société pendant que vous attendez |
| Les opérations l'ont chiffrée | **Create Quotation** (« Créer le devis ») |
| Devis envoyé | **Log Activity**, pour relancer le devis |

Une étape que votre rôle ne peut pas faire est sautée : le bouton ne propose jamais ce qui vous est interdit.

Les six onglets :

| Onglet | Ce qu'il contient |
|---|---|
| **Activity** (« Activité ») | Chaque appel, note, réunion, e-mail, chiffrage et devis, du plus récent au plus ancien. |
| **Emails** (« E-mails ») | Tous les e-mails avec la société, dans n'importe laquelle de nos boîtes aux lettres. |
| **Requests** (« Demandes ») | Chaque demande, son étape, sa valeur et, une fois demandé, son **Costing** (« Chiffrage »). |
| **Quotations** (« Devis ») | Les devis envoyés à la société, si votre rôle peut les voir. |
| **Signatories** (« Signataires ») | Les personnes qui peuvent accepter un devis ou signer un document pour la société. |
| **Details** (« Détails ») | Le contact, l'adresse et le responsable de la société. |

### Faire la prochaine étape {#sales-lead-step needs="MOD-20 edit"}

Chaque société ouverte devrait avoir une **Next Step** (« Prochaine étape »), pour que personne ne soit oublié. Elle est en haut
de sa fiche, et aussi dans vos [tâches](#ws-tasks).

1. Faites ce qu'elle dit : appeler, écrire, rendre visite.
2. Appuyez sur **Done** (« Terminé »). Choisissez ce qui s'est passé, par exemple **Call** (« Appel »), et écrivez-le en une
   ligne.
3. Sous **What's Next?** (« Et ensuite ? »), écrivez la prochaine chose à faire et sa date. Appuyez sur **Save**
   (« Enregistrer »).

Pour la reporter à un autre jour, appuyez sur **Change** (« Modifier »). Quand il n'y en a pas, appuyez sur **Set Next Step**
(« Définir la prochaine étape »).

### Écrire à la société {#sales-lead-email needs="MOD-72 create"}

Un e-mail envoyé sort de votre entreprise et ne peut pas être repris. Relisez-le d'abord, et vérifiez l'adresse.

1. Ouvrez la fiche de la société.
2. Appuyez sur l'enveloppe à côté du bouton principal, ou sur l'adresse e-mail de la société.
3. L'objet commence par le numéro de la demande ouverte la plus récente de la société. Écrivez la suite, ou
   changez-le.
4. Rédigez, puis appuyez sur **Send** (« Envoyer »). L'e-mail et la réponse sont gardés dans les onglets **Emails** (« E-mails ») et
   **Activity** (« Activité ») de la société.

### Lire les e-mails de la société {#sales-lead-emails needs="MOD-20 view"}

1. Ouvrez la fiche de la société, puis son onglet **Emails** (« E-mails »).
2. Appuyez sur une conversation : qui a écrit, à qui, le texte et les fichiers, du plus récent au plus
   ancien. Vous pouvez la lire même si elle est dans une boîte aux lettres que vous n'avez pas.
3. Les images gardées sur un autre site web attendent que vous appuyiez sur **Show Images** (« Afficher les
   images »), comme dans la messagerie.
4. Pour répondre, appuyez sur **Open in Mail** (« Ouvrir dans la messagerie »). Sans cette boîte,
   l'onglet indique laquelle c'est, pour savoir à qui demander une réponse.
5. Pour ajouter un fichier à une demande, appuyez sur **File on** (« Classer sur ») à côté de lui. S'il y a
   plusieurs demandes, choisissez la bonne.

### Dire qui peut signer {#sales-lead-signatories needs="MOD-20 edit"}

Seules les personnes de cette liste peuvent accepter un devis ou signer un document en ligne pour la société.
Le code qui sert à signer est envoyé à leur propre adresse e-mail.

1. Ouvrez la fiche de la société, puis son onglet **Signatories** (« Signataires »).
2. Appuyez sur **+ Add** (« + Ajouter »). Sous **Copy From a Contact** (« Copier depuis un contact »), vous pouvez
   choisir un contact pour reprendre ses coordonnées.
3. Saisissez le **Full Name** (« Nom complet »), le **Role** (« Rôle ») et l'**Email** (« E-mail »), puis
   cochez sous **May Sign** (« Peut signer ») les documents que la personne peut signer.
4. Appuyez sur **Add Signatory** (« Ajouter un signataire »).

Pour modifier une personne, ouvrez les trois points à côté d'elle : **Edit** (« Modifier »), **Stop Signing**
(« Retirer le droit de signer ») ou **Remove** (« Retirer »). Ce qu'elle a signé reste signé. Quand la société
devient cliente, ses signataires la suivent.

### Demander des documents {#sales-lead-documents needs="MOD-72 create"}

Demandez à la société, en un seul e-mail, les documents dont sa fiche client aura besoin.

1. Ouvrez la fiche de la société et appuyez sur **Company Actions** (« Actions sur la société »).
2. Appuyez sur **Request Documents** (« Demander les documents »). ![La liste de Request Documents](shot:sales-lead-documents)
3. Cochez ce qu'il faut demander. Un document déjà **On File** (« Enregistré ») n'est pas coché.
4. Choisissez la **Language** (« Langue ») de l'e-mail : celle de la société est choisie pour vous. Elle
   n'est pas demandée quand votre entreprise écrit à ses clients dans une seule langue
   ([Document Templates](#set-templates)).
5. Appuyez sur **Write Email** (« Rédiger un e-mail »). L'e-mail s'ouvre avec la liste. Rien n'est encore
   parti.
6. Vérifiez l'adresse, la salutation et la liste, puis appuyez sur **Send** (« Envoyer »). La société le reçoit tout de
   suite.

Quand la société répond, ses pièces jointes attendent sur la demande : voir
[Classer la pièce jointe d'une réponse](#sales-lead-file-mail).

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| No document is set as required for clients yet. Set them in Master Data under Document Types. | Votre entreprise n'a pas indiqué quels documents un client doit fournir. | Demandez à la personne qui tient Master Data de les définir. |
| This company has no email yet: add the address in the email. | La fiche de la société n'a pas d'adresse e-mail. | Saisissez l'adresse dans l'e-mail avant de l'envoyer. |

### Classer la pièce jointe d'une réponse {#sales-lead-file-mail needs="MOD-20 edit"}

Le plus rapide est à côté du fichier lui-même, dans l'onglet [Emails](#sales-lead-emails) de la société.
Depuis la demande :

1. Ouvrez la fiche de la société, puis la demande dans son onglet **Requests** (« Demandes »).
2. Sous **From the Company's Mail** (« Depuis les e-mails de la société »), trouvez le fichier envoyé par la
   société.
3. Appuyez sur **File on Request** (« Classer sur la demande »). Le fichier rejoint les documents de la
   demande et reste dans la bibliothèque.

### Enregistrer une demande {#sales-lead-request needs="MOD-20 create"}

1. Ouvrez la fiche de la société.
2. Appuyez sur **New Request** (« Nouvelle demande »), le bouton principal quand rien n'est en cours, ou dans
   **Company Actions** (« Actions sur la société »).
3. Indiquez ce que la société veut faire transporter, le service et l'itinéraire, puis enregistrez.

Ajoutez ce que vous savez déjà de la marchandise : **Package Count** (« Nombre de colis »), **Volume (m³)**
et, pour le fret maritime, les **Containers** (« Conteneurs », une ligne par type de conteneur, par exemple
2 × 40' High Cube). Les opérations les voient, et **Suggest Charges** (« Suggérer des frais ») s'en sert pour
les frais comptés par conteneur. Une demande envoyée depuis votre site web ou le portail client apporte ses
colis : leur nombre, leurs dimensions et le volume qu'ils font.

Pour un service maritime, les deux extrémités de l'itinéraire sont des ports ; pour un service aérien, des
aéroports. Saisissez un nom, une ville, un pays ou un code, par exemple CMDLA, puis choisissez le port dans
la liste. S'il n'y figure pas, appuyez sur la ligne qui garde vos mots, **confirm it later** (« confirmer
plus tard ») : la demande est enregistrée avec ce que vous avez saisi. Tant qu'aucun service n'est choisi,
la liste propose les ports et les aéroports ensemble.

Pour ajouter un document remis par le client, ouvrez la demande dans l'onglet **Requests** (« Demandes ») et appuyez sur
**Attach a Document** (« Joindre un document ») : un PDF ou une image, 10 Mo au plus. Pour corriger la demande, appuyez-y sur
**Edit** (« Modifier »).

### Confirmer un port {#sales-lead-ports needs="MOD-20 edit"}

Un visiteur peut demander un port que la liste n'a pas trouvé. La demande garde ses mots, et sa carte dans
l'onglet **Requests** (« Demandes ») indique **Port to Confirm** (« Port à confirmer »), ou **Airport to
Confirm** (« Aéroport à confirmer ») pour un service aérien.

1. Ouvrez la fiche de la société, puis la demande dans l'onglet **Requests**.
2. Sous **Port to Confirm**, lisez ce qu'indique la demande.
3. Cherchez le port et choisissez-le. S'il n'est pas dans la liste, appuyez sur **Search worldwide for** suivi
   de son nom (« Chercher … dans le monde entier »), ou ajoutez-le à la main si votre rôle permet d'ajouter des lieux.

La demande, son devis et son dossier d'opérations utilisent alors ce port, et l'avis disparaît.

### Demander un chiffrage {#sales-lead-costing needs="MOD-20 edit"}

Les opérations chiffrent la demande dans l'éditeur de chiffrage et vous la renvoient. Aucun dossier
d'opérations n'est ouvert pour la chiffrer.

1. Ouvrez la fiche de la société.
2. Appuyez sur **Request Costing** (« Demander un chiffrage »). ![Le formulaire Request Costing](shot:sales-lead-costing)
3. Choisissez la **Request** (« Demande ») si la société en a plusieurs en cours.
4. Vérifiez **Needed By** (« Pour le ») : deux jours ouvrés à partir d'aujourd'hui sont choisis pour vous.
5. Laissez **Send To** (« Envoyer à ») sur **Operations** (« Opérations ») pour que toute personne qui chiffre
   puisse la prendre, ou choisissez une personne. Quand personne dans l'équipe des opérations ne peut encore
   chiffrer, le formulaire le dit en haut et vous choisissez la personne.
6. Ajoutez des collègues dans **Also Tell** (« Informer aussi ») : ils sont avertis maintenant, puis quand
   le chiffrage est prêt.
7. Vérifiez les **File Details** (« Détails du dossier »). Ils s'ouvrent remplis depuis la demande : le
   poids, les colis, le volume, la marchandise et les lieux. Complétez ce qui est encore vide ; les champs
   obligatoires sont marqués. Rien de ce qui n'existe qu'une fois l'expédition en cours (les dates
   d'arrivée, le connaissement, le navire) n'est demandé ici. Ce que vous complétez ou corrigez est aussi
   gardé sur la demande : vous ne le saisissez jamais deux fois.
8. Appuyez sur **Send to Operations** (« Envoyer aux opérations »). La demande affiche **Costing** (« Chiffrage »)
   avec sa date limite, et l'**Activity** (« Activité ») de la société affiche **Costing requested**
   (« Chiffrage demandé »).

Ceux qui doivent la chiffrer et tous les collègues sous **Also Tell** reçoivent une notification et un
message de votre part dans Smart Comms (« Communications »), avec la demande, la société, la date attendue, votre note et un
lien. En TEST, seule la notification part : les messages sont toujours réels.

La **Next Step** (« Prochaine étape ») de la société avance seule : relancer le chiffrage pendant que les
opérations chiffrent, envoyer le devis quand il est prêt, puis relancer le devis une fois envoyé. Vous
pouvez toujours la changer à la main. Les étapes que Praxis écrit lui-même se lisent dans votre langue de
travail. Une étape saisie par une personne reste telle qu'elle a été saisie.

L'étape de la demande suit aussi le travail : **Contacted** (« Contacté ») dès qu'un chiffrage est demandé,
**Quoted** (« Chiffrée ») dès que le devis est envoyé, **Won** (« Gagné ») dès que le client l'accepte. Elle
ne recule jamais seule.

Le prix vous parvient dès que le chiffrage est approuvé. Toutes les personnes concernées sont averties de la
même façon, l'**Activity** affiche **Costing ready** (« Chiffrage prêt ») et le bouton principal devient
**Create Quotation** (« Créer le devis »). Si le chiffrage est modifié puis approuvé de nouveau plus tard, vous
êtes averti encore une fois : vérifiez le devis qui en est tiré.

Un approbateur peut d'abord renvoyer le prix aux opérations. La demande affiche alors **Sent Back**
(« Renvoyé ») à côté de **Costing** (« Chiffrage »), avec la personne qui l'a renvoyé, la date et le motif :
les opérations le corrigent, et vous n'avez rien à redemander.

Pour retirer la demande pendant qu'elle est en chiffrage, ouvrez-la et appuyez sur
**Withdraw Costing Request** (« Retirer la demande de chiffrage »). Les opérations sont prévenues d'arrêter.
Ce qui est déjà chiffré est conservé, et vous pouvez refaire la demande.

### Relancer ceux qui chiffrent {#sales-lead-remind needs="MOD-20 edit"}

1. Ouvrez la fiche de la société, sur son onglet **Activity** (« Activité »).
2. Sous **Costing requested** (« Chiffrage demandé »), lisez qui a demandé, qui a été averti et quand.
   **Not reached** (« Non joints ») nomme les personnes que ni la notification ni le message n'ont atteintes.
3. Appuyez sur **Remind** (« Relancer »). Ceux qui doivent la chiffrer reçoivent une nouvelle notification et
   un message de votre part. Si personne ne l'a prise, toute l'équipe des opérations les reçoit.

La ligne indique ensuite quand la relance a servi et par qui. Une seule relance part toutes les quatre
heures pour une demande, qui que ce soit qui l'envoie : **Remind** attend jusque-là. Le bouton disparaît
quand le chiffrage est prêt ou retiré.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| Fill in the marked fields. | Un élément dont les opérations ont besoin est vide. Le formulaire vous amène au premier, et chacun dit ce qu'il attend. | Remplissez-les, puis appuyez de nouveau sur **Send to Operations**. |
| Nobody on the Operations team can price costings yet. | Aucun rôle ne permet de chiffrer, donc une demande envoyée à l'équipe n'arriverait à personne. | Choisissez une personne sous **Send To**, ou demandez à l'une des personnes citées de donner ce droit à quelqu'un. |
| Choose the service on the request first: Operations price a service. | La demande n'a pas de service. | Ouvrez la demande, choisissez le service, puis redemandez. |
| A costing is already asked for on this request. | Les opérations ont déjà cette demande. | Attendez-la, ou ouvrez-la depuis le **Costing** de la demande. |
| A costing is already asked for on this request. An approver sent it back, and Operations are correcting it. | Le prix n'a pas été approuvé, et les opérations le modifient. | Attendez-le : il vous parvient dès qu'il est approuvé. |
| This person cannot price costings. Pick someone who can, or send it to Operations as a team. | La personne choisie ne peut pas chiffrer. | Choisissez quelqu'un d'autre, ou laissez-la aux **Operations**. |
| A reminder was sent on 23/12/2026 10:00. You can send another from 23/12/2026 14:00. | Quelqu'un les a déjà relancés dans les quatre dernières heures. | Attendez l'heure indiquée, ou appelez-les. |
| The reminder reached nobody. Tell them yourself, or try again in a moment. | Ni la notification ni le message ne sont arrivés. | Appelez-les, ou appuyez de nouveau sur **Remind**. |
| Nobody can price this request yet, so there is nobody to remind. | Personne ne l'a prise, et personne dans l'équipe des opérations ne peut chiffrer. | Demandez aux opérations de la confier à quelqu'un dans **Costing Requests**. |

### Créer le devis {#sales-lead-quote needs="MOD-27 create"}

1. Ouvrez la fiche de la société. Le bouton principal indique **Create Quotation** (« Créer le devis ») dès que
   le chiffrage est approuvé.
2. Appuyez dessus. Le devis s'ouvre sur sa feuille de calcul avec les lignes du chiffrage, chacune à son
   coût, adressé à la société d'où vient la demande. Si le client vous écrit en français, le brouillon le
   signale : appuyez sur **Switch to French** (« Passer au français »), et ses lignes, ses conditions et sa
   page changent de langue. Un coût qui n'est facturé à personne est laissé de côté, et l'onglet **Margin**
   (« Marge ») le nomme.
3. Saisissez un prix pour chaque famille, faites approuver le devis, puis envoyez-le au client : voir
   [Devis](#sales-quotations).

Sans chiffrage, **New Quotation** (« Nouveau devis ») dans **Company Actions** (« Actions sur la société »)
commence un devis vide.

### Noter une activité {#sales-lead-log needs="MOD-20 edit"}

1. Ouvrez la fiche de la société.
2. Appuyez sur **Log Activity** (« Noter une activité ») : ce qui s'est passé (un appel, une visite, une note)
   et la prochaine étape avec sa date.
3. Enregistrez. La prochaine étape arrive dans votre **Today** (« Aujourd'hui ») de My Workspace.

Pour une simple note, écrivez-la en haut de l'**Activity** (« Activité ») de la société et appuyez sur **Add**
(« Ajouter »).

Le responsable de la société, la personne chargée de la prochaine étape et celles qui ont déjà écrit dans son
activité reçoivent une notification avec vos mots. Pour joindre un autre collègue, tapez `@` dans la note et
choisissez son nom : il reçoit aussi un e-mail. Il en va de même pour les notes d'une réunion, qui préviennent
la personne qui l'a organisée et les collègues invités.

### Planifier une réunion {#sales-lead-meeting needs="MOD-21 create"}

1. Ouvrez la fiche de la société, appuyez sur **Company Actions** (« Actions sur la société »), puis sur **Schedule Meeting**
   (« Planifier une réunion »).
2. Vérifiez **Subject** (« Objet »), choisissez **When** (« Date ») et **Duration** (« Durée »), et saisissez **Location**
   (« Localisation »).
3. Sous **Attendees** (« Participants »), ajoutez les collègues qui viennent avec vous. La société elle-même n'est pas
   invitée : appelez-la ou écrivez-lui.
4. Appuyez sur **Schedule Meeting**. La réunion est dans l'onglet **Activity** (« Activité ») de la société.

Après la réunion, ouvrez-la à cet endroit. Écrivez ce qui s'est dit sous **Notes and Minutes** (« Notes et compte rendu »), et
appuyez sur **Add Note** (« Ajouter une note »). **Client Discovery** (« Découverte client ») contient une liste de questions à
poser à un nouveau client, chacune avec la place pour la réponse.

### Quand un client refuse {#sales-lead-refused needs="MOD-20 edit"}

Un client peut refuser un devis en ligne. Une personne qui peut approuver les devis peut aussi le noter pour
lui, avec **Record Decline** (« Enregistrer le refus ») sur le devis. Dans les deux cas, aussitôt :

- La **Next Step** (« Prochaine étape ») de la société est alors de donner suite à ce refus, avec la
  raison donnée par le client. Elle est à faire dans la journée de travail qui suit.
- La demande reste à **Quoted** (« Chiffrée »), car un prix refusé est souvent le début du suivant.

Envoyez un nouveau devis pour la demande, et la prochaine étape redevient la relance du devis. Quand
l'affaire est vraiment terminée, ouvrez la demande dans l'onglet **Requests** (« Demandes »), choisissez **Lost** (« Perdu »),
dites pourquoi, et appuyez sur **Mark Lost** (« Marquer perdue »). Une demande perdue ne se rouvre pas : pour recommencer,
enregistrez-en une nouvelle. Si la
prochaine étape de la société portait sur cette demande, elle disparaît aussi : la suivante est de
traiter une autre demande ouverte ou, pour un prospect qui n'a plus rien d'ouvert, de décider de la suite.

### Quand une demande est gagnée {#sales-lead-won needs="MOD-20 edit"}

Un client qui accepte un devis en ligne gagne la demande.
[Une acceptation que vous enregistrez pour lui](#sales-quotations-answer) aussi, tout comme **Mark Won**
(« Marquer gagnée ») sur la demande, pour ceux qui peuvent approuver. Dans tous les cas, aussitôt :

- La société devient client. S'il manque à sa fiche des champs exigés par votre société, comme le NIU,
  le RCCM ou le téléphone, elle est enregistrée en **Draft** (« Brouillon »), et la finance reçoit une
  notification qui dit ce qui manque avant la première facture. Le responsable de la demande lit à qui
  cela a été demandé.
- Son dossier d'opérations s'ouvre avec ce que dit la demande : itinéraire, marchandise, poids, colis,
  conteneurs. Une adresse saisie par le client reste telle qu'il l'a écrite. Les opérations sont prévenues
  de ce qui reste à remplir et de l'adresse à situer sur la carte.
- Le chiffrage passe sur ce dossier : personne ne chiffre deux fois. Ce que le client a dit en
  acceptant y est aussi : quand la marchandise est prête, qui appeler à l'enlèvement et à la livraison.

Si une demande gagnée n'a pas encore de dossier d'opérations, elle le dit. Appuyez sur **Open File**
(« Ouvrir le dossier ») sur la demande.

### Passer en client {#sales-lead-client needs="MOD-20 edit, MOD-03 create"}

Quand la demande d'un prospect est gagnée, le bouton principal indique **Make Client** (« Passer en client »).

1. Appuyez sur **Make Client**.
2. Remplissez les champs client dont Master Data a besoin, puis enregistrez. La société devient un
   **Client**.

### Archiver ou rouvrir {#sales-lead-archive needs="MOD-20 approve"}

1. Appuyez sur **Company Actions** (« Actions sur la société »), puis sur **Archive** (« Archiver »), et dites
   pourquoi. La société quitte le pipeline ; vous la retrouvez sous **More Views** (« Autres vues »),
   **Archived** (« Archivé »).
2. {needs="MOD-20 edit"} Pour la faire revenir, ouvrez-la et appuyez sur **Reopen** (« Rouvrir »).

#### Voir aussi

- [Devis](#sales-quotations)
- [Marges](#sales-margins)
- [Demandes de chiffrage](#sales-costing-requests)

## Devis {#sales-quotations screen=/sales/quotations}

Un devis, c'est une feuille de calcul et un document. Vous le chiffrez par famille ou par ligne en voyant la marge à
mesure que vous saisissez, il est approuvé, puis il part chez le client avec un lien auquel il répond. Une
ligne en haut montre où il en est : **Prepare** (« Préparer »), **Approve** (« Approuver »), **Send**
(« Envoyer »), **Client's Answer** (« Réponse du client »), **Accepted** (« Accepté »).

![La feuille de calcul d'un devis](shot:sales-quotation-worksheet)

| Onglet | Ce qu'il montre |
|---|---|
| **Worksheet** (« Feuille de calcul ») | Une ligne pour chaque famille avec sa quantité, son coût, son prix, sa TVA et sa marge, ou toutes les lignes : choisissez **By Family** (« Par famille ») ou **By Line** (« Par ligne »). Les totaux sont dessous : **Cost** (« Coût »), **Price (HT)** (« Prix (HT) »), **Margin** (« Marge »), **Margin %**, **VAT** (« TVA ») et **Total (TTC)**. |
| **Margin** (« Marge ») | La marge du devis entier et de chaque famille, dans un tableau et en barres qui bougent dès que vous changez un prix. Les coûts comptés dans le chiffrage et non facturés au client y sont nommés, et ils diminuent la marge. |
| **Preview** (« Aperçu ») | Les pages que reçoit le client, telles qu'elles s'impriment, dans la langue du devis. Il montre vos modifications avant l'enregistrement, et dit qu'elles ne sont pas encore enregistrées. |

La liste des devis montre pour chacun sa société, sa demande, son total et son statut. **Draft**
(« Brouillon ») tient lieu de numéro tant qu'il n'est pas approuvé : c'est à ce moment qu'il en reçoit un. Si
votre rôle voit les marges, elle montre aussi **Cost** (« Coût »), **Margin** (« Marge ») et **Margin %** sur chaque ligne, et leurs
totaux au-dessus de la liste. Les totaux suivent la recherche et le statut choisis, une devise à la fois.

### Chiffrer la feuille de calcul {#sales-quotations-price needs="MOD-27 edit"}

1. Ouvrez le devis. Les lignes venues d'un chiffrage arrivent à leur coût : rien n'est majoré à votre place.
2. Choisissez **By Family** (« Par famille ») ou **By Line** (« Par ligne »). La feuille s'ouvre comme vous
   l'avez laissée, sur n'importe quel ordinateur.
   - **By Family** : sur la ligne de la famille, saisissez la quantité sous **Qty** (« Qté »), puis le
     **Unit Price** (« Prix unitaire ») ou le **Price** (« Prix ») entier. L'autre suit. Appuyez sur son nom
     pour voir ses lignes.
   - **By Line** : saisissez chaque **Unit Price**. La case sous **VAT** (« TVA ») dit si la ligne porte la
     TVA.

   Les marges changent pendant la saisie, et une marge négative prend la couleur d'alerte. Une ligne sans coût
   compte comme ne coûtant rien. Ce que vous payez pour le client n'a pas de prix à saisir : il est facturé à
   son coût unitaire plus la **Supplier VAT** (« TVA fournisseur »). Le ⓘ à côté de son prix le dit.
3. Pour le reste d'une ligne, appuyez sur ses **Details** (« Détails ») : un autre taux de TVA, sa famille,
   ce qu'elle est, le coût venu du chiffrage, et **Remove** (« Retirer »). Sur un téléphone, le coût de chaque
   ligne s'y trouve.
4. Choisissez comment chaque famille s'imprime, sous **Prints As** (« Impression ») :

   | Choix | Ce que voit le client |
   |---|---|
   | **Show Lines** (« Afficher les lignes ») | Chaque ligne, avec sa quantité, son prix unitaire et son montant. |
   | **One Total** (« Un total ») | La famille sur une ligne avec son total. C'est le choix par défaut. |
   | **One Price** (« Un prix ») | La famille sur une ligne, au prix que vous avez saisi pour elle. |

   **Print All Families As** (« Imprimer toutes les familles en »), au-dessus, applique un même choix à toutes
   les familles. Les flèches à côté d'une famille la montent ou la descendent.
5. Appuyez sur **Preview** (« Aperçu ») pour voir les pages, enregistrées ou non. Appuyez ensuite sur
   **Save Worksheet** (« Enregistrer la feuille de calcul »), ou sur **Send for Approval** (« Envoyer pour
   approbation »), qui enregistre d'abord. Si vous partez avec des lignes non enregistrées, Praxis demande
   d'abord.

Un prix saisi sur une famille est conservé au franc près. Il est réparti sur les prestations de la famille selon ce
que chacune coûte, et ne touche jamais ce que vous payez pour le client. Ajoutez une ligne, retirez-en une ou
changez un coût : la famille reste à votre prix. Choisissez de nouveau **Show Lines** ou **One Total**, et chaque
ligne garde sa part comme prix.

Une nouvelle version garde les prix saisis pour ses familles. **Import From Costing** (« Importer depuis un
chiffrage ») les garde pour les familles présentes dans le chiffrage, et nomme ceux qu'il efface avant l'import.
Changer la **Currency** (« Devise ») ne convertit rien : chaque montant reste tel que vous l'avez saisi.

Dans une autre devise que le franc, une ligne sous les totaux dit ce que vaut une unité en francs aujourd'hui. Le
taux est fixé quand le devis est approuvé : il s'imprime sous le total, et la facture, établie en francs, l'utilise.

Chaque ligne commence avec sa propre TVA, telle que le catalogue des frais la définit pour ce frais. Sur le
devis, la TVA est un montant sur chaque ligne, et le taux est écrit une seule fois, à côté du total. Un débours
affiche 0 : il est facturé au montant que vous payez, TVA du fournisseur comprise. Une famille qui réunit vos
honoraires et des sommes payées pour le client reste une seule ligne. Le total montre ensuite vos prestations,
leur TVA et ce que vous payez pour le client, chacun sur sa ligne. La facture s'imprime de la même façon.

Pour vendre une prestation sans TVA, décochez sa **VAT**, puis écrivez le **Reason for No VAT** (« Motif de
l'absence de TVA ») sous la ligne, en 10 caractères au moins. Quand plusieurs lignes d'une famille ont le même
motif, il est écrit une seule fois, sous la famille. L'approbateur du devis le lit. Il n'est pas imprimé pour le client. Aucun motif n'est demandé quand le frais lui-même
se vend à 0 %, ni quand votre société ne facture pas de TVA.

Sous la feuille, **Notes From the Costing** (« Notes du chiffrage ») montre ce que les opérations ont écrit sur
le chiffrage. Ces notes portent la mention **Internal** (« Interne ») et ne sont jamais imprimées ; appuyez sur
**Copy** (« Copier ») pour en reprendre les mots.

**Notes** et **Terms** (« Conditions ») s'impriment sur le devis tels que vous les saisissez.
Commencez une ligne par un tiret pour une puce, ou par 1. pour une liste numérotée ; décalez-la de deux
espaces pour l'imbriquer. **Terms** reprend vos conditions standard dans la langue du devis. **Payment Days**
(« Délai de paiement (jours) ») reprend les conditions du client.

**EN** et **FR**, en haut, fixent la langue dans laquelle le devis s'imprime. La langue ne change plus tant que le
devis est en attente d'approbation, ni une fois qu'il est envoyé : le ⓘ à côté du bouton dit pourquoi. Le bouton
n'apparaît pas quand les devis de votre entreprise sont dans une seule langue ([Document Templates](#set-templates)).

### Faire approuver {#sales-quotations-approve needs="MOD-27 edit"}

Chaque devis est approuvé avant de partir chez le client, par la chaîne **Quotation** (« Devis ») dans
[Approvals](/control/approvals) (« Approbations »). Dans une nouvelle entreprise, c'est le DG qui
l'approuve. Un administrateur peut choisir quelqu'un d'autre dans [Circuits d'approbation](#ctl-chains).

1. Appuyez sur **Send for Approval** (« Envoyer pour approbation »), puis confirmez. Le devis indique
   **Awaiting Approval** (« En attente d'approbation ») et il est verrouillé. Une ligne dit de qui il attend
   la réponse. S'il est vendu à son coût ou
   en dessous, écrivez d'abord pourquoi : l'approbateur lit votre raison sur le devis et dans l'e-mail.
   Changer les lignes efface la raison. Une prestation sans TVA dit aussi pourquoi d'abord : la ligne qui ne
   le dit pas vous est montrée.
2. Pour le modifier pendant l'attente, appuyez sur **Withdraw** (« Retirer »). Il se déverrouille ;
   renvoyez-le pour approbation quand il est prêt.
3. Une fois approuvé, il indique **Approved** (« Approuvé »), reçoit son numéro, et **Send** (« Envoyer »)
   apparaît. S'il n'est pas approuvé, il indique **Not Approved** (« Non approuvé ») avec le motif de
   l'approbateur : modifiez-le et renvoyez-le.

L'approbateur appuie sur **Approve** (« Approuver ») ou **Reject** (« Rejeter ») sur le devis lui-même, ou répond
depuis **Approvals**. Quand votre entreprise signe ses documents dans Praxis, la signature de l'approbateur est
apposée sur le devis avec l'approbation. Si elle manque encore, **Sign** (« Signer ») prend la place de **Send**.

Une modification enregistrée après l'approbation retire l'approbation et la signature : Praxis vous le dit avant
l'enregistrement, et le devis est renvoyé pour approbation. Il garde son numéro.

### Envoyer le devis {#sales-quotations-send needs="MOD-27 edit"}

> **Important:** Un devis que le client a reçu ne peut pas être repris. Avant d'appuyer sur **Send** (« Envoyer »), ouvrez l'onglet
> **Preview** (« Aperçu ») et vérifiez le nom de la société, la marchandise et l'itinéraire, chaque prix, le total, la TVA et le
> dernier jour de validité. C'est exactement ce que reçoit le client.

1. Appuyez sur **Send** (« Envoyer »).
2. Choisissez **From** (« De ») quand vous pouvez envoyer depuis plusieurs boîtes aux lettres. Pour répondre dans
   une conversation que vous avez déjà avec le client, cochez **Attach to an Existing Conversation** (« Rattacher
   à une conversation existante ») et choisissez-la.
3. Vérifiez **To** (« À »), **Cc** et le **Message**. L'objet nomme le devis, dans la forme choisie par votre
   entreprise.
4. Sous **Who May Sign** (« Qui peut signer »), lisez qui peut l'accepter. Quand personne n'est indiqué, nommez
   la personne qui peut signer selon le client : sans elle, le devis ne part pas.
5. Appuyez sur **Send Quotation** (« Envoyer le devis »). Le client reçoit un e-mail avec votre message, l'objet
   du devis, son total et sa durée de validité, le PDF et un bouton pour le consulter et y répondre.

Laissez **Follow Up in Three Working Days** (« Relancer dans trois jours ouvrés ») coché pour recevoir un rappel
dans vos tâches. En TEST, aucun e-mail n'est envoyé et aucun lien client n'est créé.

Une fois le devis envoyé, **Send Again** (« Renvoyer ») envoie de nouveau le même devis. Les trois points,
**Quotation actions** (« Actions sur le devis »), contiennent **Copy Link** (« Copier le lien »), **Views**
(« Vues », quand le client l'a ouvert) et, en dernier, **Revoke Link** (« Révoquer le lien »), qui ferme le lien
aussitôt. Copier le lien en crée un nouveau : après confirmation avec **Make New Link** (« Créer un nouveau
lien »), celui déjà envoyé ne marche plus.

Pour modifier un devis que le client a reçu, appuyez sur le cadenas ouvert, **Revise** (« Réviser »). Une copie
s'ouvre comme version suivante, à faire approuver de nouveau. Le client garde la première jusqu'à ce que vous
envoyiez la nouvelle.

### Ce que voit le client {#sales-quotations-client}

L'e-mail du client a un bouton, **View and Answer** (« Consulter et répondre »). Il ouvre une page web avec le devis, son total
et son dernier jour de validité. Le client n'a pas besoin de compte. Il ne voit ni coût ni marge.

- Pour accepter, il appuie sur **Accept** (« Accepter »). Praxis envoie un code par e-mail à la personne qui peut signer ; elle
  le saisit et signe. Elle peut ensuite vous dire quand la marchandise est prête et qui appeler.
- Pour refuser, il appuie sur **Decline** (« Refuser ») et choisit une raison.

Dans les deux cas, vous recevez une alerte, et le devis devient **Accepted** (« Accepté ») ou **Declined** (« Refusé »). Après son
dernier jour de validité, la page dit que le devis n'est plus valable : appuyez sur **Revise** (« Réviser ») pour en faire un
nouveau.

### Enregistrer la réponse du client {#sales-quotations-answer needs="MOD-27 approve"}

La plupart des clients répondent sur le lien. Quand l'un d'eux répond autrement, notez-le pour lui, avec sa
preuve.

1. Ouvrez le devis, puis les trois points, et appuyez sur **Record Acceptance** (« Enregistrer l'acceptation »).
2. Choisissez comment le client a accepté :

   | Choix | Ce qui est demandé |
   |---|---|
   | **By Email** (« Par e-mail ») | L'e-mail où il a accepté. Proposé quand vous pouvez ouvrir la messagerie |
   | **Signed Copy** (« Copie signée ») | Le scan du devis qu'il a signé |
   | **Purchase Order** (« Bon de commande ») | Le numéro de son bon de commande, et sa copie |

3. Appuyez sur **Record Acceptance**. La preuve est gardée sur le devis et dans les documents du dossier
   d'opérations qui s'ouvre. Cette action est irréversible.

Quand le client refuse, appuyez plutôt sur **Record Decline** (« Enregistrer le refus ») et choisissez la raison.

### Lire pourquoi les clients refusent {#sales-quotations-declined needs="MOD-27 view"}

1. Ouvrez [Sales & CRM · Quotations](/sales/quotations) et appuyez sur **Declined** (« Refusé »).
   **Why Clients Decline** (« Pourquoi les clients refusent ») s'ouvre au-dessus de la liste : chaque motif,
   combien de devis il vous a coûtés et, si votre rôle voit les montants, ce qu'ils valaient.
2. Choisissez jusqu'où remonter : 3, 6, 12 ou 24 mois.
3. Appuyez sur un motif pour ne lister que ses devis. **Show All Declined** (« Voir tous les refus ») fait
   revenir les autres.

Les motifs sont les mêmes, que le client réponde sur le lien ou que vous l'enregistriez pour lui : le prix, un
autre prestataire, les dates, une expédition reportée ou annulée, quelque chose qui manque ou une erreur, ou un
autre motif.

### Demander au client de payer {#sales-quotations-pro-forma needs="MOD-27 edit"}

1. Ouvrez un devis accepté et appuyez sur **Pro Forma** (« Facture pro forma »).
2. Sous **The Client Pays Now** (« Le client paie maintenant »), dites ce qu'il faut demander maintenant : un
   pourcentage du total, un montant, tous les débours ou la totalité du prix. **To Be Discussed** (« À convenir »)
   ne demande aucun montant pour l'instant.
3. Appuyez sur **Save and Open the Pro Forma** (« Enregistrer et ouvrir la pro forma »). Vérifiez la page, puis
   envoyez-la depuis là.

La facture pro forma part chez le client : vérifiez le montant à payer maintenant avant d'appuyer sur **Send** (« Envoyer »). Ce
n'est pas une facture, et elle ne change rien dans la comptabilité. Pour demander une vraie facture d'acompte, appuyez sur
**Ask for a Deposit** (« Demander un acompte ») derrière les trois points, si votre rôle le permet. **Create Invoice
Draft** (« Créer un brouillon de facture »), au même endroit, commence la facture pour les Finances.

### Conditions standard {#sales-quotations-terms needs="MOD-27 approve"}

1. Ouvrez [Sales & CRM · Quotations](/sales/quotations) et appuyez sur **Quotation Settings** (« Paramètres
   des devis »).
2. Saisissez les conditions en anglais et en français, puis enregistrez. Chaque nouveau devis reprend les
   conditions de sa langue. Un devis déjà créé garde les siennes.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| Send this quotation for approval first. It can be sent to the client once it is approved. | Il n'a pas été approuvé. | Appuyez sur **Send for Approval**. |
| This quotation is still waiting for approval. It can be sent once it is approved. | L'approbateur n'a pas encore décidé. | Attendez, ou relancez-le dans **Approvals**. |
| This quotation is waiting for approval. Withdraw it from approval to change it. | Il est verrouillé pendant l'attente. | Appuyez sur **Withdraw**, modifiez-le, puis renvoyez-le. |
| Add at least one line before sending this quotation for approval | La feuille de calcul est vide. | Ajoutez une ligne ou importez un chiffrage. |
| Choose the client or the prospect this quotation is for | Personne n'est désigné sur le devis. | Choisissez la société sous **Details** (« Détails »). |
| At least 10 characters. | Une prestation est sans TVA, et le motif en dessous manque ou est trop court. | Écrivez pourquoi, ou cochez sa **VAT**. |
| This quotation passed its last valid day before it was sent. Change Valid Until, then send it for approval again. | Il a été approuvé, puis il a attendu trop longtemps. | Changez **Valid Until** (« Valable jusqu'au »), puis appuyez sur **Send for Approval**. |
| We have not signed this quotation yet. Sign it first, then send it to the client. | Votre entreprise signe ses documents, et celui-ci n'a pas de signature. | Appuyez sur **Sign**, ou demandez-le à l'approbateur. |
| No unit price times 3 comes to this total, so it prints as 1. Type a unit price to change the total. | Le prix saisi pour la famille ne se divise pas par sa quantité. | Rien si 1 convient, ou saisissez un **Unit Price**. |
| There is no USD rate on file. Add it in Master Data › Currencies before you send this quotation. | La facture est établie en francs : il faut donc le taux avant que le devis parte en approbation. | Ajoutez le taux dans [Currencies](/master/currencies) (« Devises »). |
| These services have different VAT. Type a price on each. | Un seul prix ne peut pas porter deux taux de TVA. | Ouvrez la famille et saisissez un **Unit Price** sur chaque prestation. |
| This price does not cover what we pay for the client in this family. | Le prix saisi pour la famille est trop bas. | Saisissez un prix supérieur à ce que vous payez pour le client. |
| Everything here is paid for the client, so it is billed at what it costs. | La famille n'a aucune prestation à laquelle donner un prix. | Pour changer ce qui est facturé, changez le coût de ses lignes. |
| Not billed to clients: Facility Payment. Remove it, then save again. | C'est un de vos propres coûts, un dépôt, ou une ligne dont **Billable** (« Facturable ») est décoché dans le [catalogue des frais](/master/financial-dictionary). | Retirez la ligne. Le chiffrage la compte toujours. |
| Set back to cost. | Ce brouillon a été commencé avant que les débours soient facturés à leur coût réel, et l'un d'eux avait un autre prix. | Vérifiez-le, puis appuyez sur **Save Worksheet**. |

## Marges {#sales-margins screen=/sales/margins}

Ce que rapportent vos devis, additionné. L'onglet ne montre que des totaux : pour la marge d'un devis,
ouvrez-le et appuyez sur **Margin** (« Marge »). Il sert à trouver le service, le client ou le mois où relever
les prix.

![L'onglet Margins](shot:sales-margins)

| Élément | Ce qu'il signifie |
|---|---|
| 3, 6, 12 ou 24 mois | Jusqu'où remonter. Un devis compte dans le mois de son envoi, ou de sa création s'il est encore un brouillon. |
| **All** (« Tous »), **Draft** (« Brouillon »), **Sent** (« Envoyé ») et les autres statuts | Seulement les devis de ce statut. |
| **Currency** (« Devise ») | Apparaît quand vous avez établi des devis dans plusieurs devises. Deux devises ne sont jamais additionnées. |
| **Price** (« Prix »), **Cost** (« Coût »), **Margin** (« Marge ») et **Margin %** | Hors votre TVA, sur toutes les lignes. Le coût compte aussi ce qui n'est pas facturé au client. Le pourcentage est la marge sur le prix. |
| **By Status**, **By Month**, **By Service** et **By Client** (« Par statut, par mois, par service, par client ») | Les mêmes totaux, répartis. Les services et les clients commencent par la marge la plus faible. |

Chaque offre compte une fois, dans la dernière version envoyée. La marge d'un devis dont une ligne n'a pas de
coût est trop élevée, et la page dit combien il y en a.

Cet onglet, et la marge sur la liste des devis, ne sont montrés qu'aux rôles qui voient les marges. Un
administrateur les choisit sur le rôle, sous **Hidden Fields** (« Champs masqués »), dans [Control · Roles](/control/roles).

## Demandes de chiffrage {#sales-costing-requests screen=/costing/requests}

Le côté des opérations : les demandes que les ventes ont confiées pour chiffrage, avant tout dossier
d'opérations. L'écran se trouve sous **Costing** (« Coûts »).

| Élément | Ce qu'il signifie |
|---|---|
| **New** (« Nouvelles ») | Demandée, et personne ne l'a encore prise. |
| **Due Today** (« Pour aujourd'hui ») et **Overdue** (« En retard ») | Attendue pour aujourd'hui, ou en retard. |
| **Priced This Week** (« Chiffrées cette semaine ») | Renvoyées aux ventes cette semaine. |
| **To Price** (« À chiffrer »), **Mine** (« Les miennes »), **Priced** (« Chiffrées »), **All** (« Toutes ») | Les vues : ce qui attend, les vôtres, celles qui sont faites, ou tout. |
| **Requested** (« Demandé »), **Being Priced** (« En chiffrage »), **Sent Back** (« Renvoyé »), **Priced** (« Chiffrée »), **Withdrawn** (« Retirée ») | Où en est chacune. **Sent Back** signifie qu'un approbateur demande de corriger son chiffrage. **Withdrawn** signifie que les ventes l'ont retirée, ou que la demande a été gagnée ou perdue avant. |

### Lire une demande {#sales-costing-read needs="MOD-46 view"}

1. Ouvrez [Costing · Costing Requests](/costing/requests) et appuyez sur une ligne. La demande s'ouvre tant que
   personne n'a commencé à la chiffrer. Ensuite, la ligne ouvre son chiffrage, et **Open the Costing Request**
   (« Ouvrir la demande de chiffrage »), derrière les trois points du chiffrage, montre la demande.
2. Lisez le service, la date limite, qui a demandé et qui d'autre a été averti, puis la note des ventes.
3. Plus bas, lisez l'expédition : les détails que les ventes ont choisis dans le formulaire, puis ce que
   seule la demande du client indique, comme ses conteneurs.
4. Sous **Documents**, appuyez sur un document pour l'ouvrir. Ce sont ceux de la demande du client ; vous
   n'avez pas besoin des Leads pour les lire.

### Chiffrer une demande {#sales-costing-price needs="MOD-46 create"}

1. Ouvrez [Costing · Costing Requests](/costing/requests).
2. Appuyez sur **Start Pricing** (« Commencer le chiffrage ») sur une ligne que personne n'a
   commencée. Un chiffrage s'ouvre dans l'éditeur, avec la demande de la société au-dessus. Si personne ne l'avait prise, elle est maintenant à
   vous, et sa date limite est dans votre **Today** (« Aujourd'hui »). **Shipment** (« Expédition ») dit ce
   que les ventes vous demandent de chiffrer : l'itinéraire, la marchandise, les conteneurs, leur note et les
   documents.
3. Ajoutez les lignes, ou appuyez sur **Suggest Charges** (« Suggérer des frais ») pour charger les frais
   habituels du service. Ils sont cochés selon ce que couvre la demande, d'après son Incoterm et son sens :
   un frais hors de ce périmètre arrive décoché, avec une note qui dit pourquoi. Les conteneurs de la
   demande remplissent les quantités par conteneur.
4. Saisissez le prix de chaque ligne de frais, ou 0 pour celle qui ne coûte rien. Un chiffrage où il manque
   un prix n'est pas soumis : la fiche nomme la ligne.
5. Appuyez sur **Save** (« Enregistrer »), puis sur **Submit for Approval** (« Soumettre pour approbation »). Le
   chiffrage part dans son circuit d'approbation ; la fiche indique qui doit décider, et cette personne appuie
   sur **Approve** (« Approuver ») ou **Reject** (« Rejeter ») sur le chiffrage. Il reçoit son numéro quand il
   est approuvé.

### Corriger un chiffrage renvoyé {#sales-costing-correct needs="MOD-46 edit"}

Un approbateur qui n'est pas d'accord renvoie le chiffrage avec un motif. Il redevient un brouillon,
et la personne qui l'avait soumis est avertie.

1. Ouvrez le chiffrage. [Costing · Costing](/costing/costing) liste ceux à corriger sous **Sent Back**
   (« Renvoyé »).
2. Lisez le motif en haut de la fiche : qui l'a renvoyé, quand, et ce qu'il faut changer.
3. Corrigez les lignes, puis appuyez de nouveau sur **Submit for Approval** (« Soumettre pour approbation »).

Le motif quitte le haut de la fiche dès que vous soumettez. Le **Trail** (« Historique »), en bas, garde
chaque renvoi et son motif, même une fois le chiffrage approuvé. Dans un circuit d'approbation, la personne
qui soumet un chiffrage ne l'approuve pas aussi, sauf la Direction générale, à qui une confirmation est
demandée.

### Quand le prix part aux ventes {#sales-costing-send}

Il n'y a rien à faire. Dès que le chiffrage est approuvé, le prix part tout seul aux ventes. Le commercial, le
responsable de la demande, ceux qui devaient la chiffrer et les personnes ajoutées reçoivent une notification
et un message. La demande indique **Priced** (« Chiffrée »), et le **Trail** (« Historique »), en bas du
chiffrage, dit quand il a été **Sent to Sales** (« Envoyé aux ventes »).

Un chiffrage approuvé est verrouillé. Pour le modifier, appuyez sur le cadenas ouvert, **Request Unlock**
(« Demander le déverrouillage »), et dites pourquoi. Une fois qu'il est modifié et approuvé de nouveau, les
ventes sont averties de vérifier le devis qui en est tiré.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| No price yet for Haulage. Type it, or 0 if it costs nothing, then submit again. | Cette ligne de frais n'a pas de prix. | Saisissez son prix, puis soumettez de nouveau le chiffrage. |
| Price at least one line on the costing before sending it to Sales. | Le chiffrage est vide. | Ajoutez d'abord les lignes. |
| This costing request is already settled. | Elle a été chiffrée ou retirée. | Rien : elle est terminée. |
| Sales withdrew this request on 26 Dec 2026. There is nothing left to price. | Les ventes n'ont plus besoin de ce prix. | Laissez le chiffrage tel quel. Si elles redemandent, vous le reprenez. |
| Costing CST-2026-0051 replaced this one. Open that one to go on. | Ce chiffrage a été refusé, et un autre a été fait depuis pour la même expédition. | Ouvrez celui qui est nommé. |
| Nothing to price | Aucune demande n'attend. | Rien à faire. |

```legend sales-leads
1: Les sociétés archivées, et tous les clients dans Master Data
2: Ajoute une société
```

```legend sales-lead-record
1: Écrit à la société
2: La prochaine étape : ce qui fait avancer la société
3: Tout le reste de ce que vous pouvez faire
```

```legend sales-lead-documents
1: Ouvre l'e-mail avec la liste
```

```legend sales-quotation-worksheet
1: Comment chaque famille s'imprime
2: L'envoie dans la chaîne Devis
3: La marge par famille, pendant la saisie
```

```legend sales-margins
1: Jusqu'où remonter
2: Seulement les devis d'un statut
```

```legend sales-lead-costing
1: Avertis quand le chiffrage est prêt
2: Ce dont les opérations ont besoin pour ce service
3: Envoie la demande dans la file
```
