# Mystère de Noël Team RH Colas
https://devfwfw.github.io/santa/

Application Secret Santa pour l'équipe. Chaque collègue reçoit un lien personnel : le Père Noël arrive en courant, annonce que son ami secret est tout proche, puis la magie opère dans un tourbillon de neige scintillante qui révèle la photo et le nom de la personne à qui offrir un cadeau.

Prototype : tout est contenu dans les liens, aucun serveur ni base de données.

## Utilisation

1. Ouvrir l'atelier (la page sans lien personnel).
2. Coller la carte des duos, une ligne par duo : `Celui qui offre > Celui qui reçoit`.
3. Facultatif : ajouter les règles du jeu (affichées au clic sur le bouton « i ») et la photo de chaque personne qui reçoit.
4. Choisir le type de lien (court chiffré par défaut). Avec GitHub connecté, `cadeaux.json` est publié automatiquement (voir ci-dessous).
5. Copier le lien de chaque collègue et le lui envoyer en privé.

Chaque lien ne révèle que la personne à offrir.

## Liens courts chiffrés

Le lien ne contient qu'un identifiant et une clé (environ 30 caractères : `#k-…`). Les données de chaque personne (nom, photo, règles) sont chiffrées en AES-GCM avec la clé de son lien et rangées dans `cadeaux.json`, publié avec le site. Le fichier est illisible sans le lien. Les identifiants et clés sont générés une fois et gardés dans le navigateur de l'organisateur : les liens ne changent pas quand on modifie la carte.

### Publication automatique (recommandé)

À faire une seule fois, sur l'appareil de l'organisatrice :

1. Créer un jeton GitHub « Fine-grained » sur https://github.com/settings/personal-access-tokens/new : accès limité au dépôt de l'appli, permission *Contents* en *Read and write*, expiration après l'échange des cadeaux.
2. Dans l'atelier, étape 04, coller le jeton et cliquer sur « Connecter GitHub ».

Ensuite, `cadeaux.json` se publie tout seul : quelques secondes après chaque changement (duo, photo, règle, qualité), l'atelier l'envoie dans le dépôt, ce qui relance le workflow GitHub Pages. L'atelier vérifie le site et affiche « Liens en ligne » quand on peut envoyer les liens (1 à 3 minutes). S'il n'y a rien de nouveau, rien n'est envoyé.

Le jeton reste dans le navigateur de l'organisatrice (bouton « Déconnecter GitHub » pour l'effacer). Les commits sont faits au nom du compte qui a créé le jeton.

Si un collègue ouvre son lien avant la fin de la mise en ligne, l'appli lit le fichier directement dans le dépôt ; sinon elle affiche « Encore un peu de patience ».

### Sans connexion GitHub

1. Cliquer sur « Télécharger cadeaux.json ».
2. Ajouter ce fichier à la racine du dépôt (à côté de `build.mjs`) et valider : `build.mjs` le copie dans le site.
3. Attendre la fin de la publication, puis envoyer les liens.

Sans connexion, refaire les étapes 1 à 3 si une photo, une règle ou un duo change. Les liens autonomes `#t-…` et `#s-…` fonctionnent toujours sans fichier.

## Lancer en local

```bash
npm install
npm run build      # produit dist/index.html (un seul fichier autonome)
npm start          # build puis http://localhost:8080
```

Pour figer l'adresse utilisée dans les liens (par exemple l'adresse d'hébergement) : `node build.mjs https://mon-adresse/`. Sans argument, l'adresse est détectée au chargement.

## Structure

- `src/stage.js` : scène 3D (three.js) avec le Père Noël, la forêt, les étincelles et le tourbillon de neige.
- `src/publish.js` : publication automatique de `cadeaux.json` avec l'API GitHub.
- `src/main.js` : atelier de l'organisateur, encodage des liens, page de révélation, panneau des règles.
- `template.html` : styles (bleu nuit, palette Père Noël, polices) et squelette de la page.
- `build.mjs` : assemble tout dans `dist/index.html`.

## Polices

Toutes les polices sont libres de droits, y compris pour un usage en entreprise, et sont intégrées automatiquement au build par les paquets `@fontsource` :

- Montserrat (texte) : licence SIL OFL 1.1.
- Norican (titres, nom révélé, logo) : licence SIL OFL 1.1.

Pour rester proche d'un rendu « script » même si la police ne se charge pas, les titres ont comme polices de secours des polices installées avec Windows et Office (Brush Script MT, Freestyle Script, Segoe Script). Elles ne sont pas intégrées au fichier : Microsoft vend une licence séparée pour les redistribuer dans un site ou une application. Pour les utiliser dans Word, Norican s'installe comme n'importe quelle police (fichier gratuit sur Google Fonts).

## Limites connues

- Les liens contiennent leurs données encodées (base 62) : à envoyer en message privé. Avec une photo, un lien fait de 3 000 à 6 000 caractères selon la qualité choisie (mail ou Teams, pas SMS). Les anciens liens `#s-…` restent lisibles. 
- La qualité des photos se règle dans l'atelier (léger 176 px, standard 240 px, fin 320 px) : plus la photo est fine, plus le lien est long.
- L'atelier (duos, règles, photos, adresse) est enregistré dans le navigateur de l'organisateur, sur cet appareil seulement. Le bouton « Tout effacer » le vide.
- Les liens sont de la forme `#t-…` (lettres et chiffres uniquement), ce qui reste lisible même dans un iframe qui ne garde que `#nom` dans l'adresse.

## Idées pour la suite

- Stocker les duos côté serveur avec des liens courts, plus sûrs et sans limite de taille. (Si disponibilitée azure est mise en place) 
- Remplir les règles du jeu.
- Père Noël plus détaillé (modèle 3D libre de droits). a ameliorer dès que possible
