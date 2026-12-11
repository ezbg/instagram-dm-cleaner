<div align="center">

<sub>INSTAGRAM WEB / JAVASCRIPT</sub>

# Instagram DM Cleaner

Retrouve et supprime tes messages dans un fil Instagram Direct via l'API GraphQL.

</div>

**[Ouvrir le script](./instagram-dm-cleaner.js)** · [Premier scan](#premier-scan) · [Retirer des messages](#retirer-des-messages)

## Premier scan

1. Ouvre une conversation sur Instagram Web.
2. Dans la console du navigateur, colle et exécute le script (ton compte est détecté automatiquement, aucune configuration requise).
3. Clique sur **Scan chat**. Le panneau remonte tout l'historique et affiche en temps réel le nombre exact de messages envoyés par ton compte.

> **Note :** Au premier lancement sur une conversation, le chat peut défiler automatiquement vers le haut quelques secondes pour récupérer les identifiants internes du fil.

## Retirer des messages

Vérifie le pseudo de l'interlocuteur affiché dans l'en-tête du panneau, puis clique sur **Delete all → Yes, delete**. Le compteur indique le pourcentage et le débit de suppression en direct.

* **Stop / Resume :** Interrompt immédiatement les requêtes en cours et permet de reprendre exactement aux messages restants.
* **Réduire (`∨`) / Fermer (`×`) :** Replie le panneau sur la barre de titre ou le ferme en nettoyant proprement le script de la page.