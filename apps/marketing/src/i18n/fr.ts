import type { Messages } from "./en";

export const fr: Messages = {
  layout: {
    defaultTitle: "K3 Code",
    defaultDescription:
      "K3 Code est un espace de travail open source pour agents de code développé par Kinocode, avec jusqu'à 8 panneaux divisés, Bots persistants et externes, accès distant E2E K3 Connect et K3 Agent intégré.",
    socialImageAlt:
      "K3 Code : espace de travail open source pour agents de code avec Bots, panneaux divisés et accès distant E2E.",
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
      "K3 Code : espace de travail open source avec 8 panneaux divisés, Bots persistants, bots externes et accès distant E2E.",
    keywords:
      "K3 Code, fork T3 Code, interface agents IA, Claude Code GUI, Codex GUI, multi-panneau, Bots IA, MIT",
  },
  home: {
    title: "K3 Code | Espace multi-agents open source avec Bots et panneaux",
    description:
      "Espace de travail open source avec jusqu'à 8 panneaux divisés, Bots persistants et externes, accès distant E2E K3 Connect, K3 Agent intégré, External Code MCP et plafonds de dépenses.",
    forkBadge: "Open Source MIT · Gratuit · Desktop, Mobile et Web",
    heroTitle: ["Pilotez tous vos agents", "et Bots persistants", "dans un seul espace rapide."],
    heroSub:
      "K3 Code est un espace de travail open source développé par Kinocode. Réunissez jusqu'à 8 panneaux divisés, Bots persistants et bots externes, accès distant E2E K3 Connect et K3 Agent intégré.",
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

    exclusiveEyebrow: "Fonctionnalités clés",
    exclusiveTitle: "Du développement parallèle à l'accès distant, dans une seule fenêtre.",
    exclusiveSub:
      "Jusqu'à 8 panneaux divisés, Bots avec mémoire et automatisation, K3 Connect chiffré de bout en bout, External Code MCP et plafonds de dépenses intégrés.",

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

    connectBadge: "Bureau, Web & Mobile",
    connectTitle: "K3 Connect : accès distant E2E et /mcp public",
    connectBody:
      "Accédez à votre PC ou VPS depuis mobile et navigateur. Choisissez Kinocode Cloud (connexion immédiate) ou auto-hébergez k3-relay sans compte : discussions, code, notifications et liens invités restent chiffrés de bout en bout.",
    connectPoints: [
      "Deux options équivalentes : Kinocode Cloud (1 clic) ou k3-relay auto-hébergé (aucun compte requis)",
      "Enrôlement VPS sans intervention (k3 connect --for <accountId>) par code à 8 caractères et zéro identifiant stocké sur le serveur",
      "Notifications d'activité E2E sur mobile, liens invités E2E, Webhook optionnel et entrée OAuth 2.1 /mcp (désactivée par défaut, zéro journalisation)",
    ],
    connectVisualTitle: "K3 Connect",
    connectVisualE2E: "Chiffrement E2E · Zéro donnée personnelle",
    connectVisualCloudTitle: "Kinocode Cloud",
    connectVisualCloudDesc: "Connectez-vous pour lier PC, mobile et VPS",
    connectVisualSelfHostTitle: "Auto-hébergé (k3-relay)",
    connectVisualSelfHostDesc: "Votre propre URL de relais · Sans compte",
    connectVisualTags: [
      "k3 connect --for",
      "Activité temps réel",
      "Invités E2E",
      "/mcp (OAuth 2.1)",
    ],

    mcpBadge: "Agents externes & garde-fous",
    mcpTitle: "External Code MCP, budgets et revue en 2 étapes",
    mcpBody:
      "Autorisez Gemini Web, ChatGPT ou des agents CLI à lire, rechercher et corriger vos dépôts via OAuth 2.1 avec retour arrière automatique, tout en maîtrisant budgets et qualité grâce aux plafonds, modèle auxiliaire et revue vérifiée.",
    mcpPoints: [
      "External Code MCP (ext_*) & stdio MCP Hub local avec 4 profils (Off / Read-only / Standard / Power), correctifs avec rollback et pause d'écriture instantanée",
      "Plafonds de dépenses par session, jour et mois (extension +25 %), routage vers modèle auxiliaire et bascule manuelle/auto entre fournisseurs",
      "Revue adversariale en 2 étapes (t3_code_review), annulation par hunk, cartes de symboles, bloc-notes partagé et fusion de worktrees par MCP",
    ],
    mcpVisualTitle: "External Code MCP & garde-fous",
    mcpVisualProfile: "Profil : Standard (Rollback auto)",
    mcpVisualCap: "Plafond : 25 $/jour · Modèle auxiliaire actif",
    mcpVisualGuard: "Pause écriture instantanée · Masquage des secrets",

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
        title: "Chiffrement E2E et garde-fous d'écriture",
        body: "Les échanges, actions et notifications K3 Connect sont chiffrés de bout en bout, et le MCP externe reste désactivé par défaut avec profils et pause immédiate.",
      },
    ],

    harnessTitle: "Apportez votre propre abonnement",
    harnessBody:
      "K3 Code ne revend pas de jetons. Connectez Claude Code, Codex, Antigravity, OpenCode, Grok Build, Kiro, Pi, Muse Code, fx, les API compatibles OpenAI ou tout agent ACP.",
    googleSignIn: "Connexion Google",
    harnessPoints: [
      "Aucune marge ni limite artificielle",
      "Plafonds de dépenses session/jour/mois & modèle auxiliaire léger",
      "Changement de modèle en cours de fil avec bascule manuelle/auto et ACP",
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
      "Worktrees par fil & MCP de fusion de sous-worktrees pour paralléliser sans risque",
      "Revue adversariale en 2 étapes (t3_code_review) et annulation par hunk",
      "Clôture automatique des fils lors du merge ou de la fermeture des PR",
      "Bloc-notes partagé, projets multi-dépôts et auth GitHub existante",
    ],

    openTitle: "Code transparent. Compilez ou forkez librement.",
    openPoints: [
      {
        lead: "Auditez chaque changement.",
        rest: "Comparez K3 Code directement avec T3 Code sur GitHub.",
      },
      {
        lead: "Japonais par défaut et multilingue.",
        rest: "Passez à plus de 10 langues à tout moment.",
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
        q: "Puis-je auto-héberger K3 Connect sans compte Kinocode ?",
        a: "Oui. K3 Connect propose Kinocode Cloud ou votre propre relais k3-relay (Docker) sans aucun compte. Actions, discussions, code, notifications et liens invités restent chiffrés de bout en bout.",
      },
      {
        q: "Comment K3 Code sécurise-t-il l'accès MCP externe et les dépenses IA ?",
        a: "L'accès public /mcp est désactivé par défaut, sans journaux sur le relais et protégé par OAuth 2.1. Vous choisissez parmi 4 profils, limitez les projets/serveurs stdio, suspendez les écritures en 1 clic et fixez des plafonds de dépenses.",
      },
      {
        q: "K3 Code est-il gratuit ?",
        a: "Oui, entièrement gratuit sous licence MIT. Vous utilisez vos abonnements existants (Claude Code, Codex, OpenCode, Grok Build, Antigravity).",
      },
    ],

    ctaTitle: "Codez plus vite avec tous vos agents réunis.",
    ctaSub:
      "Téléchargez K3 Code gratuitement et profitez des panneaux divisés, Bots persistants et de K3 Connect.",
  },
  download: {
    title: "Télécharger K3 Code (macOS, Windows, Linux) | K3 Code",
    description:
      "Téléchargez K3 Code directement pour macOS, Windows ou Linux. Espace de travail open source sous licence MIT.",
    breadcrumb: "Télécharger",
    heading: "Télécharger K3 Code",
    channelLabel: "Canal de diffusion",
    stable: "Stable",
    nightly: "Nightly",
    intelNote: "Sur un Mac Intel ? {link}.",
    intelLink: "Télécharger la version x64",
    armNote: "Sur ARM ? Téléchargez le {deb} ou l'{appimage} arm64.",
    linuxNote:
      "Lancez directement le fichier AppImage pour recevoir les mises à jour dans l’application.",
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
