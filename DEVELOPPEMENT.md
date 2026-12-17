# Dyna Prix — dossier de reprise du développement

Dernière mise à jour documentaire : 29/11/2026.
Ce fichier est un point de départ pour toute nouvelle conversation de développement. Le code du dépôt reste la source de vérité : relire les fichiers concernés avant toute modification. Mettre à jour ce document après chaque évolution importante.

## 1. Dépôt et environnement

- GitHub : https://github.com/oreaweb/dyna-prix — branche main.
- Site cible : https://dynacad.carrefour.com/* (session Dynacad existante).
- Deux userscripts JavaScript indépendants, exécutés par Tampermonkey à document-idle, sans grant spécifique. Pas de compilation nécessaire.
- Environnement mobile de référence : Microsoft Edge Android avec Tampermonkey. Ne pas supposer que Chrome Android ou Samsung Internet permettent la même installation.
- L'expérience Android Studio / APK a été abandonnée pour le moment à la demande de l'utilisateur. Continuer avec Tampermonkey, sauf demande explicite contraire.
- Interface en français, adaptée aux téléphones, boutons facilement accessibles.

| Fichier | Version constatée au 28/11/2026 |
| --- | --- |
| dyna-prix.user.js | 0.9.11 |
| dyna-reception.user.js | 0.4.22 |
| stats/app.js | 0.7.2 |

Installation/mise à jour :
- Prix : https://raw.githubusercontent.com/oreaweb/dyna-prix/main/dyna-prix.user.js
- Réception : https://raw.githubusercontent.com/oreaweb/dyna-prix/main/dyna-reception.user.js
- Stats : https://oreaweb.github.io/dyna-prix/stats/

## 2. Dyna Prix

Script dyna-prix.user.js. Interface construite dans openApp(), conteneur dynaprix-app et panneau dp-panel. Lanceur addLauncher().

### Fonctionnalités
- Recherche par EAN ou libellé, résultats et sélection de produit.
- Prix d'achat HT, TVA, majoration configurable (35 % par défaut), calcul du prix TTC proposé : achat HT × (1 + TVA/100) × (1 + majoration/100). Ne pas confondre majoration sur coût et taux de marge sur vente.
- Options d'arrondi, copie rapide, historique, contrôle DLC, alertes d'anomalies produit, ouverture du produit dans Dynacad.
- Affichage du code-barres EAN-13 en SVG, contrôle de la clé via ean13Bits().
- Scan caméra, flash si disponible, bip et vibration selon réglages.
- Importation de photo et prise de photo native, validées par l'utilisateur.
- Identification du magasin à partir de la session Dynacad et recherche de son nom.
- Mode diagnostic avec copie et effacement du journal.

### Scanner : décisions à conserver
- startScanner() utilise BarcodeDetector (EAN-13, EAN-8, UPC-A, UPC-E selon formats supportés) et getUserMedia avec video: { facingMode: { ideal: "environment" } }, audio: false.
- Détection vidéo toutes les 350 ms, garde busy pour éviter les lectures simultanées. Après détection numérique, remplir dp-ean, émettre input, arrêter la caméra, jouer le feedback, compter le scan et lancer searchProduct().
- stopScanner() libère les pistes et arrête le timer. Flash conditionné aux capacités du périphérique, préférence mémorisée.
- Certains téléphones donnent une image floue dans le navigateur malgré une bonne caméra native. En v0.8.50, essai de résolution idéale 1920×1080, 24/30 fps et autofocus continu : aucun gain constaté par l'utilisateur. Réglages retirés en v0.8.51. Ne pas réintroduire sans raison/test.
- Les boutons dp-photo et dp-photo-camera ouvrent respectivement un input file image/* et un input file image/* avec capture=environment. Le navigateur décide de l'interface native.
- scanPhoto(file) utilise createImageBitmap ou Image avec URL objet, puis canvas (image entière limitée à 2400 px, 1400 px, puis recadrage central limité à 2000 px). Lecture locale par BarcodeDetector, aucun envoi de photo à un serveur. Libérer bitmap/URL. Recherche automatique si succès. Si échec, message et saisie manuelle possible.
- L'import photo ne constitue pas un décodeur indépendant de BarcodeDetector : si cette API est absente, la lecture photo est également indisponible. Pas de bibliothèque de secours actuellement.
- L'utilisateur a confirmé que la prise de photo et l'import fonctionnent parfaitement ; préserver ces fonctions.

### Session, stockage et diagnostic
- getSiteEan(), getStoreName(), getCookie(), searchProduct() : consulter le code avant de modifier les appels Dynacad.
- Endpoints observés : /api/authenticate, /api/stores/search?size=2, /api/products/search. Authentification via session existante et XSRF ; ne jamais enregistrer les valeurs des cookies ou jetons dans les logs/documentation.
- Récupération sur HTTP 401 : mémorisation de la recherche, rechargement et reprise automatique après stabilisation Dynacad ; garde contre boucle de rechargement.
- Clés de stockage : dynaprix-margin, dynaprix-history, dynaprix-settings, dynaprix-torch, dynaprix-auth-recovery, dynaprix_diagnostic.
- Réglages par défaut : vibration=true, sound=false, history=true, dlcControl=false, diagnostic=false, rounding="none", quickCopy=false.
- diagnosticLog() n'écrit que si diagnostic actif. Depuis 0.8.53, date et heure locales fr-FR : JJ/MM/AAAA HH:mm:ss — message. Les anciennes entrées ne sont pas converties.
- Exemple de diagnostic : demande d'authentification, présence/absence XSRF (jamais sa valeur), statut HTTP, recherche EAN/libellé, récupération 401.

## 3. Dyna Réception

Script dyna-reception.user.js, indépendant de Prix. Lanceur launcher(), interface open(), conteneur dr-app.
- Charge les commandes du magasin, filtre par statut et date de livraison, agrège les articles attendus.
- Contrôle par EAN saisi/scanné, quantités, corrections, articles non prévus, rapport des manquants/excédents/conformes.
- Fonctions clés : loadOrders(), renderDates(), loadDate(), render(), add(), applyQty(), editQty(), qtyPanel(), showReport(), start(), stop().
- Recherche des articles inattendus via findProduct() et /api/products/search ; commandes via /api/stores/{site}/orders?orderStatus=VALUED.
- Progression locale par magasin/statut/date : dynareception|{site}|{statut}|{date}, saveProgress()/restoreProgress().
- Synchronisation Supabase : table reception_operations, syncWrite()/syncPull(), identifiants d'opération uniques ; polling 3 secondes quand l'interface est ouverte avec date sélectionnée. Relire le code pour la sémantique exacte des corrections/réinitialisations avant de toucher à la synchronisation.
- Ne pas modifier Réception lorsqu'une demande porte seulement sur Prix. L'import photo de Prix n'a pas été porté dans Réception.

## 4. Mise à jour Tampermonkey (les deux scripts)

- dynaCheckUpdate() vérifie le @version distant sur GitHub raw avec cache-busting, à l'ouverture et périodiquement (5 minutes). Comparaison numérique des segments.
- Bannière ambre si version plus récente, bouton « Mettre à jour maintenant ».
- Le bouton utilise window.open(DYNA_SCRIPT_URL,"_blank","noopener,noreferrer"). Tampermonkey affiche sa confirmation ; l'utilisateur clique sur « Mettre à jour » puis revient sur l'onglet Dynacad si nécessaire.
- Écouteurs blur/focus/visibilitychange : détecter le départ puis le retour visible (garde 800 ms), sauvegarder l'état, recharger après 700 ms ; nettoyage après 10 minutes.
- Prix : sessionStorage dynaprix|after-update (requête, résultat affiché, majoration, défilement), saveUpdateState()/restoreUpdateState().
- Réception : sessionStorage dynareception|after-update (date, statut, saisie, rapport). Réouverture après rechargement. Caméra non redémarrée automatiquement.
- Limite : le retour déclenche le rechargement sans vérifier que la mise à jour a réellement été confirmée.
- Ne pas tenter de forcer le retour automatique à l'onglet Dynacad : window.focus() (Prix 0.8.44 / Réception 0.4.20) et navigation même onglet location.assign (Prix 0.8.47/48) n'ont pas fonctionné correctement sur Edge Android. Retour au mécanisme fiable en Prix 0.8.49. L'utilisateur accepte le retour manuel.
- Préserver les instructions de la bannière expliquant la confirmation et le retour manuel.

## 5. Dyna Stats et Supabase

- Tableau de bord GitHub Pages : https://oreaweb.github.io/dyna-prix/stats/
- stats/app.js, version 0.6.1. Projet Supabase utilisé par les scripts et le tableau de bord.
- Événements envoyés à dyna_stats_events via REST, stat(event), avec outil, version et identifiant de terminal ; vérifier le schéma réel avant modification.
- Identifiant UUID local partagé entre les deux scripts sur la même origine : localStorage dyna|stats_terminal_id. Affichage du code court : 8 premiers caractères en majuscules dans le pied de page et dans Stats. Conserver l'UUID complet pour la télémétrie.
- Stats : authentification Google, vérification du compte autorisé, périodes prédéfinies/personnalisées, comparaison période précédente, filtres Prix/Réception, KPI, activité journalière/horaire/hebdomadaire, terminaux actifs, versions et alias de terminaux.
- RPC dyna_stats_summary_range et dyna_stats_activity_range ; consulter stats/app.js pour les autres requêtes et paramètres.
- Fuseau de reporting Europe/Paris. Le taux de réussite des recherches est une estimation, pas une mesure exacte.
- Ne pas recopier les identifiants personnels, clés, cookies ou jetons dans ce document. Ne jamais exposer de clé service_role dans le frontend. Vérifier les politiques RLS et autorisations serveur avant tout changement Supabase ; la vérification frontend seule ne constitue pas une protection serveur.
- Les migrations et politiques de la base n'ont pas été auditées lors de cette rédaction. Ne pas supposer leur état ni modifier la base sans vérification.

## 6. Procédure obligatoire pour chaque publication

1. Lire le fichier actuel sur GitHub (main), relever sa version et son SHA. Ne jamais partir uniquement d'un ancien extrait de conversation.
2. Modifier uniquement le périmètre demandé ; conserver les fonctions validées et les autres applications.
3. Vérifier les remplacements, relire le diff, vérifier la syntaxe JavaScript (node --check si disponible) et tester autant que possible avant publication. Distinguer tests réalisés et tests restant à faire sur téléphone.
4. Incrémenter le numéro de version du script concerné. Dans chaque userscript, quatre emplacements à synchroniser : métadonnée @version, version de télémétrie, constante DYNA_SCRIPT_VERSION, version visible dans l'interface.
5. **IMPÉRATIF : actualiser aussi la date ET l'heure de publication affichées dans l'interface, au fuseau Europe/Paris, au format JJ/MM/AAAA HHhMM.** Ne pas reprendre une ancienne date. Vérifier l'heure réelle, ne pas l'inventer. Cela s'applique aussi aux versions de test sans modification fonctionnelle. Plusieurs oublis ont déjà été signalés.
6. Si demande de version de test : modifier seulement les quatre marqueurs de version et la date/heure, sans changement fonctionnel.
7. Publier sur GitHub avec un message explicite, SHA courant pour éviter les écrasements concurrents. Relire le fichier publié et vérifier les marqueurs. Pour Stats, vérifier son propre mécanisme de version/cache avant publication.
8. Indiquer à l'utilisateur la version publiée, les changements, les éventuelles limites et tests non réalisés. Ne pas annoncer une publication si le commit a échoué.
9. Actualiser DEVELOPPEMENT.md lorsque les fonctionnalités, décisions ou procédures évoluent ; maintenir le tableau des versions à jour.

### Tests de non-régression conseillés
- Prix : recherche EAN/libellé, résultat unique/multiple/absent, calcul TVA/majoration/arrondi, historique, copie, DLC, SVG EAN, diagnostic date/heure, récupération 401.
- Scanner Prix : caméra arrière, flash, arrêt, lecture vidéo, import galerie et prise native, image illisible, recherche automatique, absence de BarcodeDetector.
- Réception : choix statut/date, quantité et correction, inattendu, rapport, persistance, synchronisation entre terminaux (sur données de test autorisées).
- Mise à jour : bannière, confirmation Tampermonkey, retour manuel, rechargement, restauration de l'état.
- Stats : connexion autorisée, filtres, périodes, code terminal identique aux scripts, télémétrie et version.

## 7. Historique récent et état de reprise

- Prix 0.8.49 : restauration du mécanisme de mise à jour fiable.
- Prix 0.8.50 : réglages caméra expérimentaux et ajout des deux boutons photo.
- Prix 0.8.51 : retour aux anciens réglages caméra, conservation de la lecture photo validée.
- Prix 0.8.52 : version de test sans changement fonctionnel.
- Prix 0.8.53 : ajout de la date dans le journal diagnostic.
- Prix 0.8.54 : correction de la date/heure affichées de version (13/10/2026 14h32 dans le code).
- Réception 0.4.22 : mécanisme de mise à jour conservé, pas de modification lors des évolutions Prix ci-dessus.
- Pas de chantier fonctionnel supplémentaire demandé à la date de rédaction. Problème de netteté sur certains appareils non résolu en vidéo ; solution photo validée.
- Ce dossier est établi à partir des scripts et du tableau de bord lus sur GitHub, ainsi que des décisions de développement connues. Il ne constitue pas un audit exhaustif de chaque branche, migration ou historique Git, ni une validation sur appareil réel.

## 8. Reprendre dans une autre conversation

Message conseillé :
> On reprend le développement de Dyna Prix / Dyna Réception / Dyna Stats. Consulte le dépôt GitHub oreaweb/dyna-prix, lis DEVELOPPEMENT.md puis les fichiers concernés dans leur version actuelle. Respecte les décisions techniques et la procédure de publication, notamment la date et l'heure de chaque version.

Ne pas demander à l'utilisateur de recopier le code si le dépôt est accessible. Ne pas lancer de modification fonctionnelle sans demande correspondante.


## 9. Suivi des prix caisse — v0.9.0 / Stats v0.7.0 (29/11/2026)

- Schéma privé `dyna_cash` : quatre tables stores, terminals, store_prices, price_history. RLS sans politique publique, accès réservé au service serveur.
- Migration serveur `20261129144212_dyna_cash_api_v090.sql` ; Edge Function `dyna-cash` (source `supabase/functions/dyna-cash/index.ts`). JWT gateway désactivé car deux authentifications distinctes : administrateur vérifié via Supabase Auth et UUID déjà autorisé dans Stats, terminaux par jeton aléatoire lié au magasin. Aucune clé service_role dans le navigateur.
- Dyna Stats : section Administration — suivi des prix caisse. Créer/activer/désactiver un magasin par EAN, générer/renouveler son code (32 caractères hexadécimaux aléatoires, hash bcrypt), afficher/révoquer les terminaux associés, rechercher les prix et consulter l'historique. Le nouveau code ne révoque pas les anciens terminaux ; la désactivation du magasin bloque tous ses terminaux. Affichage du code en clair seulement lors de la génération.
- Dyna Prix : option désactivée par défaut, seuils locaux configurables (30 et 90 jours par défaut), association par code magasin au premier EAN, jeton local par magasin (hash SHA-256 en base). Identifiant court caisse distinct du code télémétrie, affiché dans le bloc. La dissociation locale ne révoque pas le jeton serveur : utiliser Stats pour la révocation.
- Lecture au scan/recherche EAN ou sélection d'un résultat. Prix réellement constaté en caisse saisi explicitement, jamais remplacé automatiquement par le prix proposé. Dates d'enregistrement et de dernière vérification distinctes ; confirmation du prix inchangé ne change pas la date d'enregistrement ni l'historique. Modification ajoute une entrée historique. Écart avec le prix proposé, ancienneté, historique, erreurs réseau non bloquantes. Contrôle optimiste sur la date de vérification pour éviter les écrasements concurrents.
- Limites d'affichage : 100 entrées d'historique ; 200 derniers prix dans Stats, recherche EAN exacte possible. Ne pas mélanger ces données avec la télémétrie existante.
- Tests SQL transactionnels avec rollback : association, lecture sans prix, création, confirmation, modification, historique, révocation ; aucune donnée fictive restante. Permissions SQL vérifiées : anon/authenticated ne peuvent pas exécuter la RPC. Syntaxe des scripts vérifiée via compilation JavaScript. Le réseau du conteneur ne permet pas de joindre l'Edge Function pour un test HTTP ; tests de bout en bout avec Dynacad et Google OAuth encore nécessaires. Ne pas présenter ces tests comme réalisés.
- Dyna Réception inchangée. Procédure : créer un magasin dans Stats, copier le code, activer le suivi dans Dyna Prix, scanner un article et associer le terminal.

## 10. Dyna Prix v0.9.1 — affichage compact des prix caisse

- Bloc dépliable fermé par défaut sous le prix de vente proposé ; prix TTC, date de vérification, état et écart visibles sans déplier. Si le produit Dynacad n'est pas disponible, le bloc reste visible à proximité du statut de recherche.
- Détails, confirmation, saisie/modification, historique et identification du terminal accessibles en dépliant. Si aucun prix : « Non renseigné — Saisir un prix caisse ». Association et erreurs réseau présentées aussi sous forme compacte.
- Après enregistrement, retour au résumé avec confirmation temporaire ; un nouveau scan réinitialise l'affichage. API, stockage, seuils et Dyna Stats/Réception inchangés.
- Syntaxe JavaScript vérifiée ; rendu sur téléphone à valider.

## 11. Dyna Prix v0.9.2 — ergonomie verticale

- Les deux grands boutons de scan restent à leur taille initiale (58 px). Après résultat, photos et code-barres sont regroupés sous « Autres actions », fermé par défaut ; avant résultat, les commandes restent visibles.
- Suppression du sous-titre redondant, réduction des espacements de la fiche et du bloc prix proposé (taille du montant inchangée).
- Le bouton suivant occupe un pied de panneau distinct de la zone défilante, sans superposition du contenu. Restauration du défilement conservée sur dp-panel.
- API, logique caisse, Dyna Stats et Réception inchangées. Syntaxe vérifiée ; rendu sur téléphone à confirmer.

## 12. Dyna Prix v0.9.3 — suppression du doublon de scan

- Le bouton de scan supérieur est masqué uniquement lorsqu'un résultat produit est affiché (classe dp-compact). Le grand bouton inférieur reste accessible ; le bouton supérieur réapparaît dès que le résultat est masqué.
- Aucun autre changement fonctionnel. Syntaxe vérifiée ; rendu sur téléphone à confirmer.

## 13. Dyna Prix v0.9.4 — deux prix dans les derniers produits

- Historique local : libellé, puis EAN • Proposé : montant • Caisse : montant, sans écart. La caisse est affichée si le suivi est activé ; tiret si aucun montant connu. Pas de récupération en masse des anciennes entrées ; elles sont enrichies au prochain scan ou à la consultation du produit.
- Prix proposé repris du montant effectivement affiché (arrondi compris). Prix caisse synchronisé dans l'entrée locale après lecture ou enregistrement réussi, isolé par EAN magasin ; valeur nulle si le serveur confirme l'absence de prix. Une valeur déjà connue reste un instantané de la dernière consultation réussie.
- Aucun changement de l'API, des autres outils ni de l'écart affiché dans le bloc principal. Syntaxe vérifiée ; essai sur téléphone à confirmer.

## 14. Dyna Prix v0.9.5 — simplification du détail caisse

- Suppression de la ligne d'identification magasin / EAN / terminal dans le bloc prix caisse déplié, pour gagner de la place. Les identifiants et l'association restent inchangés en stockage et côté serveur. Aucun autre changement fonctionnel.

## 15. Dyna Prix v0.9.6 — graphique de l'historique caisse

- Graphique SVG en escalier, chargé seulement à l'ouverture de l'historique. Sélecteur 6 mois (défaut), 1 an, Tout depuis le premier prix enregistré ; minimum, maximum, dernier prix. La courbe commence au premier prix connu ou au début de la période avec le prix en vigueur à cette date, sans données inventées.
- API dyna-cash v2 : action history_page authentifiée comme get/save/verify ; pagination par curseur ID décroissant, 250 entrées par appel, sans limite globale de 100. Les actions existantes gardent leur format et limite. Migration 20261129152250_dyna_cash_history_pagination.sql. Liste complète sous le graphique, défilement limité en hauteur.
- Tests : compilation JavaScript et modèle de graphique sur les trois périodes, zéro et historique vide ; pagination SQL de 301 entrées et révocation, transaction annulée. Test HTTP et rendu Dynacad sur téléphone à confirmer. Dyna Stats et Réception inchangées.

## 16. Dyna Prix v0.9.7 — lisibilité du prix caisse

- Suppression de l’écart caisse / proposé du bloc principal ; suppression du calcul d’écart devenu inutile. Prix caisse agrandi de 21 à 32 px, gras, sans retour à la ligne. Date et couleur de vérification, détail, historique et graphique conservés. API et autres outils inchangés.

## 17. Codes d’association personnalisés — Dyna Prix v0.9.8 / Stats v0.7.1 / API v3

- Dans Stats, « Modifier le code d’association » permet de choisir un code de 8 à 64 caractères (sensible à la casse, espaces aux extrémités retirés) ou de générer un code aléatoire. Les anciens codes aléatoires restent compatibles ; le renouvellement invalide l’ancien code sans révoquer les terminaux. Les codes personnalisés sont préhachés SHA-256 puis bcrypt ; jamais stockés en clair.
- Limite de 10 échecs par magasin sur une minute, sans révocation des terminaux existants. La modification du code réinitialise le compteur. Migration 20261129155940_dyna_cash_custom_association_code.sql. API déployée en v3.
- Dyna Prix : indication de saisie du code et désactivation de la correction orthographique. Réception inchangée.
- Tests SQL transactionnels : ancien code, code personnalisé accentué/spécial, casse, invalidation, maintien du jeton, limitation, retour au code aléatoire et refus du code court. Syntaxe JS vérifiée ; rendu et HTTP sur téléphone à confirmer.

## 18. Dyna Stats v0.7.2 — réaffichage du code d’association (API v4)

- Bouton « Afficher le code » réservé à l’administrateur authentifié dans Stats. Le code est masqué après une minute, ou manuellement, et au changement de magasin. Pas de stockage du code dans le navigateur.
- Conservation du hash existant pour l’association, et copie chiffrée dans Supabase Vault lors de la création/du renouvellement. RPC admin_reveal_code exclusivement via l’Edge Function après vérification de l’identité administrateur ; aucun accès direct anon/authenticated à la RPC ou au Vault. Migration 20261129160346_dyna_cash_reveal_association_code.sql. API v4.
- Codes antérieurs irrécupérables : modifier/ressaisir une fois le code ; les terminaux associés restent actifs. Dyna Prix v0.9.8 et Réception inchangés.
- Tests SQL sous service_role, transaction annulée : création, réaffichage, renouvellement, maintien du jeton, cas ancien, permissions. Syntaxe JS vérifiée. Test navigateur à confirmer.

## 19. Dyna Prix v0.9.9 — robustesse du lancement Safari / iOS

- Bouton de lancement recréé si le DOM Dynacad est remplacé ; attente du body si nécessaire et vérification au retour pageshow. Marges de zone sûre iOS. Initialisation du flash et lecture de session protégées contre les exceptions de stockage ; télémétrie non bloquante même en cas d'erreur synchrone.
- Aucun changement des permissions, de la logique métier, de l'API ou du scanner. Le support de BarcodeDetector sous Safari reste à traiter séparément si nécessaire.
- Tests JS avec DOM simulé : stockage indisponible, body tardif, remplacement du body, absence de doublon et retour pageshow. Test réel iPhone/Android à confirmer ; cause exacte du problème non reproduite.

## 20. Dyna Prix v0.9.10 — scanner compatible Safari / iPhone

- Détection native BarcodeDetector conservée si disponible pour EAN/UPC ; sinon lecteur JavaScript local EAN-13/EAN-8 avec contrôle des clés, recherche sur plusieurs lignes, deux lectures concordantes et prise en charge des orientations horizontale/verticale et inversées. UPC-A peut être lu sous sa forme EAN-13 avec zéro initial ; UPC-E non pris en charge par le secours.
- Secours utilisé pour la caméra et les photos ; vidéo inline et muette pour Safari. Aucun ajout de bibliothèque externe, aucun envoi d'image. Calcul des prix, stockage et API inchangés.
- Tests : syntaxe JavaScript, 24 lectures EAN-13 synthétiques à trois tailles dans les deux sens, EAN-8 normal/inversé et image uniforme. Tests caméra et photo réels sur iPhone et non-régression Android à confirmer. Les codes très inclinés, flous ou mal éclairés peuvent nécessiter un meilleur cadrage.

## Surveillance Supabase — 16/12/2026

- Workflow `.github/workflows/supabase-healthcheck.yml` : deux contrôles quotidiens à 8h et 20h (Europe/Paris), lancement manuel possible, test au push du workflow.
- RPC `dyna_healthcheck()` en lecture seule, SECURITY INVOKER, sans données métier ni événements statistiques. Clé publiable existante uniquement ; aucune clé privilégiée. Migration `20261216183102_dyna_healthcheck_read_only.sql`.
- Le contrôle vérifie la réponse HTTPS de PostgREST et l’exécution SQL. Ne garantit pas l’absence de mise en veille, ni la disponibilité de Google OAuth. GitHub peut désactiver les tâches planifiées d’un dépôt public après 60 jours sans activité.
- Versions des outils inchangées.

## Dyna Prix v0.9.11 — majoration par défaut configurable (17/12/2026)

- Paramètres : champ de majoration par défaut, bouton Enregistrer et retour au taux automatique. Le mode automatique applique 35 % jusqu'au 06/01/2027 inclus et 37 % dès le 07/01/2027 à 00h00, heure de Paris. Un taux personnalisé reste prioritaire jusqu'au retour au mode automatique.
- Chaque produit consulté repart du taux par défaut. Les boutons de majoration et la saisie dans la fiche produit ne modifient plus le réglage permanent. L'ancien taux ponctuel stocké localement est ignoré ; les autres préférences sont conservées. Le taux s'applique à l'ouverture, à chaque produit et lors de l'enregistrement du réglage, sans modification automatique d'un prix caisse existant. Restauration après mise à jour : conservation d'une majoration ponctuelle explicitement identifiée pour le produit restauré.
- Formule de prix, scanner, historique caisse et API inchangés. Tests de syntaxe et 10 cas de calcul du taux (avant/après minuit, personnalisé, zéro, décimales, valeurs invalides). Test réel Dynacad à confirmer.
