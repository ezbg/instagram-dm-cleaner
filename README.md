<div align="center">
  <picture><source media="(max-width: 600px)" srcset="assets/readme/banner-mobile.svg"><img src="assets/readme/banner.svg" alt="Instagram DM Cleaner: Retrouve et supprime tes messages dans une conversation" width="100%"></picture>
</div>

<br>

<p align="center">
  <picture><img src="assets/readme/step-1.svg" alt="1. Ouvre un chat, Sur Instagram Web" width="260"></picture>
  <picture><img src="assets/readme/step-2.svg" alt="2. Colle le script, Dans la console" width="260"></picture>
  <picture><img src="assets/readme/step-3.svg" alt="3. Scan puis Delete, Avec confirmation" width="260"></picture>
</p>

<p align="center">
  <picture><img src="assets/readme/preview.svg" alt="Aperçu animé: Instagram DM Cleaner" width="440"></picture>
</p>

## Utilisation

1. Ouvre une conversation sur [Instagram](https://www.instagram.com/direct/inbox/) dans ton navigateur.
2. Ouvre la console (`F12`), colle [`instagram-dm-cleaner.js`](instagram-dm-cleaner.js) et valide. Ton compte est détecté tout seul.
3. Clique sur **Scan chat** : le panneau remonte l’historique et compte tes messages.
4. Clique sur **Delete all**, vérifie le nombre et la personne, puis **Yes, delete**.

## Panneau

| Bouton | Effet |
| --- | --- |
| **Custom range** | Supprime seulement entre deux messages choisis |
| **Stop** / **Resume** | Coupe tout de suite, puis reprend où tu en étais |
| **Verify** | Contrôle qu’il ne reste rien |
| **Retry** | Reprend après une coupure réseau |

## Bon à savoir

- **La suppression est définitive**, pour toi et pour l’autre personne.
- Le script passe par l’API d’Instagram, qui limite les suppressions trop rapides. Il fait alors une pause et reprend tout seul.
- **Chat not found** : remonte un peu dans la conversation, puis clique sur **Retry**.
- **Can’t delete yet** : retire un message à la main dans ce chat, puis **Retry**.

## Plus de détails

<details>
<summary><b>Quand Instagram bloque (429)</b></summary>
<br>

Instagram limite le nombre de requêtes. Quand une erreur **429** arrive pendant une suppression, le script se met en pause (30 s, puis 60 s, 2 min, 5 min, ou plus si Instagram demande un délai plus long), divise par deux le nombre de requêtes en parallèle et reprend automatiquement les messages restants. Le panneau affiche le compte à rebours. **Stop** marche aussi pendant une pause, mais **Resume** attend la fin du délai. Si un 429 revient après 4 pauses, le script s'arrête et tu peux relancer plus tard avec **Retry**, sans rien perdre. Pendant un scan, un 429 arrête le scan : relance le avec **Retry**.

</details>

<details>
<summary><b>Suppression, arrêt et reprise</b></summary>
<br>

Clique sur **Delete all**, vérifie le nombre de messages et l'interlocuteur rappelés dans la confirmation, puis clique sur **Yes, delete**. Un double clic ne confirme pas. Le compteur indique le pourcentage et le débit de suppression en direct.

* **Custom range :** Limite la suppression aux messages compris entre deux bornes, choisies dans la liste ou directement dans le chat.
* **Stop / Resume :** Interrompt immédiatement les requêtes en cours et permet de reprendre aux messages restants. Une requête coupée en vol a pu aboutir côté Instagram : clique sur **Verify** à la fin pour contrôler.
* **Coupure réseau :** La suppression s'arrête et garde la liste de ce qui reste. **Retry** reprend.
* **Réduire (`∨`) / Fermer (`×`) :** Replie le panneau sur la barre de titre ou le ferme en nettoyant proprement le script de la page.

</details>

<details>
<summary><b>Tests</b></summary>
<br>

`node --test` à la racine du projet (Node 22, rien à installer). Ils couvrent le scan, la suppression, l'arrêt et la reprise contre une fausse API.

</details>

---

<div align="center">
  <sub>Un bug ou une idée ? <a href="https://github.com/ezbg/instagram-dm-cleaner/issues">Ouvre une issue</a>.</sub>
</div>
