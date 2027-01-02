---
title: Comptabilité
summary: Les comptes de votre entreprise. Passer et extourner une écriture, tenir le plan comptable, lire et contrôler chaque état, clôturer un mois, préparer une déclaration fiscale et la marquer comme déposée, et suivre ce que l'entreprise possède.
---

Accounting tient la comptabilité de votre entreprise : la trace écrite de chaque franc qui entre, qui sort, qui
est dû ou que l'entreprise possède. Praxis en écrit lui-même la plus grande partie, à partir du travail fait sur les
autres écrans. Ce chapitre dit ce qu'il écrit, ce qui reste à écrire par une personne, et comment lire et contrôler
le résultat.

Elle a cinq écrans : **Journals** (« Journaux »), **Chart of Accounts** (« Plan comptable »), **Statements**
(« États financiers »), **Tax Center** (« Déclarations fiscales ») et **Assets** (« Immobilisations »). Ils sont
dans le flux de travail **Transact** (« Finances »), sous **Accounting** (« Comptabilité »).

Un mot que vous ne connaissez pas, par exemple débit, journal ou amortissement, est expliqué dans
[Les mots de la comptabilité](#acc-words).

> **Important:** Presque tout ce qui est comptabilisé ne peut plus être effacé. Une erreur se corrige par une
> deuxième écriture, et les deux restent. Ce chapitre dit, avant chaque bouton, ce qu'il change et si l'on peut
> revenir en arrière. Entraînez-vous d'abord dans **TEST** : rien de ce que vous y faites n'atteint vos vrais comptes.

Quand ce chapitre dit votre comptable, il parle de la personne qui répond des comptes de l'entreprise : votre chef comptable, ou le
cabinet extérieur qui les prépare. Si c'est vous, la décision est à vous.

## Par où commencer {#acc-begin}

### Avant la première écriture {#acc-begin-setup}

Ces choses se font une seule fois, dans cet ordre.

1. Votre entreprise est enregistrée, avec son pays et sa devise, dans
   [Master Data · Corporate Entities](/master/corporate-entities). Praxis ouvre alors ses mois comptables : les
   douze mois de la première année, puis, chaque mois de décembre, les douze de l'année suivante. Personne n'a de
   mois à créer.
2. Ses comptes bancaires, ses caisses et ses portefeuilles Mobile Money existent dans
   [Master Data · Treasury](/master/treasury-accounts). Chacun reçoit son propre compte comptable
   ([Ajouter un compte](#mdm-account-new)).
3. Ses codes de taxe sont justes, dans [Master Data · Tax](/master/tax-jurisdictions). Ils décident du compte qui
   reçoit la TVA d'une facture ([Taxes](#mdm-tax)).
4. Ses comptes sont complets, dans [Accounting · Chart of Accounts](/accounting/chart-of-accounts). Les comptes
   standard de l'OHADA y sont déjà. Ajoutez ceux que votre comptable demande
   ([Ajouter un compte à vous](#acc-coa-new)).
5. Ses soldes d'ouverture sont écrits : ce que l'entreprise possédait et devait le jour où elle commence dans Praxis
   ([Écrire les soldes d'ouverture](#acc-opening)).

### Chaque jour, chaque mois, chaque année {#acc-begin-rhythm}

| Quand | Ce que fait le comptable |
|---|---|
| Chaque jour | Regarder [Accounting · Journals](/accounting/journals) : les écritures les plus récentes sont en premier. Vérifier que les factures, les encaissements et les paiements du jour y sont. Écrire à la main seulement ce que [Praxis n'écrit pas](#acc-by-hand) |
| Chaque semaine | Comparer les comptes bancaires avec leurs relevés, dans [Treasury · Reconciliation](/treasury/reconciliation) |
| Chaque mois | Comptabiliser l'amortissement du mois ([Comptabiliser un mois d'amortissement](#acc-asset-depreciate)). Contrôler la balance. Calculer les déclarations fiscales du mois ([Tax Center](#acc-tax)). Ensuite seulement, clôturer le mois ([Clôturer un mois](#acc-close)) |
| Chaque année | Écrire les écritures de fin d'année avec votre comptable. Calculer l'impôt sur le bénéfice. Lire le **Compte De Résultat** et le **Bilan** de toute l'année, puis clôturer le dernier mois |

> **Tip:** Commencez par un mois dans **TEST**. Passez une écriture, retrouvez-la dans la balance, extournez-la, et
> regardez de nouveau la balance. En dix minutes, vous aurez vu toute la comptabilité.

## Qui peut faire quoi {#acc-access}

Voici les rôles avec lesquels démarre une nouvelle entreprise. La vôtre peut les modifier dans
[Control · Roles](/control/roles). Un bouton que vous ne pouvez pas utiliser n'est pas affiché, sauf **Freeze** et
**Close** dans Statements, que tout le monde voit.

| Rôle | Journaux | Plan comptable | États financiers | Déclarations fiscales | Immobilisations |
|---|---|---|---|---|---|
| Accountant (le comptable) | Voir, écrire | Voir, ajouter, modifier | Voir, geler et clôturer les mois | Voir, calculer, marquer comme déposée, demander le paiement | Voir, ajouter, modifier, comptabiliser l'amortissement |
| Finance | Voir | Voir, ajouter, modifier | Voir | Voir, calculer, marquer comme déposée, demander le paiement | Voir, ajouter, modifier, comptabiliser l'amortissement |
| Super Admin | Voir | Voir, ajouter, modifier | Voir | Voir, calculer, marquer comme déposée, demander le paiement | Voir |
| Management (la direction) | Voir | Voir | Voir | Voir | Voir, céder une immobilisation |
| CEO | Tout | Tout | Tout | Tout | Tout |

Dans une nouvelle entreprise, deux choses sont réservées au CEO : **Reverse** sur une écriture dans Journals, et
**Approve** (« Approuver ») sur une déclaration fiscale. Si le comptable doit les faire, le CEO donne à son rôle le
droit **Approve** sur Journals ou sur Tax ([Modifier ce qu'un rôle peut faire](#ctl-role-access)).

Les autres, par exemple Sales ou Operations, ne voient pas du tout Accounting.

## Les mots de la comptabilité {#acc-words screen=/accounting/journals}

Chaque mot en une phrase simple. Certains mots français sont aussi sur les écrans anglais, parce que ce sont les noms
que les règles de l'OHADA utilisent.

### Les comptes et les écritures {#acc-words-books}

| Mot | Ce que c'est |
|---|---|
| Compte | Un tiroir avec un numéro, où l'on additionne les montants d'une même sorte : un pour la banque, un pour le carburant, un pour chaque client |
| **Chart of Accounts** | Le plan comptable : la liste de tous les comptes, avec leurs numéros |
| SYSCOHADA | Les règles comptables et les numéros de comptes utilisés au Cameroun et dans les autres pays de l'OHADA |
| Classe | Le premier chiffre du numéro d'un compte. Il dit de quelle sorte de compte il s'agit ([Les classes](#acc-coa-classes)) |
| Écriture | Un événement inscrit dans les comptes : une date, quelques mots, et au moins deux lignes |
| **Debit** et **Credit** (« Débit » et « Crédit ») | Les deux côtés d'une écriture. Le débit dit où l'argent ou la valeur est allé, le crédit dit d'où il vient. Ils ne veulent pas dire « mal » et « bien » |
| Équilibrée | Les débits d'une écriture font le même total que ses crédits. Praxis refuse une écriture qui n'est pas équilibrée |
| Solde d'un compte | Tout ce qui a été mis au débit, moins tout ce qui a été mis au crédit |
| Journal | Une liste d'écritures d'une même sorte, par ordre de date |
| Comptabiliser, **Validated** | L'écriture est inscrite pour de bon, et compte dans tous les états |
| Brouillon | Enregistrée, mais pas dans les comptes : aucun état ne la compte |
| Extourne, ou contre-passation | Une deuxième écriture, le contraire de la première, qui l'annule. Les deux restent |
| **Source Ref** | La pièce derrière une écriture : une facture, un reçu, un contrat |
| Le **Grand Livre** | Tous les mouvements d'un compte, par ordre de date, avec son solde après chacun |

### Les cinq journaux {#acc-words-journals}

| Code | Son nom | Ce qu'on y écrit |
|---|---|---|
| VT | Ventes | Les factures et les avoirs que vous envoyez aux clients |
| AC | Achats | Les factures de vos fournisseurs |
| BQ | Banque | L'argent qui entre et l'argent qui sort |
| PAIE | Paie | La paie du mois |
| OD | Opérations diverses | Tout le reste : amortissements, impôts, corrections. La plupart des écritures passées à la main vont ici |

### Les états {#acc-words-statements}

| Mot | Ce que c'est |
|---|---|
| **Trial Balance** | La balance générale : la liste de tous les comptes avec leur total au débit et leur total au crédit. C'est la première chose à contrôler |
| **Compte De Résultat** | Ce que l'entreprise a gagné et dépensé, et le bénéfice ou la perte |
| Charges | Ce que l'entreprise a dépensé : carburant, salaires, loyer, impôts |
| Produits | Ce que l'entreprise a gagné |
| HAO | Hors activités ordinaires : ce qui sort du travail habituel de l'entreprise, par exemple la vente d'un camion |
| Result | Le résultat : le bénéfice, ou la perte quand il a un signe moins |
| **Bilan** | Ce que l'entreprise possède et ce qu'elle doit, à un jour donné |
| Actif, affiché Active | Ce que l'entreprise possède, et ce qu'on lui doit |
| Passif | D'où vient cet argent : les associés, les prêteurs, les fournisseurs, et le résultat |
| **Cash Flow** (« Tableau des flux de trésorerie ») | L'argent entré et sorti des comptes de banque, de caisse et Mobile Money |
| Période | Un mois de la comptabilité, par exemple 2027-03 |
| Clôturer | Verrouiller un mois, pour que personne ne puisse plus y écrire |

### Les impôts {#acc-words-tax}

| Mot | Ce que c'est |
|---|---|
| TVA | La taxe sur la valeur ajoutée, ajoutée à un prix. Vous la collectez pour l'État |
| TVA collectée | La TVA des factures que vous envoyez. Vous la devez à l'État |
| TVA à récupérer | La TVA de ce que vous achetez. L'État vous laisse la retirer de ce que vous devez |
| Crédit de TVA | Plus de TVA à récupérer que de TVA collectée : rien à payer ce mois-là |
| IS | L'impôt sur les sociétés : l'impôt sur le bénéfice de l'entreprise |
| Impôt minimum | Le moins que l'entreprise paie, sur son chiffre d'affaires, même quand elle fait une perte |
| Chiffre d'affaires | Le total de ce que l'entreprise a vendu, sans la TVA |
| Déclaration | Le formulaire qui dit aux impôts ce que vous devez pour un mois ou une année |
| Déposer | Envoyer la déclaration aux impôts |
| WHT | La retenue à la source : l'impôt que vous retenez sur un salaire ou sur la facture d'un fournisseur, et que vous payez à l'État pour lui |
| CNPS, DIPE | La caisse de sécurité sociale, et le formulaire mensuel qui lui déclare la paie du personnel |
| DSF | La déclaration statistique et fiscale : le dossier annuel des comptes d'une entreprise pour les impôts |
| PATENTE | L'impôt annuel pour avoir le droit d'exercer une activité |

### Ce que l'entreprise possède {#acc-words-assets}

| Mot | Ce que c'est |
|---|---|
| Immobilisation | Une chose que l'entreprise achète pour la garder et s'en servir des années : un camion, un ordinateur, un bâtiment |
| Amortissement | La valeur qu'une immobilisation perd avec le temps, comptée en charge un peu chaque mois |
| Valeur résiduelle | Ce que l'immobilisation vaudra encore à la fin de sa vie |
| Valeur nette comptable | Son coût, moins l'amortissement déjà comptabilisé : ce qu'elle vaut aujourd'hui dans les comptes |
| Linéaire | Le même montant chaque mois |
| Dégressif | Plus au début, de moins en moins ensuite |
| Céder | Sortir une immobilisation du registre parce qu'elle a été vendue ou jetée |

## Ce que Praxis écrit tout seul {#acc-automatic screen=/accounting/journals}

Quand une personne termine l'un de ces travaux, Praxis passe l'écriture au même moment et la valide. Ne l'écrivez pas
une deuxième fois à la main : le montant serait compté deux fois.

| Ce qui s'est passé | Où on le fait | L'écriture de Praxis | Journal |
|---|---|---|---|
| La facture d'un client est approuvée et comptabilisée | [Billing · Invoices](/billing/invoices) | Au débit, le client. Au crédit, les ventes, la TVA collectée, et le compte des frais payés pour le client | VT |
| Un avoir est comptabilisé | [Billing · Credit Notes](/billing/credit-notes) | Le contraire de la facture | VT |
| Un client paie une facture | [Billing · Invoices](/billing/invoices) | Au débit, la banque, la caisse ou le compte Mobile Money. Au crédit, le client | BQ |
| Un client verse une avance | [Billing · Proformas & Deposits](/billing/proformas) | Au débit, la banque. Au crédit, les avances du client | BQ |
| Une avance est utilisée sur une facture | Aussitôt, quand la facture est comptabilisée | Au débit, les avances du client. Au crédit, le client | OD |
| La facture d'un fournisseur est comptabilisée | [Payments · Payables](/payments/payables) | Au débit, la charge et la TVA à récupérer. Au crédit, le fournisseur | AC |
| Une demande de décaissement est payée | [Payments · Payment Requests](/payments/requests) | Au débit, ce qui est payé. Au crédit, le compte d'où l'argent est parti | BQ |
| Une avance à justifier est remise, puis justifiée | [Payments · Cash Advances](/payments/advances) | Au débit, la personne qui tient l'argent. Puis la charge prend sa place quand elle apporte les reçus | BQ, OD |
| Une paie est validée | [People & HR · Payroll](/hr/payroll) | Au débit, les salaires et les cotisations de l'entreprise. Au crédit, le personnel, la CNPS et l'État | PAIE |
| Un virement entre deux de vos comptes est envoyé, puis reçu | [Treasury · Transfers](/treasury/transfers) | Deux écritures, par le compte 585 | BQ |
| Une ligne du relevé bancaire est enregistrée comme paiement ou comme encaissement | [Treasury · Reconciliation](/treasury/reconciliation) | La même que pour un paiement ou un encaissement | BQ |
| Un comptage de caisse qui a trouvé trop d'argent est approuvé | [Treasury · Reconciliation](/treasury/reconciliation) | Au débit, la caisse. Au crédit, 758 | OD |
| L'argent d'un emprunt arrive, et ses intérêts chaque mois | [Treasury · Financing](/treasury/financing) | Au débit, la banque, ou les intérêts. Au crédit, le prêteur | BQ, OD |

Une écriture attend que vous appuyiez sur un bouton : l'amortissement d'une immobilisation. Personne n'est prévenu :
faites-en une habitude de chaque mois ([Comptabiliser un mois d'amortissement](#acc-asset-depreciate)).

Pour savoir si Praxis a déjà écrit quelque chose, ouvrez [Accounting · Journals](/accounting/journals) et regardez
**Source Ref** : une écriture de Praxis y donne le nom de sa pièce.

### Ce qu'une personne écrit à la main {#acc-by-hand}

Praxis ne peut pas connaître ces choses. On les écrit dans [Accounting · Journals](/accounting/journals), avec les
comptes que votre comptable vous donne.

| Quand | Ce qu'on écrit |
|---|---|
| Le premier jour dans Praxis | Les soldes d'ouverture ([Écrire les soldes d'ouverture](#acc-opening)) |
| Chaque mois, une fois la déclaration de TVA déposée | La TVA collectée et la TVA à récupérer sont vidées dans la TVA à payer ([Solder la TVA du mois](#acc-tax-clear)) |
| À la fin de l'année | L'impôt sur le bénéfice, et les autres écritures de fin d'année que demande votre comptable |
| Quand une immobilisation est vendue ou mise au rebut | Sa sortie des comptes ([Écrire la vente d'une immobilisation](#acc-asset-sale)) |
| Quand une écriture était fausse | Son extourne, puis la bonne ([Extourner une écriture](#acc-journal-reverse)) |

Deux choses ne peuvent pas être écrites à la main, et c'est voulu :

- l'argent qui sort d'une banque, d'une caisse ou d'un compte Mobile Money. Il ne sort que par une demande de
  décaissement approuvée, pour que personne ne dépense sans accord. Créez-en une dans
  [Payments · Payment Requests](/payments/requests) ;
- un compte suivi dossier par dossier : 4731, 4732, 6053, 6321 et les comptes de ventes 706 et 707 avec les comptes
  en dessous. Chacune de leurs lignes doit nommer un dossier d'opérations, et le formulaire de Journals n'a pas de
  place pour cela. Utilisez la facture, la demande de décaissement ou l'avoir de ce dossier.

## Journaux {#acc-journals screen=/accounting/journals}

Journals est la liste de toutes les écritures, qu'elles viennent de Praxis ou d'une personne.

| Colonne | Ce qu'elle montre |
|---|---|
| No. | Le numéro de l'écriture. Chaque journal repart de 1 chaque mois, donc le même numéro revient : pour désigner une écriture, donnez aussi sa date et sa description |
| Date | Le jour pour lequel l'écriture compte, et non celui où elle a été saisie |
| **Description** | Ce qui s'est passé, en quelques mots |
| **Source Ref** | La pièce derrière l'écriture : un numéro de facture, une demande de décaissement, ou ce que la personne a saisi |
| **Status** (« Statut ») | *validated* : elle est dans les comptes. *draft* : elle n'y est pas |
| Actions | **Reverse**, pour qui en a le droit |

Au-dessus de la liste, **Entries** les compte toutes, et **Validated** compte celles qui sont dans les comptes.
**Sort by** (« Trier par ») les met dans un autre ordre.

Une écriture extournée porte **Reversed by** et un numéro. Celle qui l'annule porte **Reversal of** et le numéro de
la première.

> **Important:** La liste montre une ligne par écriture. Elle ne s'ouvre pas, et ne montre pas les débits et les
> crédits. Avant de comptabiliser, gardez une copie de vos lignes : vous en aurez besoin si l'écriture est fausse.

### Passer une écriture à la main {#acc-journal-post}

- Qui le fait : le comptable.
- Ce que cela change : l'écriture compte aussitôt dans la balance et dans tous les états.
- Peut-on revenir en arrière ? Elle ne peut être ni modifiée ni effacée, mais elle peut être
  extournée, puis repassée ([Extourner une écriture](#acc-journal-reverse)).

Avant de commencer, regardez [Ce que Praxis écrit tout seul](#acc-automatic) : si votre événement est dans ce
tableau, ne l'écrivez pas ici. Ayez la pièce à côté de vous, et sachez quels comptes utiliser. Sinon, demandez à votre
comptable.

1. Ouvrez [Accounting · Journals](/accounting/journals) et appuyez sur **Post entry**.
2. Remplissez le haut du formulaire :

   | Champ | Ce qu'il faut saisir | Obligatoire |
   |---|---|---|
   | **Entity** (« Entité ») | La société dont vous tenez les comptes | Oui |
   | **Journal** | Tapez `OD` : c'est celui de la plupart des écritures passées à la main ([Les cinq journaux](#acc-words-journals)). Le *VT* gris dans le champ vide n'est qu'un exemple | Oui |
   | **Entry Date** (« Date de l'écriture ») | Le jour où l'événement a eu lieu. Son mois doit être encore ouvert | Oui |
   | **Source Document Ref** (« Référence de la pièce ») | Le numéro de la pièce : un contrat, une lettre, un reçu | Oui, pour comptabiliser |
   | **Description** | Ce qui s'est passé, pour qu'une autre personne le comprenne dans un an : *Assurance 2027, premier semestre* | Non, mais remplissez-la toujours |

3. Remplissez les lignes. Sur chacune, choisissez le compte dans **Account…**, puis saisissez le montant sous
   **Debit** (« Débit ») ou sous **Credit** (« Crédit »), jamais les deux. Appuyez sur **Add line** quand il vous en
   faut une troisième.
4. Regardez sous les lignes. Vous devez lire *Balanced*, avec le même total après *Dr* (débit) et *Cr* (crédit).
   Sinon, le texte vous dit quoi corriger.
5. Cochez **Validate immediately (locks the entry; otherwise saved as a draft)**. Le bouton devient
   **Validate & post**.
6. Relisez la date, les comptes et les montants, puis appuyez sur **Validate & post**.

Vous avez terminé quand *Entry validated and posted* s'affiche et que votre écriture est dans la liste avec le statut
*validated*. Personne n'est prévenu et personne n'a à l'approuver. Pour voir son effet, ouvrez
[la balance](#acc-trial-balance) : chaque compte a bougé de son montant, du côté que vous avez choisi.

Vous trouvez une erreur après avoir comptabilisé ? [Extournez l'écriture](#acc-journal-reverse), puis repassez-la.

> **Important:** N'enregistrez pas de brouillon. Sans la coche, le bouton est **Save draft**, et aucun écran ne peut
> ensuite ouvrir, terminer ou supprimer ce brouillon. Il ne change rien dans les comptes, mais il reste dans la liste.
> Si vous en avez fait un par erreur, repassez l'écriture avec la coche.

Un exemple : un fournisseur vous écrit que votre entreprise lui doit 50 000 XAF de frais divers. Mettez 50 000 au débit
de 658, parce que la charge augmente. Mettez 50 000 au crédit de 4011, parce que vous devez maintenant cet argent.

#### Les messages que vous pouvez voir

| Message | Ce qu'il veut dire | Ce qu'il faut faire |
|---|---|---|
| A journal entry needs at least two lines. | Une seule ligne a un montant | Ajoutez l'autre côté |
| Out of balance by *amount*. | Les débits et les crédits ne sont pas égaux | Cherchez la ligne fausse ou manquante |
| Line 2: enter a debit OR a credit, not both. | La ligne a un montant des deux côtés | Videz l'un des deux |
| Line 2: choose an account. | La ligne a un montant et pas de compte | Choisissez-le |
| Account *number* is both debited and credited | Le même compte est des deux côtés | Gardez une seule ligne, avec la différence |
| A validated entry requires source_doc_ref | **Source Document Ref** est vide | Saisissez le numéro de la pièce |
| The month of *date* is closed in the books. The next open month starts on *date*. « Le mois du *date* est clôturé en comptabilité. Le prochain mois ouvert commence le *date*. » | Personne ne peut plus écrire dans ce mois | Prenez le jour que le message donne, et dites la vraie date dans la description |
| The books have no month for *date*. The first open month starts on *date*. « La comptabilité n'a pas de mois pour le *date*. » | La date est avant le début de vos comptes, ou mal saisie | Corrigez la date |
| Money leaves a bank or cash account only through an approved payment request. Raise one for this payment. « L'argent ne sort d'une banque ou d'une caisse que par une demande de décaissement approuvée. » | Vous avez mis un compte de classe 5 au crédit | Créez une demande de décaissement dans [Payments · Payment Requests](/payments/requests) |
| Account *number* is followed file by file, and this entry names no operations file. | Le compte demande un dossier, et ce formulaire ne peut pas en nommer un | Utilisez la pièce de ce dossier, ou demandez un autre compte à votre comptable |
| Account *number* is a heading, so nothing can be recorded on it. Choose an account under it. | Seuls les comptes de détail reçoivent des écritures | Choisissez-en un en dessous |
| Account *number* is kept in *currency*, so its line must be in *currency* too. | Le compte est dans une autre devise | Enregistrez l'argent comme encaissement, paiement ou virement |

### Extourner une écriture {#acc-journal-reverse}

- Qui le fait : dans une nouvelle entreprise, le CEO seul. Si vous êtes le comptable, vous ne voyez pas le
  bouton : donnez au CEO la date, la description, le journal et le numéro de l'écriture, et dites pourquoi.
- Ce que cela change : Praxis passe une deuxième écriture, avec les débits et les crédits dans l'autre sens. Les deux
  ensemble font zéro.
- Peut-on revenir en arrière ? Non : une extourne ne s'extourne pas, et une écriture ne s'extourne qu'une fois. Si vous
  en extournez une par erreur, repassez-la à la main.

D'abord, vérifiez que c'est la bonne façon de corriger. Une écriture de Praxis appartient à une pièce, et c'est la pièce
qu'il faut corriger :

| L'écriture vient de | Corrigez-la avec |
|---|---|
| La facture d'un client | Un avoir, dans [Billing · Credit Notes](/billing/credit-notes) |
| Une paie pas encore payée | [Annuler une paie validée](#pay-cancel) |
| L'argent d'un emprunt, enregistré par erreur | **Take Back What Was Recorded** (« Annuler l'enregistrement de l'argent »), sur la page de l'emprunt |
| L'encaissement ou l'avance d'un client, ou un paiement, dont l'argent n'a jamais bougé | **Reverse**, ici. La facture est de nouveau due |
| L'amortissement d'une immobilisation | **Reverse**, ici. Mais le mois reste marqué **Posted** (« Comptabilisé ») sur l'immobilisation, et ne peut plus être comptabilisé de là : écrivez le bon montant à la main |
| Une personne, dans Journals | **Reverse**, ici, puis passez la bonne écriture |

1. Ouvrez [Accounting · Journals](/accounting/journals) et trouvez l'écriture. Vérifiez son numéro, sa date et sa
   description.
2. Appuyez sur **Reverse** sur sa ligne.
3. Choisissez la **Reversal Date** (la date de l'extourne). C'est aujourd'hui si vous ne la changez pas, et son mois doit
   être ouvert. Si le mois de l'erreur est encore ouvert, prenez le même jour que l'erreur : les deux tombent dans le
   même mois, et ce mois est juste. S'il est clôturé, prenez un jour du mois ouvert.
4. Saisissez la raison dans **Reason** (« Motif »). Elle est gardée, et les personnes qui peuvent ouvrir Journals la lisent
   dans leur alerte.
5. Appuyez sur **Reverse entry**.

Vous avez terminé quand la première écriture dit **Reversed by** avec un numéro, et qu'une nouvelle écriture dit
**Reversal of**. Toutes les personnes qui peuvent ouvrir Journals sont prévenues par la cloche. Passez maintenant la bonne
écriture, s'il y en a une ([Passer une écriture à la main](#acc-journal-post)).

#### Les messages quand vous extournez

| Message | Ce qu'il veut dire | Ce qu'il faut faire |
|---|---|---|
| Entry has already been reversed | Quelqu'un l'a extournée avant vous | Rien. Cherchez son extourne dans la liste |
| No permission for MOD-55.approve | Votre rôle ne le permet pas | Demandez à une personne qui en a le droit |

### Écrire les soldes d'ouverture {#acc-opening}

Les soldes d'ouverture sont ce que l'entreprise possédait et devait la veille du jour où elle a commencé dans Praxis. Ils
viennent du dernier **Bilan** que votre comptable a fait.

- Qui le fait : le comptable.
- Ce que cela change : tous les états après ce jour partent de ces montants.
- Peut-on revenir en arrière ? Seulement par une extourne : faites relire les lignes par votre comptable avant de
  comptabiliser.

1. Demandez à votre comptable la liste des comptes avec leurs soldes. Les débits et les crédits doivent faire le même
   total.
2. Ajoutez les comptes qui manquent, par exemple le capital ([Ajouter un compte à vous](#acc-coa-new)).
3. Appuyez sur **Post entry** dans [Accounting · Journals](/accounting/journals). Utilisez le journal OD et le premier
   jour de votre premier mois dans Praxis.
4. Mettez une ligne par compte : ce que l'entreprise possède sous **Debit**, ce qu'elle doit sous **Credit**.
5. Cochez la case pour valider, vérifiez les totaux, puis appuyez sur **Validate & post**.

Faites attention à la banque et à la caisse. Leur montant d'ouverture peut être à deux endroits, et les deux ne font pas la
même chose :

| Où il est écrit | Les comptes de trésorerie, les virements et les paiements le comptent | Les états et le rapprochement bancaire le comptent |
|---|---|---|
| **Opening Balance** (« Solde d'ouverture »), sur la page du compte dans Master Data | Oui | Non |
| Une ligne de l'écriture d'ouverture, dans Journals | Oui | Oui |

Écrit aux deux endroits, il est compté deux fois dans [Treasury · Accounts](/treasury/accounts). Demandez à votre comptable
lequel votre entreprise utilise, et gardez-le.

## Plan comptable {#acc-coa screen=/accounting/chart-of-accounts}

Chart of Accounts est la liste de tous les comptes où votre entreprise peut écrire. Elle arrive avec les comptes standard du
SYSCOHADA, et Praxis en ajoute un quand vous créez un compte bancaire, un client ou un fournisseur qui a besoin du sien.

| Partie de la page | À quoi elle sert |
|---|---|
| **All Accounts** (« Tous les comptes ») | Tous les comptes |
| **Postable** (« Imputables ») | Seulement les comptes qui peuvent recevoir des écritures. Les autres sont des titres qui les regroupent |
| **Ask for a File** (« Demandent un dossier ») | Seulement les comptes dont les écritures doivent nommer un dossier d'opérations |
| **Class** (« Classe ») | Une classe à la fois |
| **Search accounts** (« Rechercher un compte ») | Tapez un numéro ou un mot : `fuel` ou `6053` |
| **Columns** (« Colonnes ») | Choisir les colonnes affichées |
| **Normal Balance** (« Solde normal ») | Le côté où le compte augmente d'habitude : **Debit** pour ce que vous possédez et dépensez, **Credit** pour ce que vous devez et gagnez |

Appuyez sur un compte pour l'ouvrir. Cochez des comptes, puis appuyez sur **Export Selected** (« Exporter la sélection »), pour
les avoir dans un fichier Excel.

### Les classes {#acc-coa-classes}

Le premier chiffre dit de quelle sorte de compte il s'agit.

| Classe | Ce qu'elle contient | Exemple |
|---|---|---|
| 1 | L'argent apporté pour longtemps : le capital des associés, les emprunts | 162, emprunts bancaires |
| 2 | Ce que l'entreprise achète pour le garder | 2451, matériel de transport |
| 3 | Les stocks : marchandises et fournitures | 331, consommables |
| 4 | Ce qu'on vous doit et ce que vous devez : clients, fournisseurs, personnel, État | 4111, clients. 4011, fournisseurs |
| 5 | L'argent : banque, caisse, Mobile Money | 5211, compte bancaire principal |
| 6 | Ce que vous dépensez | 6053, carburant |
| 7 | Ce que vous gagnez | 7062, commission de transit |
| 8 | Ce qui sort du travail habituel, et l'impôt sur le bénéfice | 891, impôt sur le bénéfice |

### Ajouter un compte à vous {#acc-coa-new needs="MOD-06 create"}

- Ce que cela change : rien dans les comptes, un nouveau compte est vide.
- Peut-on revenir en arrière ? Aucun bouton ne supprime un compte : vérifiez son numéro avant de le créer. Son nom peut être
  corrigé à tout moment.

Ne créez pas ici le compte d'une banque, d'une caisse, d'un client ou d'un fournisseur. Créez la banque, le client ou le
fournisseur dans Master Data : son compte vient avec lui.

1. Ouvrez [Accounting · Chart of Accounts](/accounting/chart-of-accounts). Cherchez d'abord le compte : il existe peut-être
   déjà sous un autre nom.
2. Appuyez sur **New Account** (« Nouveau compte »).
3. Remplissez le formulaire :

   | Champ | Ce qu'il faut saisir | Obligatoire |
   |---|---|---|
   | **Code** | Son numéro. Il commence par le numéro du compte au-dessus : 6384 va sous 638 | Oui |
   | **Parent Code** (« Compte parent ») | Le numéro du compte au-dessus, qui doit exister | Non, mais donnez-le |
   | **Label (FR)** (« Libellé (FR) ») | Son nom en français | Oui |
   | **Label (EN)** (« Libellé (EN) ») | Son nom en anglais | Non |
   | **Class** (« Classe ») | Le premier chiffre de son numéro | Oui |
   | **Normal Balance** (« Solde normal ») | **Debit** ou **Credit** : le même que le compte au-dessus | Oui |
   | **Entries can be written on it** (« On peut y passer des écritures ») | Laissez la coche pour un compte que vous allez utiliser | |
   | **It asks for an operations file** (« Il demande un dossier d'opérations ») | Cochez seulement si chaque écriture doit nommer un dossier. Une écriture passée à la main ne pourra alors plus utiliser ce compte | |

4. Appuyez sur **Create Account** (« Créer le compte »).

Vous avez terminé quand le compte est dans la liste, et dans le champ **Account…** de Journals.

> **Important:** Quand vous mettez un compte sous un autre, celui du dessus devient un titre : on ne peut plus rien y
> écrire. N'ouvrez pas de compte sous un compte que vous utilisez encore, par exemple 6051, sauf si c'est ce que vous voulez.

### Modifier un compte {#acc-coa-edit needs="MOD-06 edit"}

1. Appuyez sur le compte dans la liste.
2. Corrigez ses noms, ou s'il demande un dossier.
3. Appuyez sur **Save Changes** (« Enregistrer les modifications »).

Les comptes standard livrés avec Praxis gardent leur numéro, leur classe et leur côté : une modification de ceux-là n'est
pas gardée, et aucun message ne le dit. Vos propres comptes peuvent être modifiés en entier.

#### Les messages que vous pouvez voir

| Message | Ce qu'il veut dire | Ce qu'il faut faire |
|---|---|---|
| Account *number* already exists | Quelqu'un l'a déjà créé | Cherchez-le, et utilisez-le |
| Parent account *number* not found | Aucun compte ne porte ce numéro | Corrigez **Parent Code**, ou créez d'abord celui-là |
| An account with accounts under it cannot be postable « Un compte qui a des sous-comptes ne peut pas être imputable » | C'est un titre | Écrivez sur l'un des comptes en dessous |

## États financiers {#acc-statements screen=/accounting/statements}

Statements transforme les écritures en documents qu'un dirigeant, une banque ou un comptable peut lire. Vous n'écrivez rien
ici : quand un chiffre est faux, c'est l'écriture derrière lui qui est fausse, et c'est elle que vous corrigez.

Tous les chiffres viennent des écritures validées de Journals, en francs. Les brouillons ne sont jamais comptés.

### Choisir ce que l'on regarde {#acc-statements-filter}

Les mêmes champs sont au-dessus de chaque état :

| Champ | Ce qu'il fait |
|---|---|
| **Entity** (« Entité ») | Une société, ou *All entities* pour les additionner |
| **Period** (« Période ») | Un mois, ou *All periods* |
| **From** (« De ») et **To** (« À ») | Deux jours au choix. Laissez **From** vide pour compter depuis le début |
| **Apply** | Applique vos choix. Rien ne change avant |
| **Clear** | Remet tout comme avant. Il n'est affiché qu'après **Apply** |

Si votre groupe a plusieurs sociétés, choisissez toujours **Entity** en premier. La liste des périodes a une ligne pour le mois
de chaque société, et ne dit pas laquelle tant que vous ne l'avez pas choisie.

### Lire la balance générale {#acc-trial-balance}

Elle liste tous les comptes qui ont bougé, avec leur total au **Debit** et leur total au **Credit**. Elle montre seulement les
numéros des comptes : cherchez un numéro dans [Chart of Accounts](#acc-coa). Une écriture et son extourne sont comptées toutes les deux : un
compte peut donc montrer un gros montant de chaque côté, et c'est la différence entre les deux qui compte.

Comment la contrôler. Sous la liste, les deux totaux doivent être les mêmes, et *Balanced* doit dire *Yes* ou *Oui*. Cela prouve
qu'il ne manque rien d'un côté. Cela ne prouve pas que les bons comptes ont été utilisés. Regardez ceux-ci :

| Compte | Ce que son solde doit être |
|---|---|
| Les comptes qui commencent par 4111 | Ce que vos clients doivent encore, comme dans [Billing · Ageing](/billing/invoices?view=ageing) |
| Les comptes qui commencent par 4011 | Ce que vous devez encore à vos fournisseurs, comme dans [Payments · Payables](/payments/payables) |
| Les comptes qui commencent par 52, 538 et 57 | Ce qu'il y a en banque, en Mobile Money et en caisse ([Treasury · Accounts](/treasury/accounts)) |
| 422 | Rien, une fois que tout le monde a été payé |
| 5811 | Les avances pas encore justifiées |
| 585 | Rien, une fois que tous les virements sont arrivés |

Pour avoir le solde d'un compte, retirez son **Credit** de son **Debit**. Pour un client, un fournisseur ou un impôt, un solde de
l'autre côté n'est normal que si quelqu'un a payé trop.

Quand l'un d'eux ne concorde pas, cherchez une écriture à la main qui a refait ce que Praxis avait déjà écrit, une écriture dans le
mauvais mois, ou un solde d'ouverture écrit deux fois. Puis [extournez](#acc-journal-reverse) celle qui est fausse.

### Lire le compte de résultat {#acc-income}

Il répond à une question : l'entreprise a-t-elle gagné de l'argent sur cette période ?

| Ligne | Ce que c'est | D'où elle vient |
|---|---|---|
| Charges | Ce qui a été dépensé | Les comptes de classe 6, et ceux de classe 8 qui sont des charges |
| Produits | Ce qui a été gagné | Les comptes de classe 7, et ceux de classe 8 qui sont des produits |
| Hao net | Ce qu'ont rapporté les opérations hors activités ordinaires | La classe 8 seule. Elle est déjà dans les deux lignes du dessus |
| Result | Les produits moins les charges | Un signe moins veut dire une perte |

Pour savoir si l'entreprise a gagné de l'argent cette année, choisissez **Entity**, laissez **Period** sur *All periods*, mettez le 1er janvier
dans **From** et aujourd'hui dans **To**, appuyez sur **Apply** et lisez *Result*. Il n'est juste que si tous les mois de l'année sont complets :
la paie, les factures des fournisseurs et l'amortissement.

Comment le contrôler. Choisissez deux fois le même mois, cette année et l'année dernière, et demandez-vous pourquoi chaque ligne a
changé. Un mois sans carburant, sans salaires ou sans amortissement est un mois où il manque quelque chose.

Quand il semble faux, un bénéfice trop élevé veut dire le plus souvent qu'il manque la facture d'un fournisseur, la paie ou
l'amortissement. Ce que vous payez pour un client et lui refacturez au même prix n'est sur aucune des deux lignes : ce n'est ni votre
charge, ni votre produit.

### Lire le bilan {#acc-bilan}

Il montre ce que l'entreprise possède et ce qu'elle doit, à un jour donné.

| Ligne | Ce que c'est |
|---|---|
| Active | L'actif : les comptes des classes 1 à 5 dont le solde est au débit, ce que l'entreprise possède et ce qu'on lui doit |
| Passif | Ceux dont le solde est au crédit : ce qu'elle doit, avec le résultat en plus |
| Result | Le même que dans le **Compte De Résultat** |
| Balanced | *Yes* ou *Oui* quand les deux côtés sont égaux |

> **Important:** Laissez **Period** sur *All periods* et **From** vide, et mettez le jour voulu dans **To**. Si vous choisissez un
> mois, vous ne voyez que ce qui a bougé dans ce mois, et pas ce que l'entreprise possède.

Comment le contrôler. *Balanced* doit dire *Yes* ou *Oui*. Comparez-le ensuite au dernier bilan de votre comptable : la
différence doit s'expliquer par ce qui s'est passé depuis. Deux vérifications disent s'il manque quelque chose :

- l'argent. Additionnez les comptes de [Treasury · Accounts](/treasury/accounts). Si c'est plus que ce que contiennent, dans la balance, les
  comptes qui commencent par 5, un montant d'ouverture n'a jamais été écrit dans Journals, et le bilan est trop bas
  ([Écrire les soldes d'ouverture](#acc-opening)) ;
- les immobilisations. Regardez **Acquisition Cost** (« Coût d'acquisition ») dans [Accounting · Assets](/accounting/assets). Si c'est plus que
  ce que contiennent les comptes qui commencent par 2, des immobilisations sont dans le registre et pas dans les comptes. Dites-le à votre
  comptable.

### Le grand livre {#acc-ledger}

Le Grand Livre doit montrer les mouvements d'un compte, un par un. Aujourd'hui l'écran n'a pas de champ pour choisir le compte : il dit
donc toujours *No rows*. Votre comptabilité n'a aucun problème.

En attendant, utilisez ceci :

| Pour voir les mouvements | Ouvrez |
|---|---|
| D'un compte de banque, de caisse ou Mobile Money | Sa page dans [Master Data · Treasury](/master/treasury-accounts), puis son relevé ([La page d'un compte de trésorerie](#mdm-account-page)) |
| D'un client | Ses factures et ses encaissements dans [Billing · Invoices](/billing/invoices) |
| D'un fournisseur | Ses factures dans [Payments · Payables](/payments/payables) |
| D'un autre compte | La **Trial Balance**, un mois après l'autre, jusqu'au mois qui a bougé |

### Lire les flux de trésorerie {#acc-cashflow}

Il montre l'argent qui a vraiment bougé : les comptes de classe 5, c'est-à-dire la banque, la caisse et Mobile Money.

| Ligne | Ce que c'est |
|---|---|
| Opening cash | Ce qu'il y avait la veille du jour de **From** |
| Inflows, Outflows | Ce qui est entré, et ce qui est sorti |
| Operating | L'argent du travail de tous les jours : clients, fournisseurs, personnel, impôts |
| Investing | L'argent des immobilisations : un camion acheté ou vendu |
| Financing | L'argent des associés et des prêteurs |
| Net change | Les trois lignes du dessus, additionnées |
| Closing cash | Ce qu'il y avait le dernier jour |
| Outflow lines | L'argent sorti pour de bon, sans les virements entre vos propres comptes |

> **Important:** Choisissez toujours une **Period**, ou remplissez **From**. Avec les deux vides, *Opening cash* contient déjà tout le
> solde, et *Closing cash* compte deux fois le même argent.

Comment le contrôler. Opening cash plus Net change doit donner Closing cash. Closing cash doit être l'argent de
[Treasury · Accounts](/treasury/accounts) ce jour-là, quand les montants d'ouverture ont été écrits dans Journals. Un
**Opening Balance** saisi sur la page du compte n'est pas compté ici.

### Lire les notes {#acc-notes}

Notes rassemble les grands chiffres, avec le solde de chaque classe. Votre comptable s'en sert pour commencer les notes annexes des
comptes de l'année. Un signe moins veut dire que le solde est au crédit.

Comment le contrôler. *Total active* et *Total passif* sont ceux du **Bilan**, et *Result* celui du **Compte De Résultat**, pour les
mêmes dates.

## Clôturer un mois {#acc-close screen=/accounting/statements needs="MOD-59 view"}

Clôturer un mois, c'est dire : ce mois est juste, et personne n'y change plus rien. On le clôture une fois ses déclarations
fiscales faites et ses comptes bancaires d'accord.

| Statut | Ce qu'il veut dire | Ce qu'on peut faire |
|---|---|---|
| OPEN | Le mois est ouvert : on peut y écrire | **Freeze** ou **Close** |
| FROZEN | Le mois est gelé : plus aucune écriture, ni d'une personne ni de Praxis | **Close** |
| CLOSED | Pareil, pour toujours. La ligne dit *locked* (verrouillé) | Rien |

> **Important:** Aucun bouton ne rouvre un mois, qu'il soit gelé ou clôturé. Après **Freeze**, vous ne pouvez même plus y corriger
> une erreur. Faites d'abord tout ce qui est dans la liste ci-dessous.

### Avant de clôturer {#acc-close-check}

Vérifiez ceci pour le mois, dans cet ordre, et pour chacune de vos sociétés. Le comptable ne peut pas ouvrir tous les écrans : quand l'un
d'eux n'est pas dans votre accès, demandez à la personne de la dernière colonne.

| À vérifier | Où | C'est fait quand | Si vous ne pouvez pas l'ouvrir |
|---|---|---|---|
| Les factures et les avoirs des clients | [Billing · Invoices](/billing/invoices) | Aucune facture datée du mois n'est encore en brouillon | Finance |
| Les factures des fournisseurs | [Payments · Payables](/payments/payables) | Toutes celles reçues pour le mois y sont, comptabilisées. Demandez aux personnes qui achètent si elles en gardent encore une | Finance |
| La paie | [People & HR · Payroll](/hr/payroll), ou une écriture du journal PAIE datée du mois dans [Journals](/accounting/journals) | La paie du mois est validée | HR |
| Les virements internes | [Treasury · Transfers](/treasury/transfers) | Il ne reste rien sous **In Transit** (« En transit ») | Finance |
| Les comptes de banque et Mobile Money | [Treasury · Reconciliation](/treasury/reconciliation) | **Last Reconciled** (« Dernier rapprochement ») montre le dernier jour du mois. *Never* (« Jamais ») veut dire que personne ne l'a contrôlé, même quand rien n'attend ([Rapprocher un compte bancaire](#tre-recon-bank)) | Finance |
| Les caisses | Le même écran | Un comptage a été fait et approuvé à la fin du mois ([Compter une caisse](#tre-count)) | Finance |
| L'amortissement | [Accounting · Assets](/accounting/assets) | Sur la page de chaque immobilisation en service, le mois dit **Posted** (« Comptabilisé ») | Finance |
| Les déclarations fiscales | [Accounting · Tax Center](/accounting/tax?tab=declarations) | Il y en a une pour chaque impôt que votre entreprise déclare au mois, et son montant a été contrôlé. Votre conseiller fiscal vous donne la liste | Finance |
| La TVA | [Statements](/accounting/statements), **Trial Balance** | Les comptes qui commencent par 443 et 445 font zéro ([Solder la TVA du mois](#acc-tax-clear)) | Finance |
| L'ensemble | Le même écran | La balance est équilibrée, et le **Compte De Résultat** est cohérent : aucune charge attendue ne manque | Finance |

Si une seule n'est pas faite, ne clôturez pas. Rien dans Praxis ne vous oblige à clôturer un mois à une date donnée.

Praxis ne vérifie qu'une chose : que les débits du mois égalent ses crédits. Tout le reste est à vérifier par vous.

### Geler un mois {#acc-freeze}

- Qui le fait : le comptable.
- Ce que cela change : personne ne peut plus écrire dans le mois. Aucun chiffre ne change.
- Peut-on revenir en arrière ? Non.

Geler est utile quand le comptable a fini et qu'une autre personne doit lire les chiffres avant la dernière étape : ils ne
bougent plus pendant qu'elle lit. Si personne ne doit les lire, passez directement à **Close**.

1. Ouvrez [Accounting · Statements](/accounting/statements), puis **Periods / Close**.
2. Trouvez le mois, et vérifiez ses dates. Si votre groupe a plusieurs sociétés, le même mois y est une fois pour chacune, et la
   ligne ne dit pas laquelle. N'appuyez sur aucune tant que les vérifications ne sont pas terminées pour toutes les sociétés, puis faites
   toutes ces lignes le même jour.
3. Appuyez sur **Freeze**, puis sur **Freeze period**.

Vous avez terminé quand la ligne dit *FROZEN*.

### Le clôturer {#acc-close-do}

- Qui le fait : le comptable.
- Ce que cela change : le mois est verrouillé pour de bon. Aucun chiffre ne change.
- Peut-on revenir en arrière ? Non. Une erreur trouvée plus tard se corrige par une écriture dans le prochain mois ouvert.

1. Dans **Periods / Close**, trouvez le mois et vérifiez ses dates. Avec plusieurs sociétés, faites comme pour
   [Geler un mois](#acc-freeze) : toutes les sociétés vérifiées d'abord, puis toutes les lignes de ce mois.
2. Appuyez sur **Close**, puis sur **Close period**.

Vous avez terminé quand la ligne dit *CLOSED* et *locked*. Toutes les personnes qui peuvent ouvrir Statements sont prévenues par la
cloche. Elles reçoivent la même alerte quand un mois est seulement gelé.

### Ce qui arrive à celui qui y écrit encore {#acc-close-late}

Rien n'est perdu, et rien n'entre. Praxis refuse, donne le premier jour encore ouvert, et la personne le choisit :

| Qui | Ce qu'elle voit | Ce qu'elle doit faire |
|---|---|---|
| Une personne qui comptabilise une facture, un encaissement, un paiement ou une écriture daté de ce mois | The month of *date* is closed in the books. The next open month starts on *date*. « Le mois du *date* est clôturé en comptabilité. Le prochain mois ouvert commence le *date*. » | Prendre le jour que le message donne. Écrire la vraie date dans la description ou les notes |
| Une personne qui comptabilise l'amortissement de ce mois | Depreciation for *month* could not be posted to the general ledger, puis les mêmes mots | Écrire le montant à la main, dans le prochain mois ouvert |
| Une personne qui valide la paie de ce mois | The payroll could not be posted: *month* is closed in the books. | Prévenir le comptable avant de faire quoi que ce soit : une paie est comptabilisée dans son propre mois |

Pour corriger une erreur dans un mois clôturé, [extournez l'écriture](#acc-journal-reverse) à un jour du mois ouvert, puis passez la
bonne au même jour.

#### Les messages que vous pouvez voir

| Message | Ce qu'il veut dire | Ce qu'il faut faire |
|---|---|---|
| Period is already closed | Quelqu'un l'a clôturé avant vous | Rien |
| trial balance not balanced | Les débits et les crédits du mois sont différents | N'allez pas plus loin. Prévenez votre administrateur : Praxis refuse les écritures non équilibrées, cela ne devrait donc pas arriver |
| No permission for MOD-59.edit | Vous pouvez lire les états, pas clôturer un mois | Demandez au comptable |
| No accounting periods | Votre société n'a pas encore de mois | Prévenez votre administrateur |

## Déclarations fiscales {#acc-tax screen=/accounting/tax}

Tax Center calcule, à partir des comptes, ce que votre entreprise doit aux impôts, le fait approuver, et garde la preuve que c'est
déposé et payé.

> **Important:** Praxis n'envoie rien aux impôts. Vous déposez la déclaration sur le portail des impôts, puis vous dites à Praxis que
> c'est fait. Praxis ne donne pas non plus de conseil : votre comptable confirme chaque chiffre avant le dépôt.

| Onglet | À quoi il sert |
|---|---|
| **TVA Return** (« Déclaration de TVA ») | Regarder la TVA entre deux dates au choix. Rien n'est enregistré |
| **Corporate Tax** (« Impôt sur les sociétés ») | Regarder l'impôt sur le bénéfice, entre deux dates au choix. Rien n'est enregistré |
| **Declarations / Filing** (« Déclarations et dépôt ») | Faire une déclaration, l'approuver, la marquer comme déposée, demander son paiement |

### Regarder la TVA {#acc-tax-vat}

1. Ouvrez [Accounting · Tax Center](/accounting/tax).
2. Choisissez **Entity** (« Entité »).
3. Remplissez **From** (« De ») et **To** (« À ») : le premier et le dernier jour du mois.
4. Appuyez sur **Apply**.

> **Important:** Remplissez les deux dates. **Period Code** ne change rien sur cet onglet ni sur **Corporate Tax** : avec le code
> seul, vous voyez la TVA de tous les mois additionnée.

| Ligne | Ce que c'est | D'où elle vient |
|---|---|---|
| **VAT Collected** (« TVA collectée ») | La TVA de vos ventes | Les comptes qui commencent par 443 |
| **VAT to Recover** (« TVA à récupérer ») | La TVA de vos achats | Les comptes qui commencent par 445 |
| **Difference** (« Écart ») | La première moins la deuxième | |
| **VAT to Pay** (« TVA à payer ») | Ce que vous devez, quand l'écart est au-dessus de zéro | |
| **VAT Credit** (« Crédit de TVA ») | Ce que l'État vous doit, quand il est en dessous de zéro | |

Comment la contrôler. Dans la **Trial Balance**, pour la même société et les mêmes dates, additionnez les comptes 443 et les comptes
445 : vous devez trouver les mêmes chiffres. Regardez ensuite les pièces :

- toutes les factures du mois sont-elles comptabilisées ? Celle qui est encore en brouillon n'est pas comptée ;
- chaque facture de fournisseur a-t-elle sa TVA, et le fournisseur a-t-il donné une facture en règle ?
- aviez-vous un crédit de TVA le mois dernier ? Praxis ne le reporte pas : le chiffre est celui de ces dates seulement. Retirez le
  crédit vous-même, avec votre comptable.

### Regarder l'impôt sur le bénéfice {#acc-tax-is}

L'onglet **Corporate Tax** calcule deux impôts et garde le plus élevé.

| Ligne | Ce que c'est |
|---|---|
| **Taxable Profit** (« Bénéfice imposable ») | Le résultat du **Compte De Résultat**, ou zéro quand c'est une perte |
| **Turnover** (« Chiffre d'affaires ») | Les ventes : les comptes qui commencent par 70 |
| **Tax on the Profit** (« Impôt sur le bénéfice ») | Le bénéfice multiplié par le taux de l'impôt |
| **Minimum Tax** (« Impôt minimum ») | Le chiffre d'affaires multiplié par le taux minimum |
| **Tax to Pay** (« Impôt à payer ») | Le plus élevé des deux |
| **Worked Out On** (« Calculé sur ») | Lequel des deux c'est |

Remplissez **From** et **To** ici aussi. Le bénéfice des comptes n'est pas toujours celui que les impôts acceptent : votre comptable
ajoute et retire ce que la loi demande. Servez-vous de ce chiffre pour préparer, pas pour déposer tel quel.

### Faire une déclaration {#acc-tax-new}

- Qui le fait : le comptable ou Finance.
- Ce que cela change : rien dans les comptes. Praxis lit les écritures, calcule le montant et le garde.
- Peut-on revenir en arrière ? Une déclaration ne peut pas être supprimée, mais elle peut être recalculée tant qu'elle n'est pas
  déposée.

1. Vérifiez que le mois est complet : toutes les factures, celles des fournisseurs et la paie sont comptabilisées.
2. Dans [Accounting · Tax Center](/accounting/tax?tab=declarations), appuyez sur **New Return** (« Nouvelle déclaration »).
3. Remplissez le formulaire :

   | Champ | Ce qu'il faut saisir | Obligatoire |
   |---|---|---|
   | **Entity** (« Entité ») | La société pour laquelle la déclaration est faite | Oui, si vous en avez plusieurs |
   | **Return Type** (« Type de déclaration ») | L'impôt (voir le tableau plus bas) | Oui |
   | **Period** (« Période ») | `2027-01` pour un mois, `2027` pour une année | Oui |
   | **Due On** (« Échéance ») | Le dernier jour pour la déposer | Non, mais cela aide à voir laquelle vient en premier |
   | **From** (« De »), **To** (« À ») | Laissez-les vides : Praxis prend toute la période | Non |

4. Appuyez sur **Work Out the Return** (« Calculer la déclaration »).

Vous avez terminé quand la déclaration est dans la liste, avec son montant et le statut **Computed** (« Calculée »). Les personnes qui
peuvent l'approuver sont prévenues et la trouvent dans [Control · Approvals](/control/approvals) : le CEO, dans une nouvelle entreprise.
Vous êtes prévenu quand elle est approuvée.

| Return Type | Pour | D'où vient le montant |
|---|---|---|
| TVA | Un mois | **VAT to Pay** |
| IS ou MIN_TAX | Une année, ou le mois d'un acompte | **Tax to Pay**. Les deux donnent le même montant : faites l'une ou l'autre, jamais les deux |
| WHT | Un mois | L'impôt retenu sur les salaires et les fournisseurs : les comptes qui commencent par 447 |
| CNPS ou DIPE | Un mois | Les cotisations de la paie de ce mois, la part du salarié et celle de l'entreprise. Les deux donnent le même montant : faites l'une ou l'autre, jamais les deux |
| DSF | Une année | Aucun montant : c'est un dossier de comptes, pas un paiement |
| PATENTE | Une année | Aucun montant. Payez-la par une demande de décaissement à vous, dans [Payments · Payment Requests](/payments/requests) |

> **Important:** Contrôlez une déclaration WHT à la main. Quand l'impôt du mois d'avant a été payé pendant ce mois, Praxis retire ce
> paiement, et le montant est trop bas. Dans la **Trial Balance**, pour les mêmes dates, le bon montant est la colonne **Credit**
> (« Crédit ») des comptes qui commencent par 447.

Comment contrôler une déclaration. Calculez les mêmes dates dans **TVA Return** ou **Corporate Tax**, ou dans la **Trial Balance**. Pour
la CNPS, comparez-la avec **Who Is Owed What** (« Qui reçoit quoi ») sur la page de la paie.

Si le montant est faux, corrigez d'abord les comptes : une facture manquante, une écriture fausse. Puis refaites la déclaration avec la
même société, le même impôt et la même période : elle prend la place de la première. Si celle-ci était déjà approuvée, Praxis demande
**Work Out This Return Again?** (« Recalculer cette déclaration ? »). Choisissez **Work It Out Again** (« Recalculer ») pour perdre
l'approbation et la redemander, ou **Keep the Approved One** (« Garder celle qui est approuvée »).

### Approuver une déclaration {#acc-tax-approve}

- Qui le fait : dans une nouvelle entreprise, le CEO seul.
- Ce que cela change : rien dans les comptes. La déclaration peut maintenant être déposée et payée.
- Peut-on revenir en arrière ? Oui, tant qu'elle n'est pas déposée : on la recalcule, et son approbation est perdue.

1. Ouvrez la déclaration depuis la cloche, depuis [Control · Approvals](/control/approvals), ou dans
   [Accounting · Tax Center](/accounting/tax?tab=declarations) avec **To Approve** (« À approuver »).
2. Vérifiez la société, l'impôt, la période et le montant avec la personne qui l'a faite.
3. Appuyez sur **Approve** (« Approuver ») sur sa ligne, puis encore sur **Approve**. Si vous êtes venu par
   [Control · Approvals](/control/approvals), appuyez d'abord sur **Open to Answer** (« Ouvrir pour répondre ») : il vous amène à la déclaration.

Son statut est maintenant **Approved** (« Approuvée »), et la personne qui l'a faite est prévenue. C'est elle qui la dépose.

Aucun bouton
ne refuse une déclaration : si elle est fausse, ne l'approuvez pas, et dites à cette personne quoi corriger.

### La déposer et la marquer comme déposée {#acc-tax-file}

- Qui le fait : le comptable ou Finance, une fois la déclaration approuvée.
- Ce que cela change : rien dans les comptes, cela note seulement que la déclaration est partie.
- Peut-on revenir en arrière ? Non. Une déclaration déposée ne peut plus être recalculée, et aucun bouton ne retire le mot « déposée ».
  Déposez d'abord sur le portail des impôts, et n'appuyez sur le bouton que quand vous avez le reçu.

1. Déposez la déclaration sur le portail des impôts. Notez le numéro du reçu.
2. Dans [Accounting · Tax Center](/accounting/tax?tab=declarations), appuyez sur **To File** (« À déposer »), puis sur **Mark as Filed**
   (« Marquer comme déposée ») sur sa ligne.
3. Saisissez le numéro du reçu dans **Filing Reference** (« Référence de dépôt »).
4. Appuyez sur **Mark as Filed**.

Vous avez terminé quand son statut est **Filed** (« Déposée »). La déclaration reste dans la liste, sous **Filed**.

Si vous en avez marqué une par erreur, ou si les impôts demandent une correction, Praxis ne peut plus changer cette déclaration. Gardez la
correction avec vos papiers, écrivez la différence à la main avec votre comptable, et prévenez la personne qui s'occupe de Praxis dans votre
entreprise.

### Demander son paiement {#acc-tax-pay}

- Qui le fait : le comptable ou Finance.
- Ce que cela change : une demande de décaissement est créée. Rien ne sort de la banque et rien n'est écrit dans les comptes tant qu'elle
  n'est pas approuvée et payée.
- Peut-on revenir en arrière ? Oui, tant qu'elle n'est pas payée : la demande peut être rejetée, et vous pouvez en refaire une.

1. Marquez d'abord la déclaration comme déposée. Une fois payée, son numéro de dépôt ne peut plus être ajouté.
2. Sur sa ligne, appuyez sur les trois points, puis sur **Request Payment** (« Demander le paiement »).
3. Lisez le montant, puis confirmez.

| Ensuite | Qui | Où le trouver |
|---|---|---|
| La demande est vérifiée | La première personne de votre circuit d'approbation des demandes de décaissement : votre responsable direct, dans une nouvelle entreprise | [Control · Approvals](/control/approvals), et sa cloche |
| Elle est approuvée | La personne suivante du circuit : le CEO, dans une nouvelle entreprise. Si le CEO est aussi la première personne, il répond deux fois | Au même endroit |
| Elle est payée, et la banque est choisie | La personne qui peut payer dans votre entreprise : le CEO seul, dans une nouvelle entreprise | [Payments · Payment Requests](/payments/requests) |

Quand elle est payée, la déclaration dit **Paid** (« Payée »), et Praxis passe l'écriture : au débit ce que vous deviez à l'État, au crédit
la banque. Pour la TVA, c'est le compte 4441. Pour la suivre, appuyez sur les trois points, puis sur **Open the Payment Request**
(« Ouvrir la demande de décaissement »).

### Solder la TVA du mois {#acc-tax-clear}

Praxis n'écrit pas cette écriture. Sans elle, les comptes de TVA collectée et de TVA à récupérer continuent de grandir, et 4441 montre un
paiement sans rien derrière.

- Qui le fait : le comptable.
- Ce que cela change : les comptes de TVA du mois reviennent à zéro, et ce que vous devez est dans un seul compte, 4441.
- Peut-on revenir en arrière ? Par une extourne.

1. Faites la déclaration de TVA du mois, et contrôlez-la. Ne passez cette écriture qu'après : elle vide les comptes que la déclaration lit.
2. Dans la **Trial Balance** du mois, notez le solde de chaque compte qui commence par 443 et par 445.
3. Dans [Accounting · Journals](/accounting/journals), appuyez sur **Post entry** : journal OD, le dernier jour de ce même mois, et la
   déclaration comme pièce, par exemple `TVA 2027-01`.
4. Mettez chaque compte 443 au **Debit** (« Débit ») avec son solde. Mettez chaque compte 445 au **Credit** avec son solde. Mettez 4441 au
   **Credit** avec la différence, qui est le **VAT to Pay** de la déclaration. Si vous avez un crédit de TVA, mettez plutôt 4449 au
   **Debit**.
5. Cochez la case pour valider, puis appuyez sur **Validate & post**.

Vous avez terminé quand les comptes 443 et 445 font zéro dans la balance de ce mois. **TVA Return** (« Déclaration de TVA ») montre maintenant
zéro aussi pour ce mois : c'est normal. Le montant que vous avez déclaré reste sur la déclaration, dans **Declarations / Filing**
(« Déclarations et dépôt »).

> **Important:** Datez-la dans le mois de la déclaration, pas dans le mois suivant. Datée du mois suivant, elle rendrait la TVA de ce
> mois-là trop basse. Demandez à votre comptable de confirmer les comptes la première fois.

#### Les messages que vous pouvez voir

| Message | Ce qu'il veut dire | Ce qu'il faut faire |
|---|---|---|
| Write a month, 2026-06, or a year, 2026. « Écrivez un mois, 2026-06, ou une année, 2026. » | La période n'est pas écrite comme Praxis la lit | Saisissez l'année, un tiret, et le mois sur deux chiffres |
| Choose the company this return is for. « Choisissez la société pour laquelle cette déclaration est faite. » | Vous avez plusieurs sociétés | Choisissez-en une |
| **A Tax Is Declared and Paid Once** « Un impôt se déclare et se paie une seule fois » | Une autre déclaration couvre déjà cet impôt et cette période | Appuyez sur **Open That Return** (« Ouvrir cette déclaration »), et continuez avec celle-là |
| This return is already filed. It cannot be worked out again. « Cette déclaration est déjà déposée. Elle ne peut plus être recalculée. » | Elle a été envoyée aux impôts | Voir [La déposer et la marquer comme déposée](#acc-tax-file) |
| This return is already paid. It cannot be worked out again. « Cette déclaration est déjà payée. Elle ne peut plus être recalculée. » | Elle a été déposée ou payée, et l'argent est parti | La même chose |
| This return is being paid with payment request *number*. Reject that request first. « Cette déclaration est en cours de paiement par la demande de décaissement *number*. Rejetez d'abord cette demande. » | Son paiement est déjà demandé, avec l'ancien montant | Faites rejeter la demande, puis recalculez la déclaration |
| This return is being paid with payment request *number*, and part of it is paid already. « Cette déclaration est en cours de paiement par la demande de décaissement *number*, dont une partie est déjà payée. » | De l'argent est déjà sorti | Faites solder la demande au montant payé, puis recalculez la déclaration |
| This declaration has no amount due. Enter the amount to pay « Cette déclaration n'a aucun montant dû. Saisissez le montant à payer » | Rien n'est dû, ou la déclaration n'a pas de montant, par exemple une DSF | Il n'y a rien à payer d'ici |
| No returns yet « Aucune déclaration pour l'instant » | Personne n'en a fait | Appuyez sur **New Return** |

## Immobilisations {#acc-assets screen=/accounting/assets}

Assets est le registre de ce que l'entreprise achète pour le garder : camions, ordinateurs, meubles, bâtiments. Pour chaque chose, il dit ce
qu'elle a coûté, ce qu'elle vaut aujourd'hui, et quelle part en est comptée en charge chaque mois.

| Partie de la page | Ce qu'elle montre |
|---|---|
| **All Assets** (« Toutes les immobilisations »), **In Use** (« En service »), **Disposed** (« Cédées ») | Combien il y en a. Appuyez sur l'une pour ne voir que celles-là |
| **Acquisition Cost** (« Coût d'acquisition ») | Ce que les immobilisations de la liste ont coûté ensemble |
| **Search assets** (« Rechercher une immobilisation ») | Tapez un nom ou une étiquette |
| La liste | Appuyez sur une ligne pour ouvrir la page de l'immobilisation |

La page d'une immobilisation montre :

| Partie | Ce qu'elle montre |
|---|---|
| La phrase du haut | Où elle en est : en service, entièrement amortie, ou sortie du registre |
| **Depreciation Posted** (« Amortissement comptabilisé ») | Ce qui est déjà compté en charge |
| **Net Book Value** (« Valeur nette comptable ») | **Acquisition Cost** moins **Depreciation Posted** |
| **Asset Details** (« Détails de l'immobilisation ») | Comment son amortissement est calculé |
| **Depreciation Schedule** (« Plan d'amortissement ») | Chaque mois de sa vie, avec le montant, et **Posted** (« Comptabilisé ») ou **To Post** (« À comptabiliser ») |
| **Payment Request** (« Demande de décaissement ») | La demande qui la paie, quand il y en a une |

### Enregistrer une immobilisation {#acc-asset-new needs="MOD-54 create"}

- Ce que cela change : rien dans les comptes. Cela ouvre la page de l'immobilisation et calcule son amortissement, mois par mois. Son coût
  entre dans les comptes quand elle est payée.
- Peut-on revenir en arrière ? Aucun bouton ne supprime une immobilisation, et son coût, son mode, sa durée et sa date ne changent plus
  ensuite. Ayez la facture à côté de vous, et relisez le formulaire deux fois.

1. Ouvrez [Accounting · Assets](/accounting/assets) et appuyez sur **New Asset** (« Nouvelle immobilisation »).
2. Remplissez le formulaire :

   | Champ | Ce qu'il faut saisir | Obligatoire |
   |---|---|---|
   | **Company** (« Société ») | La société à qui elle appartient | Oui |
   | **Tag** (« Étiquette ») | Le numéro sur son étiquette, ou sa plaque d'immatriculation | Non |
   | **Asset** (« Immobilisation ») | Ce que c'est : *Camionnette* | Oui |
   | **Acquisition Cost** (« Coût d'acquisition ») | Ce qu'elle a coûté, en francs. Demandez à votre comptable si la TVA en fait partie | Oui |
   | **Residual Value** (« Valeur résiduelle ») | Ce qu'elle vaudra encore à la fin. Vide veut dire rien | Non |
   | **Depreciation Method** (« Mode d'amortissement ») | **Straight Line** (« Linéaire ») : le même montant chaque mois. **Declining Balance** (« Dégressif ») : plus au début | Oui |
   | **Useful Life (Months)** (« Durée de vie (mois) ») | Combien de temps vous allez vous en servir : `48` pour quatre ans. Votre comptable la donne | Oui |
   | **Acquired On** (« Acquise le ») | Le jour où vous l'avez eue. Son amortissement commence ce mois-là, compté en entier | Oui |
   | **Asset Account** (« Compte d'immobilisation ») | Le compte de classe 2 où elle est tenue : 2451 pour un camion ou une camionnette. La liste peut montrer le numéro sans nom : cherchez-le dans [Chart of Accounts](#acc-coa) | Pour son paiement |
   | **Depreciation Account** (« Compte d'amortissement ») | Le compte de classe 28 où son amortissement s'additionne. Laissé vide, c'est 2845, qui est celui des véhicules | Non |

3. Appuyez sur **Save** (« Enregistrer »).

Vous avez terminé quand la page de l'immobilisation s'ouvre, avec son **Depreciation Schedule** (« Plan d'amortissement »). Personne n'est
prévenu.

> **Tip:** Pour une chose qui n'est pas un véhicule, demandez à votre comptable son compte de classe 28, et
> [ajoutez-le au plan comptable](#acc-coa-new) s'il manque.

### Payer une immobilisation {#acc-asset-pay}

- Qui le fait : le comptable ou Finance.
- Ce que cela change : une demande de décaissement est créée. Les comptes changent quand elle est payée : au débit l'**Asset Account**, au
  crédit la banque.
- Peut-on revenir en arrière ? Tant qu'elle n'est pas payée, la demande peut être rejetée.

Payez-la d'une seule façon. Si la facture du fournisseur a été saisie dans [Payments · Payables](/payments/payables), payez cette facture
là-bas, et n'appuyez pas sur ce bouton : l'immobilisation serait payée deux fois. Si elle a été payée avant que vous n'utilisiez Praxis, il n'y a
rien à payer : son coût va dans les [soldes d'ouverture](#acc-opening).

1. Ouvrez la page de l'immobilisation.
2. Appuyez sur les trois points, puis sur **Request Payment** (« Demander le paiement »).
3. Lisez le montant, puis confirmez.

La demande va aux mêmes personnes que toutes les demandes de décaissement :

1. Elle est vérifiée, puis approuvée, dans [Control · Approvals](/control/approvals) : par votre responsable direct, puis par le CEO, dans une
   nouvelle entreprise.
2. Elle est payée dans [Payments · Payment Requests](/payments/requests), par la personne qui peut payer : le CEO seul, dans une nouvelle
   entreprise. Elle appuie sur **Disburse** (« Décaisser »), et choisit le compte bancaire et le jour.
3. La demande réclame ensuite sa preuve. Joignez-y le reçu ou la facture du fournisseur avec **Justify** (« Justifier »).

Vous pouvez la suivre depuis la partie **Payment Request** (« Demande de décaissement ») de la page de l'immobilisation, qui dit qui elle
attend.

### Comptabiliser un mois d'amortissement {#acc-asset-depreciate}

- Qui le fait : le comptable ou Finance.
- Ce que cela change : un mois du coût de l'immobilisation est compté en charge : au débit 6813, au crédit son compte d'amortissement, dans le
  journal OD, au dernier jour de ce mois. Le bénéfice baisse de ce montant.
- Peut-on revenir en arrière ? Chaque mois se comptabilise une fois. L'écriture peut être extournée dans Journals, mais le mois reste marqué
  **Posted** (« Comptabilisé ») ici.

Faites-le tous les mois, avant de clôturer le mois, pour chaque immobilisation en service.

1. Ouvrez l'immobilisation depuis [Accounting · Assets](/accounting/assets).
2. Appuyez sur **Post Depreciation** (« Comptabiliser l'amortissement »). Le premier mois pas encore comptabilisé est choisi :
   comptabilisez-les dans l'ordre.
3. Lisez le montant et les comptes, puis appuyez sur **Post Depreciation**.

Vous avez terminé quand le mois dit **Posted** dans le **Depreciation Schedule**, et que **Net Book Value** a baissé. **Open the Entry**
(« Ouvrir l'écriture ») ouvre Journals, où l'écriture est dans la liste. Passez ensuite à l'immobilisation suivante.

Si une immobilisation a été achetée il y a longtemps, comptabilisez d'abord ses mois passés. Un mois d'avant le début de vos comptes, ou un mois
clôturé, ne peut pas être comptabilisé : demandez à votre comptable de mettre cette part dans les soldes d'ouverture.

### Céder une immobilisation {#acc-asset-dispose}

- Qui le fait : dans une nouvelle entreprise, Management ou le CEO. Le comptable ne voit pas le bouton : il le
  demande à l'un d'eux.
- Ce que cela change : l'immobilisation sort du registre pour de bon, et on ne peut plus comptabiliser d'amortissement pour elle. Rien n'est
  écrit dans les comptes : c'est la tâche suivante.
- Peut-on revenir en arrière ? Non. Si la vente est annulée ensuite, il faut l'enregistrer de nouveau, comme une nouvelle immobilisation.

Avant d'appuyer :

- l'amortissement est comptabilisé jusqu'au mois de la vente. Ce qui ne l'est pas ne pourra plus l'être ;
- l'argent de la vente est arrivé, ou vous avez le papier signé ;
- vous avez noté les trois montants du haut de la page : **Acquisition Cost**, **Depreciation Posted** et **Net Book Value**.

1. Ouvrez la page de l'immobilisation et appuyez sur les trois points, puis sur **Dispose** (« Céder »).
2. Choisissez le jour dans **Disposed On** (« Cédée le »).
3. Saisissez le prix dans **Sold For** (« Vendue pour »). Laissez vide si elle a été jetée.
4. Lisez le gain ou la perte, et notez-le : la page ne le montre plus ensuite. C'est le prix moins la
   **Net Book Value**.
5. Appuyez sur **Dispose**.

Vous avez terminé quand l'immobilisation dit **Disposed** (« Cédée »). Toutes les personnes qui peuvent ouvrir Assets sont prévenues. Donnez au
comptable le jour, le prix et le gain ou la perte : il [écrit maintenant la vente](#acc-asset-sale). Les mois d'après la vente peuvent encore dire
**To Post** (« À comptabiliser ») sur la page. Laissez-les.

### Écrire la vente d'une immobilisation {#acc-asset-sale}

- Qui le fait : le comptable, une fois l'immobilisation cédée.

D'abord, une personne a sorti l'immobilisation du registre ([Céder une immobilisation](#acc-asset-dispose)). Le registre l'a laissée partir,
mais les comptes l'ont encore. Deux écritures dans
[Accounting · Journals](/accounting/journals) remettent les choses en ordre, toutes deux dans le journal OD et au jour de la vente. Votre
comptable confirme les comptes. Voici ceux du plan comptable que Praxis vous donne :

| Écriture | Au débit | Au crédit |
|---|---|---|
| L'immobilisation sort des comptes | Son compte d'amortissement, par exemple 2845, avec le **Depreciation Posted**. Puis 812, avec la **Net Book Value** | Son **Asset Account**, par exemple 2451, avec l'**Acquisition Cost** |
| Le prix est gagné | Le compte bancaire que l'argent a atteint, avec le prix. Ou 485, si l'acheteur n'a pas encore payé | 822, avec le prix |

Un exemple : un camion qui a coûté 12 000 000 XAF, avec 9 000 000 d'amortissement comptabilisé, est vendu 4 000 000. La première écriture met au
débit 2845 pour 9 000 000 et 812 pour 3 000 000, et au crédit 2451 pour 12 000 000. La deuxième met la banque au débit et 822 au crédit pour
4 000 000. Le gain est de 1 000 000. Si la vente porte de la TVA, la deuxième écriture a une troisième ligne : demandez à
votre comptable sur quel compte elle va. Dans **Source Document Ref** (« Référence de la pièce »), saisissez le numéro du papier de la vente.

Vous avez terminé quand, dans la **Trial Balance**, il ne reste rien de l'immobilisation dans ses deux comptes, et que Hao net dans le
**Compte De Résultat** est le gain ou la perte lu au moment de la cession.

#### Les messages que vous pouvez voir

| Message | Ce qu'il veut dire | Ce qu'il faut faire |
|---|---|---|
| Give the asset its account before paying for it « Indiquez le compte comptable de l'immobilisation avant de la payer » | Son **Asset Account** est vide | Appuyez sur les trois points, modifiez l'immobilisation, et donnez-lui son compte de classe 2 |
| This month was already posted. « Ce mois est déjà comptabilisé. » | Quelqu'un l'a comptabilisé avant vous | Rien. Passez au mois suivant |
| Depreciation for *month* could not be posted to the general ledger | La comptabilité a refusé. Les mots qui suivent disent pourquoi, le plus souvent parce que le mois est clôturé | Faites ce que disent ces mots |
| Asset already disposed | Elle est déjà sortie du registre | Rien |
| No assets yet « Aucune immobilisation » | Rien n'est enregistré | Appuyez sur **New Asset** |

#### À lire aussi

- [Trésorerie, devises et taxes](#mdm-treasury)
- [La paie](#pay-payroll)
- [Mettre à jour les taux pour une nouvelle loi de finances](#rates-where)
- [Les approbations](#ctl-approvals)
- [Modifier ce qu'un rôle peut faire](#ctl-role-access)
