import type { Messages } from "./en";

export const de: Messages = {
  layout: {
    defaultTitle: "K3 Code",
    defaultDescription:
      "K3 Code ist ein Open-Source-Workspace für Coding-Agenten von Kinocode mit bis zu 8 Split-Panes, persistenten und externen Bots, E2E-Fernzugriff über K3 Connect und integriertem K3 Agent.",
    socialImageAlt:
      "K3 Code: Open-Source-Workspace für Coding-Agenten mit Bots, Split-Panes und E2E-Fernzugriff.",
    homeLabel: "K3 Code Startseite",
    navFeatures: "Funktionen",
    navMigration: "T3-Migration",
    navSecurity: "Sicherheit",
    download: "Download",
    starsLabel: "K3 Code auf GitHub mit einem Stern markieren ({stars} Sterne)",
    githubStars: "GitHub · {stars}",
    githubLabel: "GitHub",
    language: "Sprache",
    mitLicensed: "MIT-Lizenz",
    basedOnT3: "Fork von T3 Code (MIT) · Gepflegt von Kinocode · Keine Verbindung zu T3 Tools Inc.",
    upstreamLink: "Original T3 Code",
    shareOnX: "Auf X teilen",
    shareText:
      "K3 Code: Open-Source-Workspace mit 8 Split-Panes, persistenten Bots, externen Bots und E2E-Fernzugriff.",
    keywords:
      "K3 Code, T3 Code Fork, Coding-Agenten UI, Claude Code GUI, Codex GUI, Split-Panes, KI Bots, MIT",
  },
  home: {
    title: "K3 Code | Open-Source Multi-Agent Workspace mit Bots & Split-Panes",
    description:
      "Open-Source-Workspace für Coding-Agenten mit bis zu 8 Split-Panes, persistenten und externen Bots, E2E-Fernzugriff über K3 Connect, integriertem K3 Agent, External Code MCP und Ausgabenlimits.",
    forkBadge: "MIT Open Source · Kostenlos · Desktop, Mobile & Web",
    heroTitle: ["Alle Coding-Agenten", "und persistenten Bots", "in einem schnellen Workspace."],
    heroSub:
      "K3 Code ist ein Open-Source-Workspace von Kinocode. Kombiniere bis zu 8 Split-Panes, persistente und externe Bots, E2E-Fernzugriff per K3 Connect und den integrierten K3 Agent in einer App.",
    downloadForMac: "Für macOS laden",
    downloadForWindows: "Für Windows laden",
    downloadForLinux: "Für Linux laden",
    downloadForAndroid: "Für Android laden",
    downloadDefault: "K3 Code herunterladen",
    otherPlatforms: "Alle Plattformen",
    sourceLink: "Quellcode auf GitHub",
    forkNotice:
      "K3 Code ist ein unabhängiger MIT-lizenzierter Fork von {t3}, gepflegt von Kinocode (nicht verbunden mit T3 Tools Inc.).",
    screenshotAlt: "K3 Code Desktop-App mit mehreren Coding-Agenten in einer schnellen Oberfläche",

    exclusiveEyebrow: "Kernfunktionen",
    exclusiveTitle: "Vom parallelen Entwickeln bis zum Fernzugriff in einem Fenster.",
    exclusiveSub:
      "Ab Werk dabei: bis zu 8 Split-Panes, Bots mit Gedächtnis und Automatisierung, E2E-verschlüsseltes K3 Connect, External Code MCP sowie Ausgaben- und Review-Guardrails.",

    panesBadge: "Desktop & Web",
    panesTitle: "Multi-Pane-Split-Workspace",
    panesBody:
      "Lasse mehrere Agenten, Bots, Diffs und Terminals nebeneinander laufen, ohne Tabs zu wechseln. Bis zu 8 verschachtelte horizontale und vertikale Panes.",
    panesPoints: [
      "Bis zu 8 verschachtelte horizontale und vertikale Panes",
      "Drag & Drop zum Teilen oder Tauschen; Alt+Klick aus der Seitenleiste",
      "Eigener Fokus, eigene Shortcuts, Terminal und Vorschau pro Pane",
    ],
    panesVisualActive: "Aktiv",
    panesVisualBot: "Bot",
    panesVisualDiff: "Diff & Terminal",

    botsBadge: "Desktop, Web & Mobile",
    botsTitle: "Persistente Bots mit Gedächtnis",
    botsBody:
      "Erstelle spezialisierte Agenten mit eigenem Ordner und Langzeitgedächtnis. Starte sie per Zeitplan oder Webhook – auch von unterwegs am Smartphone.",
    botsPoints: [
      "Eigenes SOUL.md & MEMORY.md pro Bot inkl. 20-Versionen-Verlauf",
      "Vorlagen (PR-Reviewer, Tagesbericht), Zeitpläne und Webhooks",
      "Verwaltung und Benachrichtigungen pro Bot auf Desktop und Mobilgeräten",
    ],
    botsVisualMemory: "Gedächtnis",
    botsVisualHistory: "20 Versionen gespeichert",
    botsVisualSchedule: "Alle 4 Std. · Webhook",

    connectBadge: "Desktop, Web & Mobile",
    connectTitle: "K3 Connect: E2E-Fernzugriff & öffentliches /mcp",
    connectBody:
      "Greife sicher per Smartphone oder Browser auf deinen Heim-PC oder VPS zu. Wähle Kinocode Cloud (sofortiger Login) oder betreibe k3-relay komplett selbst ohne Konto – Chats, Code, Benachrichtigungen und Gastlinks bleiben Ende-zu-Ende-verschlüsselt.",
    connectPoints: [
      "Zwei gleichwertige Modi: Kinocode Cloud (1-Klick-Login) oder Self-Host mit k3-relay (ohne Konto)",
      "Unbeaufsichtigte VPS-Registrierung (k3 connect --for <accountId>) mit 8-stelligem Code ohne Server-Zugangsdaten",
      "E2E-Live-Aktivitätsbenachrichtigungen auf Mobilgeräten, E2E-Gastfreigabe, optionaler Webhook & OAuth 2.1 /mcp-Eingang (standardmäßig aus, null Logging)",
    ],
    connectVisualTitle: "K3 Connect",
    connectVisualE2E: "E2E-verschlüsselt · Keine persönlichen Daten",
    connectVisualCloudTitle: "Kinocode Cloud",
    connectVisualCloudDesc: "Anmelden, um PC, Smartphone & VPS zu verbinden",
    connectVisualSelfHostTitle: "Self-Host (k3-relay)",
    connectVisualSelfHostDesc: "Eigene Relay-URL · Kein Konto erforderlich",
    connectVisualTags: ["k3 connect --for", "Live-Aktivität", "Gastlinks", "/mcp (OAuth 2.1)"],

    mcpBadge: "Externe Agenten & Schutz",
    mcpTitle: "External Code MCP, Ausgabenlimits & 2-Stufen-Review",
    mcpBody:
      "Lasse Gemini Web, ChatGPT oder CLI-Agenten über OAuth 2.1 sicher suchen, lesen und mit automatischem Rollback patchen – geschützt durch Ausgabenlimits, Hilfsmodell-Routing und verifizierte Zwei-Stufen-Reviews.",
    mcpPoints: [
      "External Code MCP (ext_*) & lokaler stdio MCP Hub mit 4 Profilen (Off / Read-only / Standard / Power), Auto-Rollback-Patches & sofortiger Schreibsperre",
      "Ausgabenlimits pro Sitzung, Tag und Monat (+25 % erweiterbar), leichtgewichtiges Hilfsmodell & manueller/automatischer Fallback",
      "Zweistufiges adversariales Code-Review (t3_code_review), Hunk-Revert, Symbol-Maps, gemeinsames Scratchpad & Child-Worktree-Merge-MCP",
    ],
    mcpVisualTitle: "External Code MCP & Leitplanken",
    mcpVisualProfile: "Profil: Standard (Auto-Rollback)",
    mcpVisualCap: "Limit: 25 $/Tag · Hilfsmodell aktiv",
    mcpVisualGuard: "Schreibpause per Klick · Secret-Schwärzung AN",

    migrationEyebrow: "Nahtloser Wechsel",
    migrationTitle: "Mit einem Klick von T3 Code migrieren.",
    migrationBody:
      "Du nutzt bereits T3 Code? K3 Code speichert seine Daten in ~/.k3code und schreibt niemals nach ~/.t3. Importiere Einstellungen, Provider und Verlauf mit einem Button.",
    migrationPoints: [
      "Nur-Lese-Import: ~/.t3 bleibt unverändert, beide Apps laufen sicher parallel",
      "Automatische .before-import-Backups vor jeder Ersetzung",
      "Aktive Threads und Zeitpläne werden pausiert importiert",
      "Direkt beim ersten Start oder unter Einstellungen → Allgemein",
    ],
    migrationCardTitle: "Aus T3 Code importieren",
    migrationCardBadge: "Schreibgeschützt · ~/.t3 unberührt",
    migrationItems: [
      { label: "Einstellungen & Shortcuts", detail: "Design, Optionen, Tastenkürzel" },
      { label: "Provider-Konfiguration", detail: "Eingerichtete Agenten & Standards" },
      { label: "Sitzungen & Verlauf", detail: "Alle Threads & Anhänge" },
      { label: "In-App-Browser-Logins", detail: "Importierte Profile (Windows)" },
    ],
    migrationCardButton: "Aus T3 Code importieren",

    securityEyebrow: "Sauber & überprüfbar",
    securityTitle: "Sicherheitsseitig absolut sauber.",
    securityBody:
      "Keine versteckte Telemetrie, kein Token-Reselling, keine Blackbox. Jede Zeile von K3 Code steht unter der MIT-Lizenz offen auf GitHub.",
    securityPillars: [
      {
        title: "100 % Open Source (MIT)",
        body: "Der gesamte Code ist auf GitHub öffentlich und direkt gegen T3 Code prüfbar.",
      },
      {
        title: "Null Telemetrie & keine Adware",
        body: "Lokale Ausführung ohne verstecktes Tracking oder unerwünschte Verbindungen.",
      },
      {
        title: "Getrennte Daten (~/.k3code)",
        body: "Vollständig getrennt von ~/.t3 – bestehende Daten und Zugänge bleiben unangetastet.",
      },
      {
        title: "E2E-Verschlüsselung & Schreibschutz",
        body: "Chats, Aktionen und Benachrichtigungen über K3 Connect sind Ende-zu-Ende-verschlüsselt. Externes MCP ist standardmäßig aus, mit Profilen und sofortigem Schreibstopp.",
      },
    ],

    harnessTitle: "Nutze dein bestehendes Abo",
    harnessBody:
      "K3 Code verkauft keine Token weiter. Verbinde Claude Code, Codex, Antigravity, OpenCode, Grok Build, Kiro, Pi, Muse Code, fx, OpenAI-kompatible APIs oder beliebige ACP-Agenten.",
    googleSignIn: "Mit Google anmelden",
    harnessPoints: [
      "Kein Aufschlag, keine künstlichen Limits",
      "Sitzungs-/Tages-/Monats-Ausgabenlimits & Hilfsmodell-Routing",
      "Modellwechsel mitten im Thread inkl. manuellem/automatischem Fallback & ACP",
    ],

    gitVisualLabel: "Darstellung des K3-Code-Git-Workflows: Diff prüfen, committen und PR öffnen.",
    prReady: "Bereit",
    prCommits: "3 Commits",
    viewDiff: "Diff ansehen",
    openPullRequest: "Pull Request öffnen",
    commitPush: "Commit & Push",
    gitTitle: "Isolierte Worktrees & 1-Klick-PRs.",
    gitBody:
      "Jeder Thread arbeitet in seinem eigenen Git-Worktree ohne Konflikte. Prüfe Diffs inline, springe zu Checkpoints zurück und erstelle oder merge PRs direkt in der UI.",
    gitPoints: [
      "Worktrees pro Thread & Child-Worktree-Merge-MCP für sicheres Parallel-Arbeiten",
      "Zweistufiges adversariales Code-Review (t3_code_review) & Hunk-Revert",
      "Automatisches Abschließen von Threads beim Merge oder Schließen von PRs",
      "Geteiltes Scratchpad, Multi-Repo-Projekte & bestehende GitHub-Auth",
    ],

    openTitle: "Transparenter Code. Selbst bauen oder forken.",
    openPoints: [
      { lead: "Jede Änderung prüfbar.", rest: "Vergleiche K3 Code direkt mit T3 Code auf GitHub." },
      {
        lead: "Japanisch-Standard & mehrsprachig.",
        rest: "Jederzeit zwischen mehr als 10 Sprachen wechseln.",
      },
      {
        lead: "Aus dem Quellcode bauen.",
        rest: "Klone das Repo und passe es an deinen Workflow an.",
      },
    ],
    stars: "{stars} Sterne",
    forkOnGithub: "Auf GitHub ansehen",
    browseUpstream: "Original T3 Code",

    faqEyebrow: "FAQ",
    faqTitle: "Häufig gestellte Fragen",
    faqItems: [
      {
        q: "Wie unterscheidet sich K3 Code von T3 Code?",
        a: "K3 Code folgt dem neuesten T3 Code (MIT) und ergänzt bis zu 8 Split-Panes, persistente Bots mit SOUL.md/MEMORY.md (20 Versionen) sowie die 1-Klick-Migration aus T3 Code.",
      },
      {
        q: "Verändert der Import meine bestehende T3-Code-Installation?",
        a: "Nein. K3 Code speichert Daten in ~/.k3code und liest ~/.t3 nur schreibgeschützt – beide Apps laufen sicher parallel.",
      },
      {
        q: "Ist K3 Code sicherheitsseitig sauber?",
        a: "Ja. 100 % Open Source (MIT) auf GitHub, ohne versteckte Telemetrie und ohne Token-Reselling.",
      },
      {
        q: "Kann ich K3 Connect auch ohne Kinocode-Konto selbst hosten?",
        a: "Ja. K3 Connect bietet zwei gleichwertige Optionen: Kinocode Cloud oder eigenes k3-relay (Docker) ganz ohne Konto. Aktionen, Chats, Code, Benachrichtigungen und Gastfreigaben bleiben Ende-zu-Ende-verschlüsselt.",
      },
      {
        q: "Wie schützt K3 Code externe MCP-Zugriffe und KI-Ausgaben?",
        a: "Der öffentliche /mcp-Eingang ist standardmäßig aus, speichert keine Logs und erzwingt OAuth 2.1. In den Tools-Einstellungen wählst du 4 Stufen (Off–Power), schränkst Projekte/stdio-Server ein, pausierst Schreibzugriffe per Klick und setzt Spend Limits.",
      },
      {
        q: "Ist K3 Code kostenlos?",
        a: "Ja, komplett kostenlos unter der MIT-Lizenz. Du nutzt einfach deine vorhandenen Abos (Claude Code, Codex, OpenCode, Grok Build, Antigravity).",
      },
    ],

    ctaTitle: "Schneller entwickeln mit allen Agenten an einem Ort.",
    ctaSub:
      "Lade K3 Code kostenlos herunter und starte direkt mit Split-Panes, persistenten Bots und K3 Connect.",
  },
  download: {
    title: "K3 Code herunterladen (macOS, Windows, Linux) | K3 Code",
    description:
      "Lade K3 Code direkt für macOS, Windows oder Linux herunter. Open-Source-Workspace unter MIT-Lizenz.",
    breadcrumb: "Download",
    heading: "K3 Code herunterladen",
    channelLabel: "Release-Kanal",
    stable: "Stabil",
    nightly: "Nightly",
    intelNote: "Intel-Mac? {link}.",
    intelLink: "x64-Build herunterladen",
    armNote: "Auf ARM? Lade das arm64-{deb} oder {appimage} herunter.",
    linuxNote: "Starte die AppImage-Datei direkt, um Updates in der App zu erhalten.",
    sourceTitle: "Aus dem Quellcode bauen",
    sourceNote: "Du kannst den Quellcode auch direkt auf GitHub prüfen und selbst bauen:",
    migrationHint:
      "Du nutzt bereits T3 Code? Starte K3 Code und klicke auf „Aus T3 Code importieren“, um alles sicher ohne Änderungen an ~/.t3 zu übernehmen.",
    allBuilds: "Alle Builds findest du auf der {link}",
    releasesPage: "GitHub-Releases-Seite",
    builtAgo: "Erstellt {age}",
    releasesFallback: "GitHub Releases",
  },
};
