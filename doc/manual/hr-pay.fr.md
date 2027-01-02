---
title: Personnel et RH · Paie et performance
summary: La paie du mois pas à pas, la liste de paie, que faire quand une paie est fausse, les retenues et les avances sur salaire. Puis les évaluations de performance : campagnes, notes, désaccords, primes et modèles d'indicateurs.
---

Ce chapitre réunit les deux pages où le travail devient de l'argent et une note. **Payroll** (« Paie »)
prépare la paie du mois, la fait approuver et la remet aux Finances pour paiement. **Appraisals**
(« Évaluations ») mène les évaluations : ce que chacun devait atteindre, comment il s'en est sorti, et la
prime qui peut suivre.

Ce que chacun voit pour lui-même est dans [Mon dossier RH](#ws-my-hr) : ses bulletins, ses avances et ses
évaluations. Un mot que vous ne connaissez pas, comme brut, CNPS ou acompte, est dans [Les mots de la
paie](#pay-words).

## Qui peut faire quoi {#pay-access}

Voici les rôles d'une entreprise qui démarre. La vôtre peut les changer dans
[Control · Roles](/control/roles).

| Rôle | Ouvre | Peut modifier |
|---|---|---|
| Directeur général | Tout sur ces pages | Tout |
| Ressources humaines | Tout sur ces pages | Tout, sauf approuver une paie, ce qu'une entreprise qui démarre laisse au directeur général : calculer, soumettre et valider une paie, enregistrer les retenues, répondre aux demandes d'avance, mener les campagnes et noter |
| Super administrateur | Chaque paie, chaque bulletin et chaque évaluation | Rien ici : ce rôle consulte |
| Comité de direction, Finances | Chaque paie avec ses totaux, mais la paie de personne et aucun bulletin. Chaque évaluation | Rien ici. Les deux peuvent télécharger la liste de paie, et le paiement se fait sur une autre page ([Suivre le paiement](#pay-pay)) |
| Tous les autres rôles | Seulement leurs propres bulletins et évaluations, dans **My HR** (« Mon dossier RH ») | Leurs propres notes et réponses |
| Le responsable hiérarchique d'une personne | Les évaluations des personnes qui lui sont rattachées, dans **My HR** | Il note ces personnes ([Noter votre équipe](#ws-rate-team)) |

Toute personne qui peut approuver sur une page voit aussi **Record Details** (« Détails de la fiche ») à la fin
de chaque paie et de chaque évaluation : qui l'a créée, qui l'a modifiée en dernier, et quand.

Vous ne pouvez pas enregistrer une avance pour vous-même, approuver votre propre demande, corriger votre
propre bulletin, vous noter à la place de votre responsable ni vous donner une prime : un collègue qui a le
même droit doit le faire. Quand personne d'autre n'a ce droit, Praxis vous laisse faire et l'inscrit au
dossier.

> **Important:** Les bulletins suivent le salaire. Un rôle qui ne voit pas le salaire sur la fiche d'un
> employé ouvre la paie pour ses totaux seulement, et aucun bulletin sauf le sien. Ce choix se fait avec
> **Hidden Fields** (« Champs masqués ») dans [Control · Roles](/control/roles). La liste de paie est à
> part : elle montre le net à payer à la personne qui fait les virements.

## Les mots de la paie {#pay-words screen=/hr/payroll}

Ces mots sont sur les pages de la paie et sur les bulletins. Les pourcentages et les montants sont ceux avec
lesquels Praxis commence. Les vôtres sont sous **Rates** (« Taux »), et changent avec chaque loi de finances
([Mettre à jour les taux pour une nouvelle loi de finances](#rates-where)).

### Sur un bulletin {#pay-words-payslip}

| Mot | Ce que c'est |
|---|---|
| **Base Salary** (« Salaire de base ») | La paie convenue pour le mois, avant tout ajout et toute retenue |
| Indemnité | Un montant ajouté au salaire de base, par exemple pour le transport |
| Avantage en nature | Une chose donnée à la place de l'argent, comme un logement ou une voiture. Il est imposé, et pas versé en espèces |
| **Gross Pay** (« Salaire brut ») | Le salaire de base et les indemnités, moins le temps non travaillé. La CNPS et les impôts se calculent dessus |
| **Net Pay** (« Net à payer ») | Ce que la personne reçoit : le brut, moins la CNPS et les impôts, moins les autres retenues |
| **Statutory Deductions** (« Retenues légales ») | La CNPS et les impôts : ce que la loi retire de la paie de la personne |
| **Employer Contributions** (« Charges patronales ») | La CNPS et les autres charges que la société paie en plus. Elles ne sortent pas de la paie de la personne |
| **Employer Cost** (« Coût employeur ») | Le brut et ce que la société paie en plus : ce que le mois coûte vraiment |
| **Year to Date** (« Cumul annuel ») | Le total depuis janvier |
| Scellé | Le bulletin porte une marque qui montre que personne n'a modifié le document |

### La CNPS et les impôts {#pay-words-taxes}

| Mot | Ce que c'est | Qui paie |
|---|---|---|
| **CNPS Pension** (« Pension vieillesse CNPS ») | La caisse de prévoyance sociale, pour la retraite | La personne et la société, 4,2 % chacune, sur la paie jusqu'à 750 000 XAF par mois |
| **Family Allowances** (« Prestations familiales ») | La part de la CNPS pour les familles | La société, 7 %, sur la même paie |
| **Work Injury** (« Accidents du travail ») | La part de la CNPS pour les accidents au travail | La société, 1,75 %, 2,5 % ou 5 % selon le risque du travail |
| **IRPP** | L'impôt sur le revenu. Plus on gagne, plus le pourcentage monte | La personne. Rien en dessous de 62 000 XAF de brut par mois |
| **CAC** | La part des communes | La personne, 10 % de l'IRPP |
| **Crédit Foncier (CFC)** | Le fonds du logement | La personne 1 %, la société 1,5 % |
| **FNE** | Le fonds de l'emploi | La société, 1 % |
| **Audiovisual Fee (RAV)** (« Redevance audiovisuelle (RAV) ») | La redevance pour la radio et la télévision publiques, un montant fixe selon le brut | La personne |
| **Local Development Tax (TDL)** (« Taxe de développement local (TDL) ») | Une taxe locale, un montant fixe selon le salaire de base, pris en douze parts | La personne |

### Les avances et l'argent repris {#pay-words-deductions}

| Mot | Ce que c'est |
|---|---|
| **Salary Advance** (« Avance sur salaire ») | De l'argent prêté à quelqu'un, repris sur quelques mois |
| **Acompte** | Une partie de la paie du mois, donnée avant la fin du mois et reprise en entier sur le bulletin suivant |
| Échéance | La part reprise chaque mois |
| **Outstanding** (« Reste dû ») | Ce qui est encore dû |
| Rappel | De la paie encore due à quelqu'un pour un mois passé |
| **Overpayment** (« Trop-perçu ») | De la paie versée par erreur, à reprendre |
| **Court Attachment** (« Saisie-arrêt ») | La part de la paie qu'un tribunal ordonne à la société de retenir pour quelqu'un d'autre |
| **Legal Basis** (« Fondement juridique ») | Le papier qui permet à la société de prendre l'argent : un accord signé par la personne, ou une décision de justice |

### Pour la comptabilité {#pay-words-accounts}

| Mot | Ce que c'est |
|---|---|
| Comptabilité (sur l'écran : « Ledger ») | Les comptes de la société dans Praxis |
| **Posted** (« Comptabilisé ») | Inscrit dans les comptes |
| **Before the Books** (« Avant l'ouverture des comptes ») | Un mois d'avant l'ouverture des comptes de la société dans Praxis |
| Demande de décaissement | La demande qui fait sortir l'argent de la société |

## Paie {#pay-payroll screen=/hr/payroll}

La paie s'ouvre sur **Current Run** (« Mois en cours ») : une carte pour chacune de vos sociétés, avec son
dernier mois et le bouton qui ouvre ou lance le suivant. Quand une seule société a une paie inachevée, la page
s'ouvre dedans : appuyez sur **Run History** (« Historique »), en haut, pour en sortir.

![La page de la paie](shot:pay-payroll)

| Élément | À quoi il sert |
|---|---|
| **Current Run** | Le mois sur lequel travaille chaque société |
| **Run History** | Chaque paie, avec son statut, ses totaux et si elle est dans les comptes de la société : **Posted** (« Comptabilisé ») ou **Not Posted** (« Non comptabilisée »). **Search runs** (« Rechercher une paie ») et **Status** (« Statut ») en trouvent une, **Sort by** (« Trier par ») les met dans un autre ordre. Appuyez sur une ligne pour l'ouvrir |
| **Deductions** (« Retenues ») | Les avances, les prêts et tout ce qui est retiré de la paie ([Retenues](#pay-deductions)) |
| **Rates** (« Taux ») | Les taux de la CNPS et des impôts en vigueur ([Mettre à jour les taux pour une nouvelle loi de finances](#rates-where)) |
| **New Run** (« Nouvelle paie ») | Lance un mois |

La paie est réservée aux sociétés du Cameroun, en XAF. Une société d'un autre pays a sa carte, mais pas de
paie.

Une paie passe par ces étapes, affichées en haut de sa page :

| Statut | Ce que cela signifie | Qui agit ensuite |
|---|---|---|
| **Open** | Le mois existe et rien n'est calculé | Les RH la calculent |
| **Computed** (« Calculée ») | Chacun a un bulletin. Elle peut être recalculée autant de fois que vous voulez | Les RH la vérifient, puis la soumettent |
| **Submitted** (« Soumise ») | Elle attend l'approbation. Les montants sont figés | Le directeur général dans une entreprise qui démarre, ou la personne que désigne votre circuit d'approbation. Elle la trouve dans [Approbations](/control/approvals) |
| **Approved** (« Approuvée ») | Les montants sont acceptés. Personne ne peut encore lire de bulletin dans Mon dossier RH | Les RH, qui la valident |
| **Validated** (« Validée ») | Elle est dans les comptes, les bulletins sont scellés et chacun peut lire le sien dans Mon dossier RH. Sa demande de décaissement est faite | La personne qui approuve, puis celle qui paie, la demande de décaissement |
| **Paid** (« Payée ») | L'argent est parti, et chacun reçoit son bulletin par e-mail | Personne. Les RH regardent les e-mails qui n'ont pas pu partir |
| **Rejected** (« Rejetée ») | Elle a été refusée. Rien n'a été inscrit dans les comptes | Les RH relancent le mois |

La page de la paie a un seul bouton principal, qui est la prochaine étape pour vous. Le reste est derrière les
trois points. Quand la paie attend quelqu'un d'autre, il n'y a pas de bouton principal, et la page dit qui elle
attend.

### Qui est informé, et ce qui peut être annulé {#pay-told}

Praxis informe les gens par la cloche en haut de la page, et sur leur téléphone s'ils l'ont permis. Une personne
qui doit approuver est aussi informée par e-mail.

| Quand vous | Qui est informé | Peut-on revenir en arrière ? |
|---|---|---|
| Lancez ou calculez une paie | Personne | Oui : recalculez-la, ou **Discard Payroll** (« Supprimer la paie ») |
| La soumettez | La prochaine personne qui approuve | Seulement si elle la rejette |
| L'approuvez | La personne qui l'a soumise, puis toutes celles qui peuvent la valider | Oui : **Reject** (« Rejeter »), derrière les trois points |
| La validez | La personne qui approuve la demande de décaissement, et les autres personnes qui peuvent ouvrir la paie. Les employés ne sont pas informés, et ils peuvent déjà lire leur bulletin | Oui, tant que rien n'est payé : [annulez-la](#pay-cancel) |
| La payez en entier | Chaque employé, par e-mail, avec le bulletin. Les personnes qui peuvent ouvrir les demandes de décaissement sont aussi informées | Non : [corrigez le bulletin suivant](#pay-correct) |
| Annulez une paie validée | Les personnes qui peuvent ouvrir les demandes de décaissement, que la demande est rejetée. Pas les employés, même s'ils ont lu leur bulletin : dites-le-leur vous-même | Recalculez le mois |
| Corrigez une paie, enregistrez ou changez une retenue | Personne. Dites-le vous-même à la personne : elle le voit dans Mon dossier RH ou sur son prochain bulletin | Oui, tant qu'une paie n'est pas validée avec |
| Approuvez une avance demandée | L'employé, puis la personne qui approuve le paiement | L'approbation ne se reprend pas. Avant que l'argent parte, [annulez la retenue](#pay-deduction-change) : sa demande de décaissement est rejetée d'elle-même |
| Refusez une avance | L'employé, avec votre motif | Non. Il envoie une nouvelle demande |

[Vidéo : la page de la paie et ses taux](video:emp4-pay-and-performance@00:23)

### Ce qui entre dans la paie {#pay-what-counts}

Vous ne saisissez aucun montant dans une paie. Elle les lit dans le reste de Praxis :

| Quoi | D'où cela vient |
|---|---|
| Qui y figure | Toute personne employée au moins un jour du mois dans cette société. Une personne **Pending** (« En attente »), ou suspendue tout le mois, n'y est pas. Quelqu'un qui commence plus tard dans le mois entre dans la paie une fois **Active** (« Actif ») : recalculez-la après son premier jour. Si elle était déjà validée, [ajoutez ce qui lui est dû](#pay-correct) sur la suivante |
| Le salaire de base et les indemnités | L'onglet **Pay** (« Rémunération ») de [sa fiche](#people-record). Une personne qui arrive, part ou est suspendue en cours de mois est payée pour les autres jours |
| Le congé sans solde | Les demandes approuvées, jours à venir compris. Il est retiré en jours ouvrables, le même mois |
| Les retards et les absences | [Les présences](#time-charge), seulement si votre entreprise les retient |
| Les primes | [Les évaluations](#hr-appraisal-reward) |
| La prime d'assiduité | [Les présences](#time-bonus), seulement pour les noms confirmés par les RH |
| Les avances, les prêts et les autres retenues | L'onglet [Retenues](#pay-deductions) |
| La CNPS et les impôts | Les taux en vigueur ce mois-là |

La paie est souvent préparée avant la fin du mois. Ce qui arrive ensuite n'est pas perdu : un retard, une
absence ou un congé sans solde enregistré après coup est retiré de la paie suivante, sur sa propre ligne,
avec le nom du mois. Si la première paie avait trop retiré, la ligne le rend.

### Préparer le mois {#pay-run needs="MOD-17 edit"}

1. Ouvrez [People & HR · Payroll](/hr/payroll).
2. Appuyez sur le bouton de la carte de la société, par exemple `Start December 2026 Run`. Pour un autre
   mois, appuyez sur **New Run** (« Nouvelle paie »), choisissez l'**Entity** (« Entité ») et le **Month**
   (« Mois »), puis appuyez sur **Create Run** (« Créer la paie »).
3. Appuyez sur **Compute Payslips** (« Calculer les bulletins »). Toute personne employée ce mois-là reçoit
   un bulletin.
4. Lisez les contrôles, puis les bulletins ([Vérifier une paie](#pay-check)).
5. Si vous changez quelque chose, un salaire ou une journée de présence, revenez et appuyez sur
   **Recompute** (« Recalculer »). C'est le bouton principal quand le changement touche cette paie. Le reste du
   temps, il est derrière les trois points.
6. Appuyez sur **Submit for Approval** (« Soumettre pour approbation »).

Votre part est faite pour l'instant : la paie indique **Submitted**, et la page dit qui elle attend. Vous êtes
informé quand elle est approuvée ou rejetée. Une fois approuvée, elle revient aux RH pour [être
validée](#pay-validate).

Vous avez lancé le mauvais mois ? Tant que la paie est **Open** ou **Computed**, appuyez sur les trois
points, puis sur **Discard Payroll**. Le mois peut être relancé. Une paie qui a été validée une fois reste au
dossier : elle peut seulement être recalculée.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| A payroll run for *month* already exists | Il y a une seule paie par société et par mois | Ouvrez-la depuis **Run History** |
| Something changed since this payroll was computed (« Quelque chose a changé depuis le calcul de cette paie ») | Un salaire, une présence ou une retenue a changé après le calcul. Les noms sont donnés | Appuyez sur **Recompute**, puis soumettez |
| Payroll is paid in XAF, and these salaries are in another currency: *names* | Praxis ne convertit jamais un salaire de lui-même | Passez le salaire en XAF sur la fiche de l'employé, puis recalculez |
| Praxis prepares payroll only for companies in Cameroon. | La société est dans un autre pays, avec d'autres cotisations et d'autres impôts | Préparez la paie de cette société avec votre comptable sur place |
| This payroll was cancelled once (« Cette paie a déjà été annulée une fois ») | Elle a été validée, puis annulée. Le motif est indiqué | Corrigez ce qui était faux, puis appuyez sur **Compute Payslips** |
| This payroll was validated once, so it stays on record. Compute it again. (« Cette paie a été validée une fois : elle reste au dossier. Recalculez-la. ») | Elle ne peut pas être supprimée | Recalculez-la |
| This payroll cannot be computed again (« Cette paie ne peut pas être recalculée ») | Une chose dont elle dépend a changé pour de bon. La ligne en dessous dit laquelle | Faites ce que dit la ligne |
| No payroll runs yet (« Aucune paie pour l'instant ») | Aucun mois n'a été lancé | Appuyez sur **New Run** |

## Une paie {#pay-run-page screen=/hr/payroll}

Une seule page contient tout le mois : où il en est, ce qu'il faut vérifier, qui reçoit quoi, et chaque
bulletin.

![Une paie calculée, avec ses contrôles](shot:pay-run)

| Élément | Ce qu'il montre |
|---|---|
| **Pre-flight Checks** (« Contrôles avant envoi ») | Ce qu'il faut regarder avant de soumettre |
| **Employees** (« Employés »), **Gross** (« Brut »), **Net Pay** (« Net à payer »), **Employer Cost** (« Coût employeur ») | Les totaux du mois : combien de personnes, ce qu'elles gagnent avant les retenues, ce qu'elles reçoivent, et ce que tout cela coûte à la société |
| **Who Is Owed What** (« Qui reçoit quoi ») | Ce qui va à la CNPS, aux impôts et aux employés. **Kept by the Employer** (« Conservé par l'employeur ») réunit toutes les autres retenues : les avances reprises, et aussi ce qui est retenu pour un tribunal |
| **Against Last Month** (« Par rapport au mois précédent ») | Qui est arrivé, qui est parti, et combien de personnes sont payées différemment |
| La liste | Les jours, le brut, les retenues et le net de chacun. **Vs Last Month** (« Écart sur le mois précédent ») est le changement de son net : **New** (« Nouveau ») veut dire que la personne n'était pas payée le mois précédent. Un point orange signale quelque chose à regarder |
| **Attendance Bonus** (« Prime d'assiduité ») | Une note, quand le mois a une prime. Appuyez sur **Open the Bonus** (« Ouvrir la prime ») et [confirmez les noms](#time-bonus) avant de calculer |

S'il manque quelqu'un, une ligne au-dessus de la liste dit qui n'est pas sur cette paie et pourquoi : pas
encore en poste, suspendu, parti avant le mois, dans une autre société, ou sans société sur sa fiche.

[Vidéo : un mois de paie et ses contrôles](video:emp4-pay-and-performance@00:53)

### Vérifier une paie {#pay-check}

Un contrôle vert est bon. Un contrôle orange n'est pas toujours une erreur, mais quelqu'un doit regarder
avant de soumettre. Appuyez dessus pour ne voir que les personnes concernées, puis sur **Show Everyone**
(« Afficher tout le monde ») pour revenir. Le contrôle des présences concerne tout le monde : on ne peut pas
appuyer dessus. Un contrôle ne change que quand la paie est recalculée : après une correction, appuyez sur
**Recompute** (« Recalculer »).

| Contrôle | Que faire quand il est orange |
|---|---|
| Présences | Des jours ouvrables n'ont pas encore de présence. C'est normal avant la fin du mois : ce qu'ils montreront sera retiré de la paie suivante |
| Salaire de base | Une personne n'en a pas : elle n'est pas payée. Ajoutez-le sur sa fiche |
| Numéro CNPS | Il manque sur sa fiche. La personne est payée, mais la CNPS le demandera |
| Acte juridique | Une retenue n'a ni accord signé ni décision de justice. Elle s'applique, et elle peut être contestée |
| Retenue prise en entier | La loi, ou la paie elle-même, limite ce qui peut être retiré en un mois. Le reste attend le suivant |
| Cotisations et impôts | Ils dépassent la paie. Ouvrez le bulletin et voyez pourquoi elle est si basse |
| Indemnité ponctuelle | Elle n'a pas de date, donc elle n'a pas été payée. Donnez-lui une date sur la fiche |
| Avance versée | La personne n'a pas encore reçu l'argent, donc rien n'est repris |

Aucun contrôle ne regarde comment chacun est payé. Avant de soumettre, assurez-vous que chaque nouvelle personne a un
compte en banque ou un numéro de mobile money sur sa fiche ([La liste de paie](#pay-list)).

Appuyez ensuite sur un nom pour lire le bulletin.

![Un bulletin avec un retard du mois précédent](shot:pay-payslip)

| Partie du bulletin | Ce qu'elle contient |
|---|---|
| **Pay** (« Rémunération ») | Le salaire de base et les indemnités, puis ce qui est retiré pour le temps non travaillé. Le total est le **Gross Pay** (« Salaire brut ») |
| **Statutory Deductions** (« Retenues légales ») | La CNPS et les impôts, calculés sur le brut. [Les mots de la paie](#pay-words) dit ce qu'est chacun |
| **Other Deductions** (« Autres retenues ») | Les avances et tout ce qui est repris, avec ce qui reste dû |
| **Net Pay** | Ce que la personne reçoit |
| **Employer Contributions** (« Charges patronales ») | Ce que la société paie en plus. Cela ne sort pas de la paie de la personne |
| **Year to Date** (« Cumul annuel ») | Les mêmes montants, additionnés depuis janvier |

Les flèches en haut passent d'une personne à la suivante. **Payslip PDF** (« Bulletin PDF ») ouvre le
document, et **Open Employee** (« Ouvrir l'employé ») sa fiche.

[Vidéo : lire un bulletin avant d'envoyer](video:emp4-pay-and-performance@01:31)

### Approuver ou rejeter {#pay-approve needs="MOD-17 approve"}

Dans une entreprise qui démarre, le directeur général approuve la paie. Votre entreprise peut désigner d'autres
personnes, à tour de rôle, dans les [Circuits d'approbation](#ctl-chains).

1. Ouvrez la paie, depuis l'alerte reçue, depuis [Approbations](/control/approvals) ou depuis
   [Payroll](/hr/payroll). Elle indique **Submitted**.
2. Appuyez sur **Approve** (« Approuver »). Une première étape peut indiquer **Validate** (« Valider ») à la
   place.
3. Ou appuyez sur **Reject** (« Rejeter »), écrivez le motif, puis appuyez sur **Reject Request** (« Rejeter la
   demande »).

Seule la personne dont c'est le tour voit les deux boutons. Les autres lisent qui la paie attend. Si personne ne
répond, un rappel part après 24 heures, et le directeur général est informé après 48.

Si votre entreprise a désactivé le circuit de la paie, toute personne qui peut approuver la paie peut répondre,
sauf celle qui l'a soumise. Seul le directeur général peut faire les deux. **Reject** ne demande alors aucun
motif : appuyez sur **Reject Run** (« Rejeter la paie »).

Une fois approuvée, la paie revient aux RH, qui [la valident](#pay-validate). Rien n'est payé avant.

Une paie rejetée n'est pas perdue. Elle redevient **Computed**, et **Sent Back by the Approver** (« Renvoyée
par l'approbateur ») donne le motif : corrigez ce qui était faux, puis soumettez-la de nouveau. Sans circuit,
elle indique **Rejected** : ouvrez-la et appuyez sur le bouton qui relance le mois.

Pour rejeter une paie déjà **Approved**, appuyez sur les trois points, puis sur **Reject**.

### Valider et comptabiliser {#pay-validate needs="MOD-17 approve"}

La validation est le moment où le mois devient réel. Elle inscrit la paie en comptabilité, c'est-à-dire dans les
comptes de la société, prend la part du mois de chaque avance et met votre nom sur chaque bulletin. Les RH la
font, une fois la paie approuvée.

Les bulletins portent le cachet de votre société seulement s'il vous a été confié avant de valider. Demandez-le à la
personne qui gère les signatures ([Cachets des sociétés](#ws-company-seals)). Sans lui, la paie est tout aussi valable,
et le cachet ne peut plus être ajouté à ces bulletins ensuite.

1. Ouvrez la paie. Elle indique **Approved**.
2. Appuyez sur **Validate and Post** (« Valider et comptabiliser »), lisez ce qui s'affiche et confirmez.
3. Confirmez que c'est bien vous, avec votre empreinte ou votre visage, votre mot de passe, ou un code envoyé par
   e-mail.

La paie indique **Validated**. Sa demande de décaissement est faite au même moment, et attend d'être approuvée
([Suivre le paiement](#pay-pay)).

Chacun peut maintenant lire son bulletin dans [Mon dossier RH · Rémunération](#ws-my-hr-pay). Praxis ne
l'annonce pas encore : l'e-mail part quand la paie est payée.

Un mois antérieur à l'ouverture des comptes de votre société dans Praxis n'est pas comptabilisé, et la page
indique **Before the Books** (« Avant l'ouverture des comptes »). C'est normal, et il n'y a rien à faire.

[Vidéo : approuver, puis valider](video:emp4-pay-and-performance@01:51)

### Suivre le paiement {#pay-pay needs="MOD-17 approve"}

Personne n'est payé depuis cette page. Valider la paie crée une demande de décaissement pour son argent.

![Une paie validée, en attente de paiement](shot:pay-validated)

1. Ouvrez la paie validée.
2. Lisez **Payment** (« Paiement ») : **To Pay** (« À payer »), **Asked of Finance** (« Demandé aux Finances »),
   **Paid** (« Payé ») et **Not Asked Yet** (« Pas encore demandé »), puis chaque demande de décaissement et
   où elle en est.
3. S'il reste un montant **Not Asked Yet**, appuyez sur **Request Payment** (« Demander le paiement »), puis de
   nouveau sur **Request Payment** pour confirmer. Cela arrive quand la demande n'a pas pu être faite, ou a été
   rejetée.
4. Appuyez sur les trois points, puis sur **Pay List** (« Liste de paie »), et donnez la liste à la personne qui
   fait les virements ([La liste de paie](#pay-list)).

La suite se passe dans [Décaissements · Demandes de décaissement](/payments/requests), où la demande passe par
ces statuts :

| Statut de la demande | Qui agit |
|---|---|
| **To validate** (« À valider ») | Dans une entreprise qui démarre, le responsable hiérarchique de la personne qui a soumis la paie, puis le directeur général |
| **To approve** (« À approuver ») | Dans une entreprise qui démarre, le directeur général |
| **To disburse** (« À décaisser ») | Une personne qui peut payer. Dans une entreprise qui démarre, seul le directeur général le peut, tant qu'il n'a pas donné ce droit à quelqu'un des Finances, dans [Control · Roles](/control/roles) |
| **Part paid** (« Payée en partie »), **Disbursed** (« Décaissé ») | Personne : une partie de l'argent, ou tout, est partie |

La paie devient **Paid** d'elle-même quand toute la demande est payée.

La demande ne porte que sur le net à payer. Ce qui est dû à la CNPS et aux impôts est inscrit dans les comptes, et n'est
pas payé d'ici : donnez les montants de **Who Is Owed What** (« Qui reçoit quoi ») à votre comptable.

[Vidéo : demander le paiement aux finances](video:emp4-pay-and-performance@02:03)

### La liste de paie {#pay-list needs="MOD-17 approve or MOD-49 approve or MOD-49 edit"}

La liste de paie dit comment payer chacun : la banque et le compte, le numéro de mobile money, ou en
espèces.

![La liste de paie](shot:pay-list)

1. Ouvrez une paie **Validated** ou **Paid**, appuyez sur les trois points, puis sur **Pay List**.
2. Cherchez **Not on the employee page** (« Absent de la fiche employé »). Cette personne n'a pas de compte
   au dossier. Sur sa fiche, appuyez sur **Edit** (« Modifier »), remplissez **Paid By** (« Payé par ») et le compte ou
   le **Mobile Money Number** (« Numéro Mobile Money »), puis enregistrez. Rouvrez ensuite la liste.
3. Appuyez sur **Download Excel** (« Télécharger en Excel ») ou sur **Download PDF** (« Télécharger le
   PDF »).

**Withheld for Others** (« Retenu pour des tiers ») nomme ce qui a été retenu à quelqu'un pour un tiers, par
exemple une saisie-arrêt. Il faut aussi le verser, à ce tiers.

> **Important:** La liste contient des coordonnées bancaires. Chaque téléchargement est inscrit au
> [Journal d'audit](#ctl-audit), avec le nom de la personne qui l'a fait.

[Vidéo : la liste de paie](video:emp4-pay-and-performance@02:11)

### Envoyer les bulletins {#pay-emails needs="MOD-17 approve"}

Les bulletins partent d'eux-mêmes par e-mail quand la paie devient **Paid** : vous n'avez rien à faire.
L'e-mail ne contient aucun montant : le bulletin est en pièce jointe. **Confirm Receipt** (« Confirmer la
réception »), dans l'e-mail, permet à la personne de dire qu'elle l'a reçu.

**Payslip Emails** (« Envoi des bulletins »), sur la page, compte les bulletins envoyés et confirmés, et
nomme les personnes qui n'ont pas pu être jointes. Praxis utilise le **Work Email** (« E-mail professionnel ») de
leur fiche, jamais le **Personal Email** (« E-mail personnel »). Ajoutez-le, puis appuyez sur **Send Payslips**
(« Envoyer les bulletins »). Seules les personnes qui n'ont pas eu le leur le reçoivent. En mode TEST, personne ne
reçoit rien.

Pour quelqu'un sans e-mail, ouvrez son bulletin, appuyez sur **Payslip PDF** (« Bulletin PDF »), et imprimez-le.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| A deduction in this payroll was paused or cancelled after it was computed: *names*. | Les montants ont été approuvés avec cette retenue | Reprenez la retenue, ou rejetez la paie et relancez-la |
| You submitted this payroll, so someone else must approve it. (« Vous avez soumis cette paie : une autre personne doit l'approuver. ») | Personne n'approuve une paie qu'il a envoyée | Demandez à une autre personne qui approuve la paie |
| Validated, but its payment is not requested yet: *reason* (« Validée, mais son paiement n'est pas encore demandé : *motif* ») | La paie est valable, et sa demande de décaissement n'a pas pu être faite | Réglez ce que dit le motif, puis appuyez sur **Request Payment** sur la paie |
| The payroll was not posted (« La paie n'a pas été comptabilisée ») | La comptabilité l'a refusée, pour la raison donnée. Rien n'a changé | Donnez la raison à votre comptable, puis validez de nouveau |
| Validated. The payslips are not sealed: you have not been given this company's seal. (« Validé. Les bulletins ne sont pas scellés : le cachet de cette société ne vous a pas été confié. ») | La paie est valable. Les bulletins ne portent pas de cachet | Demandez à la personne qui gère les signatures de vous donner le cachet ([Cachets des sociétés](#ws-company-seals)) |
| The Pay List is ready once the payroll is validated. | Les montants peuvent encore changer | Validez d'abord |
| Not posted to the ledger. This run was validated without its ledger entry. (« Non comptabilisée ») | Le mois est validé et n'est pas encore comptabilisé | Appuyez sur **Post to the Ledger** (« Comptabiliser ») |
| Not posted to the ledger. *Month* is before your books start on *date*. | Vos comptes dans Praxis commencent après ce mois | Rien. Votre comptable le compte dans les soldes d'ouverture |

## Quand une paie est fausse {#pay-wrong screen=/hr/payroll}

Ce que vous pouvez faire dépend d'une question : quelqu'un a-t-il déjà été payé ?

| Où elle en est | Que faire |
|---|---|
| **Open** ou **Computed** (« Calculée ») | Corrigez le salaire, la présence ou la retenue, puis appuyez sur **Recompute** (« Recalculer ») |
| **Submitted** (« Soumise ») ou **Approved** (« Approuvée ») | [Rejetez-la](#pay-approve), corrigez, puis relancez le mois. Si elle est revenue à **Computed**, appuyez sur **Recompute** |
| **Validated** (« Validée »), rien de payé | [Annulez-la et refaites-la](#pay-cancel) |
| **Validated**, et une partie est payée | Attendez. Elle ne peut plus être annulée, et ne peut être corrigée qu'une fois **Paid** |
| **Paid** (« Payée ») | [Corrigez le prochain bulletin de la personne](#pay-correct). Un bulletin payé ne change jamais |

### Annuler une paie validée {#pay-cancel needs="MOD-17 approve"}

1. Ouvrez la paie. Elle indique **Validated**.
2. Appuyez sur les trois points, puis sur **Cancel This Payroll** (« Annuler cette paie »). ![L'annulation d'une paie](shot:pay-cancel)
3. Écrivez le **Reason** (« Motif »). Il reste sur la paie.
4. Appuyez sur **Cancel This Payroll**.

L'écriture comptable est contre-passée, la demande de décaissement est rejetée, les bulletins sont retirés, et
ce qui avait été pris pour les avances est de nouveau dû. Le mois est **Open** : corrigez ce qui était faux,
puis calculez-le. Il est soumis et approuvé de nouveau, comme toute paie.

Les employés ne sont pas informés, et ils ont pu lire un bulletin qui n'est plus là : dites-le-leur vous-même.

Si une partie en a déjà été payée, Praxis refuse. Attendez que la paie indique **Paid**, puis [corrigez le
bulletin suivant](#pay-correct).

[Vidéo : annuler une paie avant le paiement](video:emp4-pay-and-performance@02:33)

### Corriger la paie de quelqu'un après le paiement {#pay-correct needs="MOD-17 approve"}

1. Ouvrez la paie payée depuis **Run History** (« Historique ») et appuyez sur le nom de la personne.
2. Appuyez sur **Correct This Pay** (« Corriger cette paie »). ![La correction d'une paie déjà payée](shot:pay-correct)
3. Sous **What Was Wrong** (« Ce qui était faux »), choisissez :
   - **Paid too little: pay the rest** (« Payé trop peu : verser le reste »), et saisissez le montant brut
     dû, c'est-à-dire avant la CNPS et les impôts. Il est imposé comme du salaire.
   - **Paid too much: take it back** (« Payé en trop : le reprendre »), et saisissez le montant et le nombre
     de mois.
4. Écrivez le **Reason**, puis appuyez sur **Correct on the Next Payslip** (« Corriger sur le prochain
   bulletin »).

Le bulletin suivant porte une ligne qui nomme le mois corrigé. Praxis ne prévient pas la personne : dites-le-lui
vous-même.

Une erreur dans la correction ? Tant que la paie suivante n'est pas validée :

- Un montant dû se retire sur le même bulletin, avec **Take Back** (« Retirer »), puis **Take Back Arrears**
  (« Retirer le rappel »). Pour le changer, corrigez de nouveau la paie : le nouveau montant remplace le premier.
- Un trop-perçu est une retenue : [annulez-la](#pay-deduction-change) sur **Deductions** (« Retenues »).

[Vidéo : corriger un bulletin déjà payé](video:emp4-pay-and-performance@02:40)

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| This payroll is already paid. Correct it on the employee's next payslip instead. (« Cette paie est déjà payée. Corrigez-la plutôt sur le prochain bulletin de l'employé. ») | L'argent est parti | [Corrigez le bulletin suivant](#pay-correct) |
| This payroll is not paid yet. Cancel it and run it again instead. (« Cette paie n'est pas encore payée. Annulez-la et relancez-la plutôt. ») | La paie n'est pas payée en entier | Si rien n'est payé, [annulez-la](#pay-cancel). Si une partie est payée, attendez qu'elle indique **Paid** |
| Arrears for *month* were already paid to *name*. | Le montant dû pour ce mois est déjà parti | Rien, sauf si davantage est dû : mettez-le alors sur un mois plus récent |
| You cannot correct your own pay. Ask somebody else who approves payroll. (« Vous ne pouvez pas corriger votre propre paie. Demandez à une autre personne qui approuve la paie. ») | C'est votre bulletin | Demandez à un collègue |
| *Name* left before *month*, so no payroll will pay this. | La personne n'aura pas de prochain bulletin | Payez-la avec une demande de décaissement |

## Retenues {#pay-deductions screen=/hr/payroll?tab=deductions}

Tout ce que la paie retire du net de quelqu'un est ici, avec ce qui reste à reprendre. Les demandes que les
employés envoient depuis Mon dossier RH sont en haut.

![Les demandes d'avance et les retenues](shot:pay-deductions)

| Élément | Ce qu'il montre |
|---|---|
| **Advance Requests** (« Demandes d'avance ») | Ce que des collègues ont demandé. **To Decide** (« À décider ») vous attend. **Not Signed Yet** (« Pas encore signée ») les attend, eux |
| **Outstanding** (« Reste dû ») | Tout ce qui reste dû |
| **Next Payroll Takes** (« Prélevé à la prochaine paie ») | Ce que la prochaine paie reprend |
| **All Deductions** (« Toutes les retenues »), **Active** (« Actives ») | Chaque retenue, et celles que la paie prélève |
| **On Hold** (« En pause ») | Les retenues suspendues |
| **Not Paid Out** (« Non versée ») | Les avances acceptées dont la personne n'a pas reçu l'argent |
| **Without Authority** (« Sans fondement ») | Les retenues sans accord signé ni décision de justice |
| **Settled** (« Soldées »), **Cancelled** (« Annulées ») | Celles reprises en entier, et celles arrêtées définitivement |

À partir de **All Deductions**, chaque total filtre la liste quand vous appuyez dessus. Vous pouvez aussi
chercher un nom, ou choisir un **Kind** (« Type »). Appuyez sur une retenue pour l'ouvrir : tout se fait dans sa
fenêtre.

Deux colonnes de la liste demandent une explication :

| Colonne | Ce qu'elle dit |
|---|---|
| **Money** (« Finances ») | Si la personne a reçu l'argent : **Not Paid Out** (« Non versée »), **Payment Asked** (« Paiement demandé », une demande de décaissement attend), **Part Paid Out** (« Versée en partie »), **Paid Out** (« Versée »), ou **Not Needed** (« Non requis ») quand il n'y a rien à remettre, par exemple pour un dommage |
| **Authority** (« Fondement ») | Ce qui vous permet de prendre l'argent : **On File** (« Enregistré ») quand un fondement juridique est noté, **No Instrument** (« Pas d'acte signé ») sans accord signé, **No Court Order** (« Pas de décision de justice ») sans décision d'un tribunal |

Il y en a sept types :

| Type | Ce que c'est |
|---|---|
| **Salary Advance** (« Avance sur salaire ») | De l'argent prêté, repris sur quelques mois |
| **Acompte** | Une paie déjà gagnée, versée plus tôt. Elle est reprise en entier sur le bulletin suivant |
| **Staff Loan** (« Prêt au personnel ») | Un prêt plus important, sur plus de mois |
| **Damage Recovery** (« Réparation d'un dommage ») | Le coût d'une chose cassée ou perdue |
| **Overpayment** (« Trop-perçu ») | Une paie versée par erreur |
| **Court Attachment** (« Saisie-arrêt ») | Ce qu'un tribunal vous ordonne de retenir |
| **Other** (« Autre ») | Toute autre chose, avec son motif |

Trois règles viennent de la loi, et Praxis les respecte :

- Une amende est interdite. Retirer de la paie pour punir n'est pas permis.
- Les retenues d'un mois réunies ne prennent jamais plus que la part de la paie permise par la loi. Ce qui
  n'entre pas attend. Un acompte ne compte pas dans cette limite : il est repris en entier.
- Reprendre de l'argent demande un papier : un accord signé par l'employé, ou une décision de justice. Sans
  lui, Praxis vous avertit et la retenue s'applique quand même.

> **Tip:** La paie ne reprend rien pour une avance tant que l'argent n'a pas été versé. Si une avance
> n'apparaît pas sur le bulletin, regardez **Money** sur sa ligne.

[Vidéo : les avances et les retenues](video:emp4-pay-and-performance@03:02)

### Répondre à une demande d'avance {#pay-advance-decide needs="MOD-17 approve"}

L'employé choisit le montant et les mois dans Mon dossier RH, et signe l'accord ([Demandes
d'avance](#ws-my-hr-advance-requests)).

1. Ouvrez [People & HR · Payroll](/hr/payroll?tab=deductions) sur **Deductions**.
2. Appuyez sur **Agreement** (« Accord ») pour lire ce qu'il a signé.
3. Appuyez sur **Approve** (« Approuver »), puis sur **Approve Advance** (« Approuver l'avance »). Ou
   appuyez sur **Decline** (« Refuser ») et écrivez pourquoi : l'employé le lit.
   ![L'approbation d'une avance](shot:pay-advance-approve)

L'approbation fait trois choses : l'employé est informé, la retenue est créée avec l'accord signé, et une
demande de décaissement est faite pour l'argent. Cette demande est approuvée et payée comme les autres ([Suivre
le paiement](#pay-pay)). Vous n'avez rien d'autre à faire. Une approbation ne se reprend pas.

La paie reprend la première part à partir du mois écrit dans l'accord, une fois l'argent versé.

[Vidéo : accorder une avance sur un téléphone](video:emp4-pay-and-performance@03:19)

### Enregistrer une avance vous-même {#pay-advance-new needs="MOD-17 approve"}

À utiliser quand l'accord a été fait sur papier.

1. Sur **Deductions**, appuyez sur **Record an Advance** (« Enregistrer une avance »). ![Le formulaire d'avance](shot:pay-advance-new)
2. Choisissez l'**Employee** (« Employé ») et le **Kind** (« Type »), et saisissez l'**Amount (XAF)**
   (« Montant (XAF) »).
3. Indiquez **Over How Many Months** (« Sur combien de mois »), et le mois de départ. Un acompte n'a pas de
   mois : il est repris en une fois.
4. Si la personne a déjà l'argent, cochez **The money was already handed over** (« L'argent a déjà été
   remis ») et donnez la date.
5. Ajoutez le scan sous **Signed Agreement** (« Accord signé »). Un acompte n'en a pas besoin.
6. Appuyez sur **Record Advance** (« Enregistrer l'avance »). L'avance s'ouvre.
7. Si la personne n'a pas encore l'argent, appuyez sur **Request Payment** (« Demander le paiement ») dans sa
   fenêtre. Une demande de décaissement est faite, à approuver et à payer.

Praxis ne prévient pas la personne. Elle voit l'avance dans Mon dossier RH, sous **Advances and Deductions**
(« Avances et retenues »).

[Vidéo : une avance accordée sur papier](video:emp4-pay-and-performance@03:13)

### Enregistrer une retenue {#pay-deduction-new needs="MOD-17 approve"}

1. Sur **Deductions**, appuyez sur **Record a Deduction** (« Enregistrer une retenue »).
2. Choisissez l'**Employee** et le **Kind**, saisissez l'**Amount (XAF)**, et indiquez sur combien de mois.
3. Écrivez le **Reason** (« Motif ») avec des mots simples. L'employé le demandera, et un inspecteur du
   travail peut le lire.
4. Choisissez le **Legal Basis** (« Fondement juridique ») : **Voluntary Assignment** (« Cession
   volontaire ») quand l'employé a signé, **Court Order** (« Ordonnance du tribunal ») quand un juge a
   décidé. Donnez sa référence et ajoutez le scan sous **Evidence** (« Preuves »).
5. Appuyez sur **Record Deduction** (« Enregistrer la retenue »).

La retenue est **Active** tout de suite, et la paie prend sa première part le mois que vous avez choisi. Praxis
ne prévient pas la personne : dites-le-lui vous-même avant son bulletin. Elle la voit dans Mon dossier RH, sous
**Advances and Deductions**.

### Modifier, suspendre ou annuler une retenue {#pay-deduction-change needs="MOD-17 approve"}

Appuyez sur la retenue dans la liste pour l'ouvrir.

- Pour changer les mois, le montant pris chaque mois ou le départ, modifiez-les dans la fenêtre, puis appuyez
  sur **Save** (« Enregistrer »).
- Pour l'arrêter un temps, appuyez sur les trois points, puis sur **Pause** (« Suspendre »). Appuyez au même
  endroit sur **Resume** (« Reprendre ») quand elle doit continuer.
- Pour l'arrêter définitivement, appuyez sur les trois points, puis sur **Cancel Deduction** (« Annuler la
  retenue »), et écrivez le motif. Ce qui a été pris reste pris. Si la personne avait déjà l'argent, elle
  garde ce qui reste.
- Pour ajouter plus tard l'accord signé ou la décision de justice, choisissez le **Legal Basis**
  (« Fondement juridique »), ajoutez le scan sous **Evidence** (« Preuves »), puis appuyez sur **Save**.
- Si vous avez remis l'argent vous-même, hors de Praxis, appuyez sur les trois points, puis sur **Mark as
  Paid Out** (« Marquer comme versée »), et donnez le jour.

Changer les mois d'une retenue en pause propose **Save and Activate** (« Enregistrer et activer ») : les
changements sont enregistrés, et la paie la prend de nouveau. Une retenue annulée, ou reprise en entier, ne peut
plus être modifiée.

Personne n'est informé de ces changements : dites-le vous-même à la personne. Un changement après le calcul de la
paie demande un **Recompute** (« Recalculer »).

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| No signed instrument on file (« Aucun acte signé au dossier ») | La retenue n'a ni accord ni décision de justice | Ouvrez la retenue, choisissez son **Legal Basis** et ajoutez le document sous **Evidence**, ou continuez en sachant qu'elle peut être contestée |
| These instalments never clear the deduction. (« Ces échéances ne soldent jamais la retenue. ») | Le montant mensuel est trop petit pour le nombre de mois | Augmentez l'un des deux |
| The first deduction month on this agreement has passed. Decline it and ask the employee to request again. (« Le premier mois de retenue de cet accord est passé. Refusez-le et demandez à l'employé de refaire sa demande. ») | La demande a attendu trop longtemps | Appuyez sur **Decline** (« Refuser »), dites pourquoi, et demandez-lui d'en envoyer une nouvelle |
| You cannot approve your own advance. Ask somebody else who approves payroll. (« Vous ne pouvez pas approuver votre propre avance. Adressez-vous à une autre personne qui approuve la paie. ») | C'est vous qui avez fait la demande | Demandez à un collègue |
| Approved, but the payment was not requested: *reason* (« Approuvée, mais le paiement n'a pas été demandé : *motif* ») | L'avance est accordée, et sa demande de décaissement n'a pas pu être faite | Réglez ce que dit le motif, ouvrez l'avance, puis appuyez sur **Request Payment** |
| A payment request *number* already covers this advance. Marking it as paid outside would pay it twice. | L'argent a déjà été demandé | Laissez payer cette demande |
| You cannot record an advance for yourself. Ask somebody else who approves payroll. (« Vous ne pouvez pas enregistrer une avance pour vous-même. Adressez-vous à une autre personne qui approuve la paie. ») | C'est la vôtre | Demandez à un collègue |
| Deductions waiting for a schedule (« Retenues en attente d'un échéancier ») | Une ou plusieurs retenues sont en pause. La paie ne prend rien pour celles-là, et continue avec toutes les autres | Ouvrez chacune. Appuyez sur **Resume**, ou sur **Save and Activate** après un changement, quand elle doit continuer |

## Évaluations {#hr-appraisals screen=/hr/appraisals}

L'écran des évaluations est celui où les RH mènent les évaluations de performance. Une campagne donne à
chaque personne concernée un ensemble d'indicateurs. Chacun se note, puis les notes de son responsable sont
saisies, et le résultat lui est communiqué. Une prime peut suivre, versée avec la paie suivante.

![L'écran des évaluations](shot:hr-appraisals)

| Élément | Ce qu'il montre |
|---|---|
| **Templates** (« Modèles ») | Les modèles d'indicateurs, un par intitulé de poste ([Modèles d'indicateurs](#hr-appraisal-templates)) |
| **New Round** (« Nouvelle campagne ») | Lance une campagne ([Lancer une campagne](#hr-appraisal-new-round)) |
| **Appraisals** (« Évaluations »), **Succession Plans** (« Plans de succession ») | Les deux vues de la page. La seconde est expliquée dans [Plans de succession](#hiring-succession) |
| **Rounds** (« Campagnes ») | Les six dernières campagnes : l'étape, la période, combien de personnes sont *self-assessed* (« auto-évalués » : elles se sont notées) et combien sont *settled* (« traitées » : elles ont pris acte de leur évaluation, ou reçu leur réponse). **Show All** (« Afficher ») fait venir les plus anciennes |
| **Reviews** (« Évaluations ») | Sur une campagne : ouvre la liste de ses personnes, chacune avec le statut de son évaluation. **Hide Reviews** (« Masquer les évaluations ») la referme |
| **Ratings** (« Notes ») | Chaque indicateur noté : la personne, la note sur 5, son score pondéré et une éventuelle prime. Les totaux **No Reward** (« Sans prime »), **Reward to Be Paid** (« Prime à payer ») et **Reward Paid** (« Prime payée ») filtrent la liste. Appuyez sur une ligne pour ouvrir l'évaluation |

| Mot | Ce que c'est |
|---|---|
| Campagne | Une série d'évaluations, sur une période, pour tout le monde ou pour certaines personnes |
| Indicateur (« KPI » en anglais) | Une chose sur laquelle une personne est notée |
| Poids | Ce que l'indicateur compte dans le résultat. Les poids d'une personne totalisent 100 % |
| **Evidence** (« Données ») | Une note que Praxis calcule d'après ce qu'il a enregistré, par exemple les jours d'arrivée en retard |
| Résultat global | Le résultat de l'évaluation, sur 5 : chaque note, comptée selon son poids |
| Les mots à côté | À partir de 4,5 *Outstanding* (« Exceptionnel »), de 3,5 *Exceeds expectations* (« Dépasse les attentes »), de 2,5 *Meets expectations* (« Répond aux attentes »), de 1,5 *Below expectations* (« En dessous des attentes »), et *Unsatisfactory* (« Insuffisant ») en dessous |

Une campagne passe par quatre étapes, dans cet ordre, sans jamais revenir :

| Étape | Ce qui se passe |
|---|---|
| **Open** (« Ouverte ») | Chaque personne de la campagne se note. Les RH peuvent encore modifier les indicateurs de chacun |
| **Scoring** (« Notation ») | Les auto-évaluations sont verrouillées. Les notes sont saisies et chaque évaluation est soumise |
| **Released** (« Publiée ») | Chaque personne voit son résultat et en est informée. Elle en prend acte ou dit son désaccord, dans Mon dossier RH |
| **Closed** (« Clôturée ») | Aucune étape ne suit. Une personne qui n'a pas répondu le peut encore |

Chaque responsable hiérarchique note les personnes qui lui sont rattachées, depuis son propre **My HR**
(« Mon dossier RH »), et personne d'autre ([Noter votre équipe](#ws-rate-team)). Il est informé quand la notation
commence. Les Ressources humaines peuvent noter tout le monde, et elles seules changent les indicateurs,
font avancer la campagne et publient les résultats.

> **Tip:** Avant **Start Scoring**, vérifiez que chacun a le bon responsable sous **Reports To**
> (« Rend compte à ») sur sa fiche. Une personne sans responsable hiérarchique est notée par les RH.

Qui est informé, et ce qui peut être annulé :

| Quand vous | Qui est informé | Peut-on revenir en arrière ? |
|---|---|---|
| Lancez une campagne | Chaque personne concernée qui a un accès | Non : une campagne ne se supprime pas. On peut en retirer des personnes une par une |
| Commencez la notation | Chaque responsable hiérarchique, avec le nombre de personnes à noter | Non |
| Soumettez une évaluation | Personne | Oui, avant la publication : **Send Back to Draft** (« Remettre en brouillon ») |
| Remettez une évaluation en brouillon | Personne, pas même le responsable. Dites-le-lui vous-même | Soumettez-la de nouveau |
| Retirez quelqu'un de la campagne | Personne | Non : ses indicateurs, ses notes, son évaluation et sa prime non payée sont supprimés |
| Publiez | Chaque personne de la campagne qui a un accès, et les RH | Non |
| Répondez à un désaccord | L'employé | Non : vous répondez une seule fois |
| Clôturez la campagne | Personne | Non |
| Recommandez une prime | Personne. La personne la voit sur son bulletin | Oui, tant qu'une paie validée ne l'a pas versée |

### Lancer une campagne {#hr-appraisal-new-round needs="MOD-13 approve"}

1. Ouvrez [People & HR · Appraisals](/hr/appraisals).
2. Appuyez sur **New Round** (« Nouvelle campagne »). ![Le formulaire de nouvelle campagne](shot:hr-appraisal-new-round)
3. Remplissez le formulaire :

   | Champ | Ce qu'il faut saisir | Obligatoire |
   |---|---|---|
   | **Round Name** (« Nom de la campagne ») | Ce que les gens verront, par exemple `Annual review 2026` | Oui |
   | **Period Starts** (« Début de la période ») | Le premier jour couvert par la campagne, `01/01/2026` | Oui |
   | **Period Ends** (« Fin de la période ») | Le dernier jour couvert par la campagne, `31/12/2026` | Oui |
   | **Who Is In It** (« Qui est concerné ») | **Everyone** (« Tout le monde »), **Some Departments** (« Certains départements », cochez chacun) ou **Picked People** (« Personnes choisies », trouvez chaque personne avec **Add Person**, « Ajouter une personne ») | Oui |

4. Appuyez sur **Start Round** (« Lancer la campagne »). Praxis indique combien de personnes seront
   informées. Vérifiez le nombre, puis confirmez.
5. Lisez les notes qui suivent :
   - **Templates added for new roles** (« Modèles ajoutés pour de nouveaux postes ») : les postes qui
     n'avaient pas de modèle, complétés depuis la bibliothèque des postes. Vérifiez-les dans
     [Modèles d'indicateurs](#hr-appraisal-templates).
   - **On the company default** (« Sur le modèle par défaut de l'entreprise ») : les personnes sans intitulé
     de poste, ou dont le poste n'a pas de modèle. Elles reçoivent les indicateurs du modèle par défaut.
6. Appuyez sur **Done** (« Terminé »).

Les indicateurs de chaque personne sont copiés depuis le modèle de son intitulé de poste au lancement de la
campagne. Modifier un modèle ensuite ne change pas une campagne déjà lancée.

[Vidéo : une campagne et ses étapes](video:emp4-pay-and-performance@03:37)

### Modifier les indicateurs de quelqu'un {#pay-round-kpis needs="MOD-13 edit"}

Seulement tant que la campagne est **Open**.

1. Sur la campagne, appuyez sur **Reviews**, puis sur le nom de la personne.
2. Sur la page qui s'ouvre, appuyez sur **Add KPI** (« Ajouter un indicateur ») pour lui en donner un de plus,
   remplissez-le, puis appuyez sur **Add** (« Ajouter »). Appuyez sur la croix à côté d'un indicateur pour le
   retirer, ou saisissez un autre poids.
3. Ramenez les poids à 100 %. La notation ne commence pas tant que ceux de tous n'y sont pas.

### Faire passer une campagne à l'étape suivante {#hr-appraisal-stage needs="MOD-13 approve"}

1. Ouvrez [People & HR · Appraisals](/hr/appraisals).
2. Sur la campagne, appuyez sur le bouton de l'étape suivante :
   - **Start Scoring** (« Commencer la notation ») sur une campagne ouverte. Les poids de chacun
     doivent totaliser 100 %.
   - **Release** (« Publier ») sur une campagne en cours de notation. Chaque évaluation doit d'abord être
     soumise.
   - **Close Round** (« Clore la campagne ») sur une campagne publiée. Répondez d'abord à chaque désaccord :
     cherchez **Disputed** (« Contestée ») sous **Reviews**.
3. Lisez ce qu'il fait, puis appuyez de nouveau sur le même bouton dans la confirmation.

> **Important:** Une campagne ne fait qu'avancer. Une fois publiée, chacun voit son résultat. Rien ne vous
> avertit quand vous la clôturez avec un désaccord encore ouvert : ensuite, seules les RH peuvent le retrouver et
> y répondre.

### Noter une campagne d'après les données {#hr-appraisal-score needs="MOD-13 edit"}

Un indicateur noté d'après les données, par exemple **Punctuality** (« Ponctualité ») ou **Prospects Gained**
(« Prospects gagnés »), peut être calculé pour tout le monde en une fois.

1. Ouvrez [People & HR · Appraisals](/hr/appraisals).
2. Sur une campagne ouverte, ou en cours de notation, appuyez sur **Score From Evidence** (« Noter d'après
   les données »).
3. Une ligne indique combien d'indicateurs ont été notés, et combien ont été laissés tels quels.

Les chiffres vont sous **Evidence** (« Données ») dans chaque évaluation. C'est une proposition. Une note
donnée par une personne n'est jamais remplacée, et une évaluation soumise n'est pas touchée : vous pouvez
donc appuyer de nouveau sans risque.

[Vidéo : noter à partir des données](video:emp4-pay-and-performance@03:50)

### Noter l'évaluation d'une personne {#hr-appraisal-review needs="MOD-13 edit"}

1. Sur une campagne en **Scoring**, appuyez sur **Reviews** (« Évaluations »), puis sur le nom de la
   personne. Son évaluation s'ouvre sur sa propre page.
   ![Une évaluation en cours de notation](shot:pay-review)
2. Pour chaque indicateur, lisez **Self** (« Auto-évaluation », sa propre note) et **Evidence** (« Données », ce que disent
   les données).
3. Saisissez votre note dans **Rating** (« Note »). Si vous laissez le champ vide, la note des données
   est utilisée.
4. Si votre note n'est pas celle que donnent les données, **Why differ from the evidence?** (« Pourquoi
   s'écarter des données ? ») s'ouvre. Écrivez une courte raison, puis appuyez sur **Save Rating**
   (« Enregistrer la note »). La ligne indique alors **Set by a person** (« Fixée par une personne ») au lieu de
   **From the evidence** (« D'après les données »). La croix à côté de votre note l'efface, et la note des données
   compte de nouveau.
5. Si un indicateur indique **Reached** (« Atteint »), saisissez le chiffre atteint par la personne. Sa note est
   calculée à partir de l'objectif.
6. Sous **Manager's Comments** (« Commentaires du responsable »), écrivez ce qui s'est bien passé, ce qui
   demande de l'attention et la suite. Le texte est enregistré quand vous quittez le champ. **Draft with
   AI** (« Rédiger avec l'IA ») vous donne un premier texte à modifier.
7. Appuyez sur **Submit Review** (« Soumettre l'évaluation »). Chaque indicateur doit avoir une note.

Quand des indicateurs ont une note basse, l'évaluation les nomme, avec les [formations](#hiring-trainings) à venir.

La personne ne voit rien avant la publication de la campagne. D'ici là, quelqu'un qui peut approuver les
évaluations peut ouvrir l'évaluation, appuyer sur les trois points, puis sur **Send Back to Draft** (« Remettre
en brouillon ») pour la corriger, ou sur **Take Out of the Round** (« Retirer de la campagne ») pour une personne qui ne devrait
pas y être.

[Vidéo : noter le travail de quelqu'un](video:emp4-pay-and-performance@04:10)

### Répondre à une personne en désaccord {#pay-dispute needs="MOD-13 edit"}

Après la publication, une personne peut prendre acte de son évaluation ou dire pourquoi elle n'est pas
d'accord. Les RH et la personne qui a soumis l'évaluation sont informés aussitôt, et elle indique **Disputed**
(« Contestée »).

1. Sur la campagne, appuyez sur **Reviews**, puis sur le nom marqué **Disputed**.
   ![La réponse à un désaccord](shot:pay-dispute)
2. Lisez ce que la personne a écrit.
3. Si elle a raison, corrigez d'abord la note dans le tableau.
4. Écrivez **Your Answer** (« Votre réponse »), appuyez sur **Answer and Finalise** (« Répondre et
   finaliser »), puis sur **Send the Answer** (« Envoyer la réponse »).

L'évaluation devient **Finalised** (« Finalisée »), et la personne lit votre réponse dans Mon dossier RH. Vous
répondez une seule fois : parlez-en avec elle avant d'écrire.

[Vidéo : répondre à un désaccord](video:emp4-pay-and-performance@04:42)

### Recommander une prime {#hr-appraisal-reward needs="MOD-13 approve"}

1. Ouvrez [People & HR · Appraisals](/hr/appraisals).
2. Sous **Ratings** (« Notes »), appuyez sur la ligne de la personne. Son évaluation s'ouvre.
3. Dans la colonne **Reward** (« Prime »), appuyez sur **Recommend Reward** (« Recommander une prime ») sur
   l'indicateur.
4. Saisissez le **Reward Amount (XAF)** (« Montant de la prime (XAF) »), et un **Label** (« Libellé ») à
   imprimer sur le bulletin si vous le souhaitez. Laissé vide, le bulletin imprime les mots affichés en gris,
   avec le nom de la campagne.
5. Appuyez sur **Recommend Reward**. La note affiche le montant et le mois qui le versera.

Personne d'autre ne doit l'approuver : la paie suivante la verse. Elle est ajoutée au salaire brut de la
personne, et imposée. Si ce mois est déjà calculé, ouvrez la paie et appuyez sur **Recompute**
(« Recalculer »). Personne n'est informé, et une prime donnée avant la publication peut arriver sur le bulletin
avant que la personne voie son évaluation.

Pour la modifier avant son versement, appuyez sur **Adjust Reward** (« Ajuster la prime »), puis changez le
montant ou appuyez sur **Withdraw Reward** (« Retirer la prime »). Une fois versée par une paie validée,
elle affiche **Paid** (« Payée »), avec le montant et le mois, et ne peut plus être modifiée.

[Vidéo : recommander une prime](video:emp4-pay-and-performance@05:01)

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| No active employee matches who you chose (« Aucun employé actif ne correspond à votre choix ») | Les départements ou les personnes choisis ne comptent personne d'actif. | Choisissez d'autres départements ou d'autres personnes. |
| This round would leave out *names*: they have no KPI template and the company default has no KPIs. (« Cette campagne laisserait de côté *noms* : aucun modèle d'indicateurs ne s'applique, et le modèle par défaut de l'entreprise n'a pas d'indicateur. ») | Certaines personnes n'auraient aucun indicateur. | Ajoutez des indicateurs au modèle par défaut dans [Modèles d'indicateurs](#hr-appraisal-templates), puis relancez la campagne. |
| The weights must add up to 100% before scoring starts. Correct them for *names*. (« Les poids doivent totaliser 100 % avant de commencer la notation. Corrigez-les pour *noms*. ») | Les indicateurs de quelqu'un pèsent plus ou moins que 100 %, ou l'un d'eux n'a pas de poids. | [Modifiez ses indicateurs](#pay-round-kpis), puis commencez la notation. |
| *n* reviews are still drafts. Submit them, then release the round. (« *n* évaluations sont encore en brouillon. Soumettez-les, puis publiez la campagne. ») | Des évaluations ne sont pas encore soumises. | Ouvrez chacune et appuyez sur **Submit Review**, puis publiez la campagne. |
| Rate every KPI before submitting. Still without a rating: *KPIs* (« Notez chaque indicateur avant de soumettre. Encore sans note : *indicateurs* ») | Ni vous ni les données n'avez donné de note. | Saisissez une note pour chacun. |
| Say why you differ from the evidence (« Dites pourquoi vous vous écartez des données ») | Votre note n'est pas celle calculée d'après les données, et vous n'avez pas donné de raison. | Écrivez une courte raison. |
| No attendance recorded (« Aucun pointage enregistré ») | Les données ne contiennent rien pour cet indicateur sur la période : il n'a pas de note calculée. | Notez-le vous-même. |
| This is your own review. Ask a colleague who may rate appraisals to do it. (« C'est votre propre évaluation. Demandez à un collègue autorisé à noter de le faire. ») | Personne ne note son propre travail. | Demandez à un collègue des RH. |
| The person has been able to read this review since the round was released, so it can no longer go back to draft (« La personne peut lire cette évaluation depuis la publication de la campagne : elle ne peut plus revenir en brouillon ») | La campagne est publiée. | Si la personne n'est pas d'accord, [corrigez la note quand vous répondez](#pay-dispute). |
| Praxis AI could not write a draft just now. Write your comment, or try again later. (« L'IA Praxis n'a pas pu rédiger de brouillon pour le moment. Écrivez votre commentaire, ou réessayez plus tard. ») | L'IA n'était pas disponible. | Écrivez le commentaire vous-même. |
| This reward was already paid in a validated payroll run and can't be changed (« Cette prime a déjà été payée dans une paie validée et ne peut plus être modifiée ») | La prime a été versée. | Rien. Une nouvelle prime peut être recommandée sur une autre note. |
| No appraisal rounds yet (« Aucune campagne d'évaluation pour le moment ») | Aucune campagne n'a été lancée. | Appuyez sur **New Round**. |

## Modèles d'indicateurs {#hr-appraisal-templates screen=/hr/appraisals}

Un modèle est l'ensemble des indicateurs qu'une campagne donne à tous ceux qui ont un même intitulé de poste : un
modèle par poste. Appuyez sur **Templates** (« Modèles ») sur l'écran des évaluations pour les ouvrir.

![Les modèles d'indicateurs](shot:hr-appraisal-templates)

| Élément | Ce qu'il montre |
|---|---|
| Le nom d'un modèle | Par exemple *Accountant* (« Comptable ») |
| **Default** (« Par défaut ») | Le modèle par défaut de l'entreprise : les indicateurs de toute personne dont le poste n'a pas de modèle, ou qui n'a pas d'intitulé de poste. Chaque entreprise en a un, nommé *Company Default* (« Modèle de l'entreprise ») tant que vous ne le renommez pas |
| L'intitulé de poste | Le poste auquel le modèle s'applique |
| **From the Role Library** (« De la bibliothèque des postes »), **Drafted by AI** (« Proposé par l'IA »), **Built In** (« Prédéfini ») | D'où vient le modèle. Sans aucune de ces mentions, quelqu'un de votre entreprise l'a écrit |
| Les indicateurs | Chaque indicateur, et son objectif avec son unité, par exemple *Books closed after month end (5 days)* |
| Le nombre de postes sans modèle | Les intitulés de poste de votre personnel qui n'ont pas encore de modèle, avec **Fill Now** (« Compléter maintenant ») |

[Vidéo : les objectifs de chaque métier](video:emp4-pay-and-performance@03:57)

### Ce qu'est un indicateur {#hr-appraisal-kpi}

Chaque indicateur a un poids, et les poids d'un modèle totalisent 100. Un indicateur est de l'un de ces
deux types :

| Type | Ce qu'il contient | Comment il est noté |
|---|---|---|
| **Number** (« Nombre ») | Un **Target** (« Objectif ») et son **Unit** (« Unité ») : **%**, **Minutes**, **Hours** (« Heures »), **Days** (« Jours »), **Count** (« Nombre de fois »), **XAF** ou **EUR**. Il se lit *Target 1 hour* ou *Target 80 %* | À la main, ou d'après les données quand **Scored From** en désigne une |
| **Words** (« Texte ») | **What Good Looks Like** (« Ce qui est attendu »), par exemple *Keeps clients informed of every delay* (« Informe les clients de chaque retard ») | À la main, sur la même échelle |

**Scored From** (« Noté d'après ») dit qui donne le premier chiffre :

| Choix | Ce qu'il lit |
|---|---|
| **Set by hand** (« Saisi à la main ») | Rien. Une personne le note |
| **Punctuality** (« Ponctualité ») | Les jours où la personne est arrivée en retard |
| **Absence** | Les jours où elle était absente sans raison |
| **Rule Breaches** (« Infractions au règlement ») | Les règles enfreintes et les sanctions reçues. La première ne coûte rien, et chacune des suivantes coûte un cinquième de l'échelle |
| **Training Completion** (« Formations suivies ») | Les séances de formation où elle était inscrite, et où elle est venue |
| **Target Attainment** (« Objectifs atteints ») | Le chiffre atteint, que vous saisissez dans l'évaluation, comparé à l'objectif |
| **Prospects Gained** (« Prospects gagnés ») | Les prospects dont elle est responsable, arrivés pendant la période |
| **Prospects Turned into Clients** (« Prospects devenus clients ») | Les prospects dont elle est responsable, devenus clients pendant la période |

### Compléter les postes sans modèle {#hr-appraisal-fill needs="MOD-13 edit"}

1. Ouvrez [People & HR · Appraisals](/hr/appraisals) et appuyez sur **Templates**.
2. Sous la note qui indique combien de postes n'ont pas de modèle, appuyez sur **Fill Now** (« Compléter
   maintenant »).
3. Une ligne nomme les modèles ajoutés. Chacun vient de la bibliothèque des postes, qui contient les indicateurs
   des postes courants. Un poste absent de la bibliothèque est proposé par l'IA Praxis à partir de son seul
   intitulé, puis conservé pour la prochaine fois.
4. Vérifiez chaque nouveau modèle, et changez ce qui ne convient pas à votre entreprise ([Modifier un modèle](#hr-appraisal-template-edit)).

Vous n'êtes pas obligé de les compléter d'abord : lancer une campagne complète les postes manquants de la
même façon.

### Ajouter un modèle avec Draft with AI {#hr-appraisal-template-new needs="MOD-13 edit"}

1. Ouvrez [People & HR · Appraisals](/hr/appraisals) et appuyez sur **Templates**.
2. Appuyez sur **New Template** (« Nouveau modèle »).
3. Choisissez le **Job Title** (« Intitulé du poste »), et saisissez un **Template Name** (« Nom du
   modèle »).
4. Appuyez sur **Draft with AI** (« Rédiger avec l'IA »). Les indicateurs se remplissent depuis la bibliothèque
   des postes ou, pour un poste qu'elle n'a pas, par l'IA Praxis. Une note indique lequel :
   **From the Role Library** ou **Drafted by AI**.
   ![Un modèle proposé par la bibliothèque des postes](shot:hr-appraisal-template-new)
5. Vérifiez chaque indicateur : changez son texte, son objectif, son unité ou son poids. Appuyez sur
   **Add KPI** (« Ajouter un indicateur ») pour en ajouter un, ou sur la croix à côté d'un indicateur pour le retirer.
6. Quand les poids indiquent **Weights total 100%** (« Les poids totalisent 100 % »),
   appuyez sur **Save Template** (« Enregistrer le modèle »). Rien n'est enregistré avant.

Pour écrire un modèle vous-même, passez **Draft with AI** et saisissez chaque indicateur. Si vous en avez déjà
saisi, Praxis demande avant qu'une proposition les remplace.

### Modifier un modèle {#hr-appraisal-template-edit needs="MOD-13 edit"}

1. Ouvrez [People & HR · Appraisals](/hr/appraisals) et appuyez sur **Templates**.
2. Appuyez sur **Edit** (« Modifier ») sur le modèle. ![La modification du modèle par défaut](shot:hr-appraisal-template-edit)
3. Pour chaque indicateur, choisissez **Number** ou **Words**, puis remplissez son objectif et son unité, ou ce
   qui est attendu.
4. Appuyez sur **Save Template** (« Enregistrer le modèle »).

Les campagnes déjà lancées gardent les indicateurs qu'elles ont reçus. Pour retirer un modèle, appuyez sur
**Delete** (« Supprimer »), puis sur **Delete Template** (« Supprimer le modèle »). Le modèle par défaut
ne peut pas être supprimé, et il reste le modèle par défaut.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Weights total 90%, not 100% (« Les poids totalisent 90 %, pas 100 % ») | Les poids ne totalisent pas 100. **Save Template** attend qu'ils le fassent. | Modifiez les poids. |
| There is already a template for that job title (« Il y a déjà un modèle pour ce poste ») | Chaque poste a un seul modèle. | Appuyez plutôt sur **Edit** sur le modèle existant. |
| Praxis AI could not draft this role just now. Add the KPIs by hand, or try again later. (« L'IA Praxis n'a pas pu rédiger ce poste pour le moment. Ajoutez les indicateurs à la main, ou réessayez plus tard. ») | L'IA n'était pas disponible. | Saisissez les indicateurs, ou réessayez plus tard. |
| No template was added: the role library has none for *roles* and Praxis AI could not draft them. | Ces postes ne sont pas dans la bibliothèque, et l'IA n'était pas disponible. | Ajoutez-les avec **New Template**. |
| The company default cannot be deleted (« Le modèle par défaut de la société ne peut pas être supprimé ») | Chaque entreprise garde un modèle par défaut. | Modifiez plutôt ses indicateurs. |

#### Voir aussi

- [Rémunération](#ws-my-hr-pay) : ce qu'un employé voit de ses bulletins
- [Évaluations](#ws-my-hr-reviews) : ce qu'un employé voit de son évaluation, et comment il y répond
- [Vous noter vous-même](#ws-rate-yourself) : la part de l'employé dans une campagne ouverte
- [Mettre à jour les taux pour une nouvelle loi de finances](#rates-where) : changer un taux de la CNPS ou
  d'un impôt

```legend pay-payroll
1: Le mois sur lequel travaille chaque société
2: Ouvre le mois
3: Lance un autre mois
4: Les taux de la CNPS et des impôts en vigueur
```

```legend pay-run
1: L'envoie pour approbation
2: La recalculer, ou la supprimer
3: Ce qu'il faut regarder d'abord
4: La CNPS, les impôts et le personnel
5: Ce qui a changé depuis le mois précédent
```

```legend pay-payslip
1: Le salaire, les indemnités et le temps non travaillé
2: La CNPS et les impôts
3: Les avances et les autres échéanciers
4: La personne suivante
5: Le document lui-même
```

```legend pay-validated
1: Ce qui a été demandé et ce qui est payé
2: Si ce n'est pas zéro, demandez le paiement
3: La liste de paie, ou l'annulation de cette paie
```

```legend pay-list
1: Pas de compte au dossier : ajoutez-le d'abord
2: À verser à un tiers
3: La liste en tableur
4: La liste à imprimer
```

```legend pay-cancel
1: Pourquoi. Le motif reste sur la paie
2: Le mois s'ouvre de nouveau
```

```legend pay-correct
1: Payé trop peu, ou payé en trop
2: L'employé le demandera
3: Ajoute une ligne au bulletin suivant
```

```legend pay-deductions
1: Accepte ce que l'employé a signé
2: Lire ce qu'il a signé
3: De l'argent prêté à quelqu'un
4: De l'argent repris pour une raison
5: Ce que la prochaine paie reprend
```

```legend pay-advance-approve
1: Crée la retenue et demande aux Finances de payer
```

```legend pay-advance-new
1: Avance, prêt ou acompte
2: Le premier mois de reprise
3: Les Finances ne sont pas sollicitées
4: Le papier signé par l'employé
```

```legend hr-appraisals
1: Les modèles d'indicateurs
2: Lance une campagne
3: Les personnes de la campagne
4: Fait avancer la campagne
5: Versée avec la paie suivante
```

```legend hr-appraisal-new-round
1: Ce que les gens verront
2: La période couverte par la campagne
3: Tout le monde, certains départements ou des personnes choisies
4: Lance la campagne, après votre confirmation
```

```legend pay-review
1: Sa propre note
2: Ce que disent les données
3: La vôtre
4: Un premier texte pour le commentaire
5: Fige les notes
```

```legend pay-dispute
1: Ce que la personne a écrit
2: Elle la lit dans Mon dossier RH
3: Corrigez-la d'abord si elle a raison
4: Vous répondez une seule fois
```

```legend hr-appraisal-templates
1: Ajoute un modèle pour un poste
2: Complète chaque poste sans modèle
3: Les indicateurs de toutes les autres personnes
```

```legend hr-appraisal-template-new
1: Le poste
2: Remplit les indicateurs du poste
3: L'origine des indicateurs
4: L'unité de l'objectif
```

```legend hr-appraisal-template-edit
1: Un nombre ou du texte
2: L'objectif
3: Son unité
4: Noté à la main ou d'après les données
5: Un indicateur en texte
```
