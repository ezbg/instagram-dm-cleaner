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

> **Note :** Si le panneau affiche **Chat not found**, il n'a pas pu prouver quel fil est à l'écran et préfère ne rien lire. Remonte un peu dans la conversation pour qu'Instagram charge d'anciens messages, puis clique sur **Retry**. S'il affiche **Can't delete yet**, retire un message à la main dans ce chat, puis **Retry**.

## Retirer des messages

Clique sur **Delete all**, vérifie le nombre de messages et l'interlocuteur rappelés dans la confirmation, puis clique sur **Yes, delete**. Un double clic ne confirme pas. Le compteur indique le pourcentage et le débit de suppression en direct.

* **Custom range :** Limite la suppression aux messages compris entre deux bornes, choisies dans la liste ou directement dans le chat.
* **Stop / Resume :** Interrompt immédiatement les requêtes en cours et permet de reprendre aux messages restants. Une requête coupée en vol a pu aboutir côté Instagram : clique sur **Verify** à la fin pour contrôler.
* **429 ou coupure réseau :** La suppression s'arrête et garde la liste de ce qui reste. **Retry** reprend, après le délai demandé par Instagram quand il en donne un.
* **Réduire (`∨`) / Fermer (`×`) :** Replie le panneau sur la barre de titre ou le ferme en nettoyant proprement le script de la page.

## Tests

`node --test` à la racine du projet (Node 22, rien à installer). Ils couvrent le scan, la suppression, l'arrêt et la reprise contre une fausse API.
