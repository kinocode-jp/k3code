import type { Messages } from "./en";

export const fr: Messages = {
  layout: {
    defaultTitle: "K3 Code",
    defaultDescription:
      "K3 Code est un fork open source de T3 Code maintenu par Kinocode. Aligné sur la dernière version de T3 Code, il ajoute le multi-panneau, des Bots avec mémoire, la migration en 1 clic et une sécurité irréprochable.",
    socialImageAlt:
      "K3 Code : interface open source compatible T3 Code avec Bots, panneaux divisés et migration en 1 clic.",
    homeLabel: "Accueil K3 Code",
    navFeatures: "Fonctions",
    navMigration: "Migration T3",
    navSecurity: "Sécurité",
    download: "Télécharger",
    starsLabel: "Mettre une étoile à K3 Code sur GitHub ({stars} étoiles)",
    githubStars: "GitHub · {stars}",
    githubLabel: "GitHub",
    language: "Langue",
    mitLicensed: "Licence MIT",
    basedOnT3: "Fork de T3 Code (MIT) · Maintenu par Kinocode · Non affilié à T3 Tools Inc.",
    upstreamLink: "T3 Code original",
    shareOnX: "Partager sur X",
    shareText:
      "K3 Code: Fork open source compatible T3 Code avec 8 panneaux divisés, Bots à mémoire et migration en 1 clic.",
    keywords:
      "K3 Code, fork T3 Code, interface agents IA, Claude Code GUI, Codex GUI, multi-panneau, Bots IA, MIT",
  },
  home: {
    title: "K3 Code | Interface compatible T3 Code avec Bots et panneaux divisés",
    description:
      "Fork open source de T3 Code suivant la dernière version officielle, avec panneaux divisés, Bots persistants, migration T3 en 1 clic et sécurité propre.",
    forkBadge: "Fork compatible T3 Code · Open Source MIT",
    heroTitle: ["Basé sur le dernier T3 Code.", "Enrichi avec des Bots", "et le multi-panneau."],
    heroSub:
      "K3 Code est un fork propre et open source de T3 Code maintenu par Kinocode. Restez à jour avec T3 Code tout en profitant des panneaux divisés, des Bots à mémoire et de la migration en 1 clic.",
    downloadForMac: "Télécharger pour macOS",
    downloadForWindows: "Télécharger pour Windows",
    downloadForLinux: "Télécharger pour Linux",
    downloadForAndroid: "Télécharger pour Android",
    downloadDefault: "Télécharger K3 Code",
    otherPlatforms: "Toutes les plateformes",
    sourceLink: "Voir le code sur GitHub",
    forkNotice:
      "K3 Code est un fork indépendant sous licence MIT de {t3}, maintenu par Kinocode (non affilié à T3 Tools Inc.).",
    screenshotAlt: "K3 Code exécutant plusieurs agents de code dans une interface rapide",

    exclusiveEyebrow: "Exclusivités K3 Code",
    exclusiveTitle:
      "Tout le dernier T3 Code, plus des fonctions conçues pour le travail en parallèle.",
    exclusiveSub:
      "Nous suivons en continu le dépôt T3 Code officiel tout en ajoutant des outils d'espace de travail et d'automatisation.",

    panesBadge: "Bureau & Web",
    panesTitle: "Espace de travail multi-panneau",
    panesBody:
      "Exécutez plusieurs agents, Bots, diffs et terminaux côte à côte sans changer d'onglet. Imbriquez jusqu'à 8 panneaux horizontaux et verticaux.",
    panesPoints: [
      "Jusqu'à 8 panneaux imbriqués horizontalement et verticalement",
      "Glisser-déposer pour diviser ou redimensionner ; Alt+clic depuis la barre latérale",
      "Focus, raccourcis, terminal et aperçu indépendants par panneau",
    ],
    panesVisualActive: "Actif",
    panesVisualBot: "Bot",
    panesVisualDiff: "Diff & Terminal",

    botsBadge: "Bureau, Web & Mobile",
    botsTitle: "Bots persistants avec mémoire",
    botsBody:
      "Créez des agents dédiés avec un rôle, un dossier propre et une mémoire durable. Planifiez des exécutions ou déclenchez-les via Webhook, même sur mobile.",
    botsPoints: [
      "SOUL.md et MEMORY.md par Bot avec restauration sur 20 versions",
      "Modèles prêts à l'emploi (revue de PR, rapport quotidien), planifications et Webhooks",
      "Gestion et notifications par Bot sur ordinateur et mobile",
    ],
    botsVisualMemory: "Mémoire",
    botsVisualHistory: "20 versions conservées",
    botsVisualSchedule: "Toutes les 4 h · Webhook",

    migrationEyebrow: "Transition sans friction",
    migrationTitle: "Migrez depuis T3 Code en un seul clic.",
    migrationBody:
      "Vous utilisez déjà T3 Code ? K3 Code stocke ses données dans ~/.k3code et n'écrit jamais dans ~/.t3. Importez vos réglages, fournisseurs et historiques en un bouton.",
    migrationPoints: [
      "Importation en lecture seule : ~/.t3 reste intact",
      "Sauvegarde automatique .before-import avant tout remplacement",
      "Les fils actifs et tâches planifiées arrivent en pause pour éviter les doublons",
      "Accessible au premier lancement ou dans Réglages → Général",
    ],
    migrationCardTitle: "Importer depuis T3 Code",
    migrationCardBadge: "Lecture seule · ~/.t3 intact",
    migrationItems: [
      { label: "Réglages et raccourcis", detail: "Thème, préférences, touches" },
      { label: "Fournisseurs", detail: "Agents configurés et valeurs par défaut" },
      { label: "Sessions et historique", detail: "Tous les fils et pièces jointes" },
      { label: "Connexions navigateur intégré", detail: "Profils importés (Windows)" },
    ],
    migrationCardButton: "Importer depuis T3 Code",

    securityEyebrow: "Propre et vérifiable",
    securityTitle: "Parfaitement propre, du code source à l'exécution.",
    securityBody:
      "Aucune télémétrie cachée, aucune revente de jetons, aucune boîte noire. Tout K3 Code est open source (MIT) et auditable face à T3 Code.",
    securityPillars: [
      {
        title: "100 % Open Source (MIT)",
        body: "Tout le code est public sur GitHub pour vérifier chaque changement par rapport à T3 Code.",
      },
      {
        title: "Zéro télémétrie ni adware",
        body: "Exécution locale propre, sans pistage ni envoi de données non autorisé.",
      },
      {
        title: "Données isolées (~/.k3code)",
        body: "Complètement séparé de ~/.t3 pour préserver votre installation et vos identifiants.",
      },
      {
        title: "Suivi du dernier T3 Code",
        body: "Intègre en continu les améliorations et correctifs de sécurité de T3 Code.",
      },
    ],

    harnessTitle: "Apportez votre propre abonnement",
    harnessBody:
      "K3 Code ne revend pas de jetons. Connectez Claude Code, Codex, Antigravity, OpenCode, Cursor, Grok, Kiro, Pi, les API compatibles OpenAI ou tout agent ACP.",
    googleSignIn: "Connexion Google",
    harnessPoints: [
      "Aucune marge ni limite artificielle",
      "Changement de modèle en cours de fil avec bascule automatique",
      "Prise en charge complète des agents ACP",
    ],

    gitVisualLabel:
      "Illustration du flux Git de K3 Code : revoir le diff, committer et ouvrir une PR.",
    prReady: "Prêt",
    prCommits: "3 commits",
    viewDiff: "Voir le diff",
    openPullRequest: "Ouvrir une pull request",
    commitPush: "Commit & push",
    gitTitle: "Worktrees isolés et PR en un clic.",
    gitBody:
      "Chaque fil s'exécute dans son propre worktree Git sans conflit. Relisez le diff en ligne, revenez à un point de contrôle et fusionnez vos PR depuis l'interface.",
    gitPoints: [
      "Un worktree Git par fil pour un parallélisme sûr",
      "Revue de diff en ligne et retour aux checkpoints",
      "Clôture automatique des fils lors du merge ou de la fermeture des PR",
      "Projets multi-dépôts et authentification GitHub existante",
    ],

    openTitle: "Code transparent. Compilez ou forkez librement.",
    openPoints: [
      {
        lead: "Auditez chaque changement.",
        rest: "Comparez K3 Code directement avec T3 Code sur GitHub.",
      },
      {
        lead: "Japonais par défaut et multilingue.",
        rest: "Passez à l'une des 9 langues à tout moment.",
      },
      {
        lead: "Compilez depuis les sources.",
        rest: "Clonez le dépôt et adaptez-le à vos besoins.",
      },
    ],
    stars: "{stars} étoiles",
    forkOnGithub: "Voir sur GitHub",
    browseUpstream: "T3 Code original",

    faqEyebrow: "FAQ",
    faqTitle: "Questions fréquentes",
    faqItems: [
      {
        q: "Quelle est la différence entre K3 Code et T3 Code ?",
        a: "K3 Code suit les dernières versions de T3 Code (MIT) tout en ajoutant le multi-panneau (jusqu'à 8 panneaux), les Bots persistants avec SOUL.md/MEMORY.md (20 versions) et la migration T3 en 1 clic.",
      },
      {
        q: "L'importation depuis T3 Code modifie-t-elle mon installation T3 Code ?",
        a: "Non. K3 Code enregistre ses données dans ~/.k3code et lit ~/.t3 en lecture seule : les deux applications coexistent sans risque.",
      },
      {
        q: "K3 Code est-il propre sur le plan de la sécurité ?",
        a: "Oui. 100 % open source MIT sur GitHub, sans télémétrie cachée ni revente de jetons.",
      },
      {
        q: "K3 Code est-il gratuit ?",
        a: "Oui, entièrement gratuit sous licence MIT. Vous utilisez vos abonnements existants (Claude Code, Codex, Cursor, OpenCode, Grok, Antigravity).",
      },
    ],

    ctaTitle: "Prêt à booster votre flux T3 Code ?",
    ctaSub:
      "Téléchargez K3 Code gratuitement, importez votre configuration T3 Code en un clic et profitez des Bots et du multi-panneau.",
  },
  download: {
    title: "Télécharger K3 Code (macOS, Windows, Linux) | K3 Code",
    description:
      "Téléchargez K3 Code directement pour macOS, Windows ou Linux. Fork open source MIT de T3 Code par Kinocode.",
    breadcrumb: "Télécharger",
    heading: "Télécharger K3 Code",
    channelLabel: "Canal de diffusion",
    stable: "Stable",
    nightly: "Nightly",
    intelNote: "Sur un Mac Intel ? {link}.",
    intelLink: "Télécharger la version x64",
    armNote: "Sur ARM ? Téléchargez le {deb} ou l'{appimage} arm64.",
    sourceTitle: "Compiler depuis les sources",
    sourceNote: "Vous pouvez aussi consulter le code et compiler K3 Code depuis GitHub :",
    migrationHint:
      "Déjà sur T3 Code ? Lancez K3 Code et cliquez sur « Importer depuis T3 Code » pour migrer sans toucher à ~/.t3.",
    allBuilds: "Toutes les versions sont sur la {link}",
    releasesPage: "page GitHub Releases",
    builtAgo: "Compilé {age}",
    releasesFallback: "GitHub Releases",
  },
};
