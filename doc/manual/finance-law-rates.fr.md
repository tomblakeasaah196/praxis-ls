---
title: Mettre à jour les taux après une nouvelle loi de finances
summary: Quand une loi de finances modifie un taux d'impôt ou de paie, saisissez le nouveau taux à partir du jour où il s'applique. Les mois précédents gardent l'ancien.
---

Chaque année, la loi de finances du Cameroun peut modifier un taux d'impôt ou de paie à partir du
1er janvier. Dans Praxis, un taux n'est jamais écrasé. Vous ajoutez une nouvelle version à partir
du jour où elle s'applique, et chaque mois antérieur à ce jour garde le taux qu'il avait. Une fiche de paie de
décembre recalculée en février utilise toujours le taux de décembre. Cette page s'adresse à la personne qui
tient les taux, en général le comptable.

> **Important:** Saisissez un taux uniquement à partir de la loi signée et publiée, jamais à partir d'un
> projet ou d'un article de presse. Un projet peut encore changer avant sa signature.

## Où se trouvent les taux {#rates-where needs="MOD-07 view or MOD-17 view"}

Tous les taux se trouvent sur un seul écran, [Master Data · Tax](/master/tax-jurisdictions),
regroupés par familles : TVA, retenues, impôt sur les sociétés, paie et autres impôts. La famille de la paie,
**Payroll & Social** (« Paie & social »), contient CNPS, CFC, FNE, CAC, IRPP, RAV et TDL. La paie les y lit pour le mois
qu'elle calcule.

Vous pouvez aussi voir les taux de paie depuis [People & HR · Payroll](/hr/payroll) : appuyez sur
**Rates** (« Taux »). La fenêtre liste chaque taux de paie en vigueur, le jour à partir duquel il s'applique
et sa référence légale. Appuyez sur **History** (« Historique ») sur un taux pour voir ses versions
précédentes avec leurs dates, par exemple `01/01/2026 to 31/12/2026`.

| Vous pouvez | Avec |
|---|---|
| Voir les taux de paie | Un accès à la paie ou à l'écran des impôts |
| Modifier un taux | Le droit de modifier l'écran des impôts |

Sans le droit de modifier l'écran des impôts, la fenêtre **Rates** indique **Read only** (« Lecture
seule ») et n'a pas de bouton **Update** (« Mettre à jour »).

## Saisir un nouveau taux {#rates-enter needs="MOD-07 edit"}

### Modifier un pourcentage {#rates-percentage needs="MOD-07 edit"}

CNPS, CFC, FNE, CAC et la TVA sont des pourcentages.

1. Ouvrez [Master Data · Tax](/master/tax-jurisdictions) et choisissez votre pays.
2. Ouvrez la famille, par exemple **Payroll & Social** (« Paie & social »).
3. Appuyez sur **Amend Rate** (« Modifier le taux ») sur la ligne du taux. Depuis la paie, vous pouvez aussi appuyer sur **Rates**
   (« Taux »), puis sur **Update** (« Mettre à jour ») sur le taux : le même formulaire s'ouvre.
4. Saisissez le nouveau taux dans **Rate %** (« Taux % »).
5. Réglez **Effective From** (« En vigueur à partir du ») sur le jour où la loi s'applique, en général
   `01/01/2027`.
6. Saisissez l'article et l'année dans **Legal Reference** (« Référence légale »), par exemple `LF 2027 art. 12`.
7. Appuyez sur **Amend Rate**.

L'ancienne version se termine désormais la veille, et la nouvelle commence ce jour-là. Rien de ce qui précède
ne change. **Effective From** doit être postérieur au jour où la dernière version a commencé : le formulaire
propose ce jour au plus tôt.

Si la nouvelle version a une mauvaise date et n'a pas encore commencé, appuyez sur **History** (« Historique »)
sur le taux, puis sur **Withdraw** (« Retirer ») sur cette version. La version précédente continue de
s'appliquer comme si rien n'avait été saisi.

### Modifier un barème ou une table de montants {#rates-bands needs="MOD-07 edit"}

L'IRPP est un barème de pourcentages par tranche de revenu. La RAV et la TDL sont un montant fixe pour chaque
tranche de salaire : la RAV selon le brut mensuel, par mois ; la TDL selon le salaire de base mensuel, par an,
retenue par douzième chaque mois.

1. Appuyez sur **Amend Rate** (« Modifier le taux ») sur IRPP, RAV ou TDL (ou sur **Update** (« Mettre à jour ») depuis la fenêtre
   **Rates** (« Taux ») de la paie).
2. Appuyez sur **Scales, Caps & Risk Classes (IRPP / CNPS)** (« Barèmes, plafonds et classes de risque
   (IRPP / CNPS) ») si le détail n'est pas affiché.
3. Pour la RAV ou la TDL, sous **Fixed amounts by band** (« Montants fixes par tranche ») :

   | Champ | Ce qu'il faut saisir |
   |---|---|
   | **Up to** (« Jusqu'à ») | Le haut de la tranche, en XAF. La limite de chaque tranche est supérieure à la précédente |
   | Montant | Ce qui est dû pour un salaire dans cette tranche |
   | **Above** (« Au-delà de ») | Le montant pour tout salaire au-dessus de la dernière limite |
   | **Amounts Are** (« Montants ») | **Per Month** (« Par mois ») pour la RAV, **Per Year** (« Par an ») pour la TDL, comme la loi les énonce |
   | **Nothing Due Below** (« Rien n'est dû en dessous de ») | Le salaire en dessous duquel rien n'est dû (TDL : `62000`). Laissez vide s'il n'y en a pas |

   Appuyez sur **Add band** (« Ajouter une tranche ») pour une autre tranche. Appuyez sur ✕ pour en retirer une.
4. Pour l'IRPP, modifiez les tranches et les pourcentages sous **Progressive scale (barème)** (« Barème progressif »).
5. Réglez **Effective From** (« En vigueur à partir du ») et **Legal Reference** (« Référence légale »),
   puis appuyez sur **Amend Rate**.

### Ce qui se passe pour la paie {#rates-payroll needs="MOD-07 edit"}

Quand vous modifiez un taux de paie, chaque mois de paie à l'état **Computed** (« Calculée ») qui se termine à la nouvelle
date ou après est recalculé avec le nouveau taux, immédiatement. Un message nomme les mois concernés. Un mois
déjà soumis, approuvé, validé ou payé n'est pas modifié. Un mois encore ouvert prend le nouveau taux lors de
son calcul.

Si un mois n'a pas pu être recalculé, un message le nomme et en donne la raison. Ce mois garde l'ancien taux
jusqu'à ce que vous le recalculiez depuis son traitement de paie.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Payroll recomputed with the new rate: January 2027 | Les mois nommés utilisent désormais le nouveau taux | Vérifiez les totaux du traitement de paie |
| The January 2027 payroll was not recomputed and keeps the old rate: *reason* | Ce mois n'a pas pu être recalculé | Ouvrez le traitement de paie et appuyez sur **Recompute** (« Recalculer ») une fois la cause réglée |
| The table needs one top band, for everything above the last limit. | **Above** (« Au-delà de ») n'a pas de montant | Saisissez le montant de la tranche supérieure |
| Each band's upper limit must be higher than the one before it. | Deux limites sont égales ou dans le désordre | Corrigez les limites |
| Every band needs an amount of 0 or more. | Une tranche n'a pas de montant | Saisissez `0` pour une tranche où rien n'est dû |
| Both accounts are required | Le compte de débit ou de crédit est vide | Laissez les comptes tels qu'ils étaient : les retenues de paie sont débitées au 422 |
| The new rate must start after 01/01/2027, the start of the latest version. The earliest date allowed is 02/01/2027. | **Effective From** (« En vigueur à partir du ») est antérieur ou égal au jour où commence la dernière version | Choisissez un jour plus tardif, ou retirez d'abord la dernière version si sa date est fausse |

#### Voir aussi

- [Où se trouvent les taux](#rates-where)
