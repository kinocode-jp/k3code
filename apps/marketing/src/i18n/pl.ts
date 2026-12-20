import type { Messages } from "./en";

export const pl: Messages = {
  layout: {
    defaultTitle: "K3 Code",
    defaultDescription:
      "K3 Code to open-source'owy fork T3 Code rozwijany przez Kinocode. Śledzi najnowszy T3 Code, dodając podział widoku na wiele paneli, trwałe boty, migrację z T3 jednym kliknięciem oraz czystą architekturę bezpieczeństwa.",
    socialImageAlt:
      "K3 Code: kompatybilny z T3 Code open-source'owy interfejs dla agentów kodujących z botami, podziałem paneli i migracją jednym kliknięciem.",
    homeLabel: "Strona główna K3 Code",
    navFeatures: "Funkcje",
    navMigration: "Migracja z T3",
    navSecurity: "Bezpieczeństwo",
    download: "Pobierz",
    starsLabel: "Oznacz K3 Code gwiazdką na GitHubie ({stars} gwiazdek)",
    githubStars: "GitHub · {stars}",
    githubLabel: "GitHub",
    language: "Język",
    mitLicensed: "Licencja MIT",
    basedOnT3: "Fork T3 Code (MIT) · Rozwijany przez Kinocode · Brak powiązań z T3 Tools Inc.",
    upstreamLink: "Oryginalny T3 Code",
    shareOnX: "Udostępnij na X",
    shareText:
      "K3 Code: kompatybilny z T3 Code open-source'owy interfejs dla agentów kodujących z 8 panelami, trwałymi botami i migracją jednym kliknięciem.",
    keywords:
      "K3 Code, fork T3 Code, UI agentów kodujących, Claude Code GUI, Codex GUI, podział paneli, AI boty, open source MIT, Kinocode",
  },
  home: {
    title: "K3 Code | Fork T3 Code z wieloma panelami i trwałymi botami",
    description:
      "Open-source'owy fork T3 Code (v0.1.15) z podziałem paneli, trwałymi botami, zdalnym dostępem E2E K3 Connect, External Code MCP i stdio Hub, limitami wydatków oraz 2-etapowym przeglądem kodu.",
    forkBadge: "Fork zgodny z T3 Code · MIT Open Source",
    heroTitle: ["Oparty na najnowszym T3 Code.", "Wzbogacony o boty", "i podział paneli."],
    heroSub:
      "K3 Code to czysty, open-source'owy fork T3 Code rozwijany przez Kinocode. Bądź na bieżąco z oryginalnym T3 Code, zyskując wielopanelowe obszary robocze, trwałe boty z pamięcią oraz migrację z T3 Code jednym kliknięciem.",
    downloadForMac: "Pobierz na macOS",
    downloadForWindows: "Pobierz na Windows",
    downloadForLinux: "Pobierz na Linux",
    downloadForAndroid: "Pobierz na Androida",
    downloadDefault: "Pobierz K3 Code",
    otherPlatforms: "Wszystkie platformy",
    sourceLink: "Zobacz kod źródłowy na GitHubie",
    forkNotice:
      "K3 Code jest niezależnym forkiem {t3} na licencji MIT rozwijanym przez Kinocode (brak powiązań z T3 Tools Inc.).",
    screenshotAlt:
      "Aplikacja desktopowa K3 Code uruchamiająca wielu agentów kodujących w jednym szybkim interfejsie",

    exclusiveEyebrow: "Funkcje K3 Code",
    exclusiveTitle:
      "Wszystko z najnowszego T3 Code oraz narzędzia, o które prosili zaawansowani użytkownicy.",
    exclusiveSub:
      "Na bieżąco integrujemy zmiany z T3 Code (v0.1.15+), dokładając panele, boty, K3 Connect E2E, External Code MCP oraz limity kosztów i 2-etapowe przeglądy.",

    panesBadge: "Desktop i Web",
    panesTitle: "Wielopanelowy obszar roboczy",
    panesBody:
      "Uruchamiaj wielu agentów, boty, diffy i terminale obok siebie bez przełączania kart. Zagnieżdżaj do 8 paneli pionowo i poziomo jak w VS Code lub tmux.",
    panesPoints: [
      "Do 8 zagnieżdżonych paneli poziomych i pionowych",
      "Przeciągnij i upuść, aby dzielić, zamieniać lub zmieniać rozmiar; Alt+Klik z paska bocznego",
      "Niezależny fokus, skróty, terminal i podgląd dla każdego panelu",
    ],
    panesVisualActive: "Aktywny",
    panesVisualBot: "Bot",
    panesVisualDiff: "Diff i Terminal",

    botsBadge: "Desktop, Web i Mobile",
    botsTitle: "Trwałe boty z pamięcią",
    botsBody:
      "Twórz dedykowanych agentów z własną rolą, folderem domowym i pamięcią długoterminową. Planuj cykliczne zadania lub wyzwalaj je przez Webhooki i zarządzaj nimi z telefonu.",
    botsPoints: [
      "Osobne pliki SOUL.md i MEMORY.md dla każdego bota z przywracaniem z 20 wersji historii",
      "Gotowe szablony (PR Reviewer, Daily Reporter) + harmonogramy i Webhooki",
      "Tworzenie, konfiguracja i powiadomienia per bot na desktopie i mobile",
    ],
    botsVisualMemory: "Pamięć",
    botsVisualHistory: "Zapisano 20 wersji",
    botsVisualSchedule: "Co 4h · Webhook",

    connectBadge: "Desktop, Web i Mobile",
    connectTitle: "K3 Connect: zdalny dostęp E2E i publiczne /mcp",
    connectBody:
      "Łącz się bezpiecznie z domowym PC lub VPS z telefonu i przeglądarki. Wybierz Kinocode Cloud (szybkie logowanie) lub własny k3-relay bez konta, a czaty, kod, powiadomienia i linki gości pozostaną szyfrowane end-to-end.",
    connectPoints: [
      "Dwa równorzędne tryby: Kinocode Cloud (1 kliknięcie) lub własny k3-relay (bez zakładania konta)",
      "Nienadzorowana rejestracja VPS (k3 connect --for <accountId>) z 8-znakowym kodem i bez danych logowania na serwerze",
      "Powiadomienia E2E o aktywności na mobile, linki E2E dla gości, opcjonalny Webhook i OAuth 2.1 /mcp (domyślnie wyłączony, zero logów)",
    ],
    connectVisualTitle: "K3 Connect",
    connectVisualE2E: "Szyfrowanie E2E · Zero danych osobowych",
    connectVisualCloudTitle: "Kinocode Cloud",
    connectVisualCloudDesc: "Zaloguj się, aby automatycznie połączyć PC, telefon i VPS",
    connectVisualSelfHostTitle: "Self-host (k3-relay)",
    connectVisualSelfHostDesc: "Własny adres URL · Konto nie jest wymagane",
    connectVisualTags: ["k3 connect --for", "Aktywność na żywo", "Goście E2E", "/mcp (OAuth 2.1)"],

    mcpBadge: "Zewnętrzni agenci i kontrola kosztów",
    mcpTitle: "External Code MCP, limity wydatków i 2-etapowy przegląd",
    mcpBody:
      "Pozwól Gemini Web, ChatGPT lub agentom CLI bezpiecznie czytać, przeszukiwać i patchować kod przez OAuth 2.1 z automatycznym rollbackiem, chroniąc budżet i jakość limitami wydatków, modelem pomocniczym oraz weryfikowanym przeglądem.",
    mcpPoints: [
      "External Code MCP (ext_*) i lokalny stdio MCP Hub z 4 profilami (Off / Read-only / Standard / Power), automatycznym rollbackiem i natychmiastową pauzą zapisu",
      "Limity wydatków na sesję, dzień i miesiąc (+25% przedłużenia), routing lekkich zadań do modelu pomocniczego i ręczny/automatyczny fallback",
      "Dwuetapowy przegląd kodu (t3_code_review), cofanie wybranych hunków, mapy symboli, wspólny brudnopis i MCP scalania worktree",
    ],
    mcpVisualTitle: "External Code MCP i zabezpieczenia",
    mcpVisualProfile: "Profil: Standard (Auto-rollback)",
    mcpVisualCap: "Limit: $25/dzień · Model pomocniczy aktywny",
    mcpVisualGuard: "Pauza zapisu 1 kliknięciem · Maskowanie sekretów",

    migrationEyebrow: "Bezproblemowe przejście",
    migrationTitle: "Przenieś konfigurację z T3 Code jednym przyciskiem.",
    migrationBody:
      "Używasz już T3 Code? K3 Code przechowuje dane w ~/.k3code i nigdy nie zapisuje nic w ~/.t3. Zaimportuj ustawienia, dostawców, historię i sesje przeglądarki jednym kliknięciem.",
    migrationPoints: [
      "Import tylko do odczytu: ~/.t3 pozostaje nienaruszone, obie aplikacje działają obok siebie",
      "Automatyczne kopie zapasowe .before-import przed nadpisaniem lokalnych danych",
      "Aktywne wątki i zaplanowane zadania importują się wstrzymane, bez duplikatów",
      "Dostępne przy pierwszym uruchomieniu lub zawsze w Ustawienia → Ogólne",
    ],
    migrationCardTitle: "Importuj z T3 Code",
    migrationCardBadge: "Tylko do odczytu · ~/.t3 nienaruszone",
    migrationItems: [
      { label: "Ustawienia i skróty", detail: "Motyw, preferencje, klawisze" },
      { label: "Konfiguracje dostawców", detail: "Włączone agenty i ustawienia" },
      { label: "Sesje i historia", detail: "Wszystkie wątki i załączniki" },
      { label: "Logowania przeglądarki", detail: "Zaimportowane profile (Windows)" },
    ],
    migrationCardButton: "Importuj z T3 Code",

    securityEyebrow: "Czysty i weryfikowalny",
    securityTitle: "Całkowicie przejrzysty, od kodu źródłowego po działanie.",
    securityBody:
      "Bez ukrytej telemetrii, bez odsprzedaży tokenów, bez nieprzejrzystych binariów. Każda linia kodu K3 Code jest otwarta na licencji MIT i łatwa do porównania z T3 Code.",
    securityPillars: [
      {
        title: "100% Open Source (MIT)",
        body: "Cały kod jest publiczny na GitHubie. Sprawdź każdy commit i porównaj różnice względem oryginalnego T3 Code.",
      },
      {
        title: "Zero telemetrii i reklam",
        body: "Działa lokalnie na Twojej maszynie bez ukrytego śledzenia, analityki czy nieautoryzowanych połączeń.",
      },
      {
        title: "Odizolowane dane (~/.k3code)",
        body: "Pełna separacja od ~/.t3. Twoje środowisko i klucze T3 Code pozostają nietknięte.",
      },
      {
        title: "Zawsze aktualny z T3 Code",
        body: "Regularnie łączymy ulepszenia i poprawki bezpieczeństwa z oryginalnego T3 Code.",
      },
    ],

    harnessTitle: "Użyj własnej subskrypcji",
    harnessBody:
      "K3 Code nie odsprzedaje tokenów. Podłącz Claude Code, Codex, Antigravity, OpenCode, Cursor, Grok, Kiro, Pi, API zgodne z OpenAI lub dowolnego agenta ACP z kontem, które już posiadasz.",
    googleSignIn: "Logowanie Google",
    harnessPoints: [
      "Bez marży na tokenach i bez sztucznych limitów",
      "Limity wydatków na sesję/dzień/miesiąc i routing modelu pomocniczego",
      "Przełączaj modele w locie z ręcznym/automatycznym fallbackiem i ACP",
    ],

    gitVisualLabel:
      "Ilustracja przepływu pracy Git w K3 Code: przegląd diffa, cofnięcie do checkpointu, commit i push zmian oraz otwarcie pull requesta.",
    prReady: "Gotowy",
    prCommits: "3 commity",
    viewDiff: "Zobacz diff",
    openPullRequest: "Otwórz pull request",
    commitPush: "Commit i push",
    gitTitle: "Izolowane worktree i PR jednym kliknięciem.",
    gitBody:
      "Uruchamiaj każdy wątek w osobnym worktree Git, aby agenty nie kolidowały ze sobą. Przeglądaj diffy, cofaj do checkpointów i twórz PR prosto z interfejsu.",
    gitPoints: [
      "Osobne worktree Git per wątek i MCP scalania podrzędnych worktree",
      "Dwuetapowy przegląd kodu (t3_code_review) i cofanie pojedynczych hunków",
      "Automatyczne domykanie wątków po scaleniu lub zamknięciu PR",
      "Wspólny brudnopis wątków, projekty wielorepozytoryjne i autoryzacja GitHub",
    ],

    openTitle: "Przejrzysty kod. Zbuduj lub sforkuj samodzielnie.",
    openPoints: [
      {
        lead: "Zweryfikuj każdą zmianę.",
        rest: "Porównaj K3 Code bezpośrednio z oryginalnym T3 Code na GitHubie.",
      },
      {
        lead: "Domyślnie japoński i wielojęzyczny.",
        rest: "Startuje po japońsku i przełącza się na ponad 10 języków w każdej chwili.",
      },
      {
        lead: "Buduj ze źródeł.",
        rest: "Sklonuj repozytorium, uruchom lokalnie lub dostosuj pod własne potrzeby.",
      },
    ],
    stars: "{stars} gwiazdek",
    forkOnGithub: "Zobacz na GitHubie",
    browseUpstream: "Oryginalny T3 Code",

    faqEyebrow: "FAQ",
    faqTitle: "Często zadawane pytania",
    faqItems: [
      {
        q: "Czym K3 Code różni się od T3 Code?",
        a: "K3 Code to niezależny fork T3 Code na licencji MIT rozwijany przez Kinocode. Śledzi wydania upstream, dodając lokalizację japońską, wielopanelowe obszary robocze (do 8 paneli), trwałe boty (SOUL.md / MEMORY.md z 20 wersjami historii) i bezpieczną migrację z T3 Code.",
      },
      {
        q: "Czy import z T3 Code zmodyfikuje moją istniejącą konfigurację T3 Code?",
        a: "Nie. K3 Code przechowuje dane w ~/.k3code i odczytuje ~/.t3 wyłącznie w trybie tylko do odczytu. Obie aplikacje mogą bezpiecznie współistnieć, a przed zamianą lokalnych danych powstają kopie .before-import.",
      },
      {
        q: "Czy K3 Code jest bezpieczny?",
        a: "Tak. K3 Code jest w 100% open source na licencji MIT na GitHubie, bez ukrytej telemetrii, reklam i odsprzedaży tokenów. Każdy może przejrzeć dokładne różnice względem T3 Code.",
      },
      {
        q: "Czy mogę hostować K3 Connect samodzielnie bez konta Kinocode?",
        a: "Tak. K3 Connect oferuje Kinocode Cloud lub własny k3-relay (Docker) bez zakładania konta. Działania, czaty, kod, powiadomienia i linki gości pozostają szyfrowane end-to-end.",
      },
      {
        q: "Jak K3 Code zabezpiecza zewnętrzny MCP i kontroluje koszty AI?",
        a: "Publiczny punkt /mcp jest domyślnie wyłączony, bez logowania ruchu na relayu i wymaga OAuth 2.1. W ustawieniach wybierzesz 4 poziomy dostępu, ograniczysz projekty/serwery stdio, wstrzymasz zapisy jednym kliknięciem i ustalisz limity wydatków.",
      },
      {
        q: "Czy K3 Code jest darmowy?",
        a: "Tak, sam K3 Code jest całkowicie darmowy na licencji MIT. Podłączasz bezpośrednio agentów kodujących i subskrypcje, z których już korzystasz (Claude Code, Codex, Cursor, OpenCode, Grok, Antigravity).",
      },
    ],

    ctaTitle: "Gotowy na ulepszenie swojego przepływu T3 Code?",
    ctaSub:
      "Pobierz K3 Code za darmo, zaimportuj konfigurację T3 Code jednym kliknięciem i uruchamiaj równoległych agentów z botami i dzielonymi panelami.",
  },
  download: {
    title: "Pobierz K3 Code (macOS, Windows, Linux) | K3 Code",
    description:
      "Pobierz K3 Code bezpośrednio na macOS, Windows lub Linux. Open-source'owy fork T3 Code na licencji MIT od Kinocode.",
    breadcrumb: "Pobierz",
    heading: "Pobierz K3 Code",
    channelLabel: "Kanał wydań",
    stable: "Stabilna",
    nightly: "Nightly",
    intelNote: "Masz Maca z procesorem Intel? {link}.",
    intelLink: "Pobierz wersję x64",
    armNote: "Masz ARM? Pobierz arm64 {deb} lub {appimage}.",
    linuxNote:
      "Uruchom plik AppImage bez rozpakowywania, aby korzystać z aktualizacji w aplikacji.",
    sourceTitle: "Zbuduj ze źródeł",
    sourceNote: "Możesz też przejrzeć kod i zbudować K3 Code bezpośrednio z GitHuba:",
    migrationHint:
      'Używasz już T3 Code? Uruchom K3 Code i kliknij "Importuj z T3 Code", aby bezpiecznie przenieść ustawienia i historię bez naruszania ~/.t3.',
    allBuilds: "Wszystkie wydania i sumy kontrolne znajdziesz na: {link}",
    releasesPage: "stronie wydań na GitHubie",
    builtAgo: "Zbudowano {age}",
    releasesFallback: "Wydania na GitHubie",
  },
};
