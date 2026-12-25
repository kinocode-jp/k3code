import type { Messages } from "./en";

export const ru: Messages = {
  layout: {
    defaultTitle: "K3 Code",
    defaultDescription:
      "K3 Code: это open-source рабочее пространство для ИИ-агентов от Kinocode: до 8 разделяемых панелей, постоянные и внешние боты, E2E-доступ K3 Connect и встроенный K3 Agent.",
    socialImageAlt:
      "K3 Code: open-source интерфейс для ИИ-агентов с ботами, разделением экрана и E2E-доступом.",
    homeLabel: "Главная K3 Code",
    navFeatures: "Функции",
    navMigration: "Перенос из T3",
    navSecurity: "Безопасность",
    download: "Скачать",
    starsLabel: "Поставить звезду K3 Code на GitHub ({stars} звёзд)",
    githubStars: "GitHub · {stars}",
    githubLabel: "GitHub",
    language: "Язык",
    mitLicensed: "Лицензия MIT",
    basedOnT3: "Форк T3 Code (MIT) · Поддерживается Kinocode · Не связан с T3 Tools Inc.",
    upstreamLink: "Оригинальный T3 Code",
    shareOnX: "Поделиться в X",
    shareText:
      "K3 Code: open-source рабочее пространство с 8 панелями, постоянными и внешними ботами и E2E-доступом.",
    keywords:
      "K3 Code, форк T3 Code, интерфейс ИИ агентов, Claude Code GUI, Codex GUI, разделение панелей, боты, MIT",
  },
  home: {
    title: "K3 Code | Open-source среда для ИИ-агентов с ботами и панелями",
    description:
      "Open-source рабочее пространство: до 8 разделяемых панелей, постоянные и внешние боты, E2E-доступ K3 Connect, встроенный K3 Agent, External Code MCP и лимиты расходов.",
    forkBadge: "MIT Open Source · Бесплатно · Desktop, Mobile и Web",
    heroTitle: ["Запускайте всех агентов", "и постоянных ботов", "в одном быстром окне."],
    heroSub:
      "K3 Code: open-source интерфейс для ИИ-агентов от Kinocode. Объединяет до 8 панелей, постоянных и сторонних ботов, сквозное шифрование K3 Connect и встроенного K3 Agent.",
    downloadForMac: "Скачать для macOS",
    downloadForWindows: "Скачать для Windows",
    downloadForLinux: "Скачать для Linux",
    downloadForAndroid: "Скачать для Android",
    downloadDefault: "Скачать K3 Code",
    otherPlatforms: "Все платформы",
    sourceLink: "Исходный код на GitHub",
    forkNotice:
      "K3 Code: независимый MIT-форк {t3}, поддерживаемый Kinocode (не аффилирован с T3 Tools Inc.).",
    screenshotAlt: "K3 Code с несколькими ИИ-агентами в одном быстром окне",

    exclusiveEyebrow: "Ключевые возможности",
    exclusiveTitle: "От параллельной разработки до удалённого доступа в одном окне.",
    exclusiveSub:
      "Сразу из коробки: до 8 панелей, боты с памятью и расписаниями, сквозное шифрование K3 Connect, External Code MCP и контроль расходов.",

    panesBadge: "Десктоп и Web",
    panesTitle: "Мультипанельное рабочее пространство",
    panesBody:
      "Запускайте агентов, ботов, diff и терминалы рядом друг с другом без переключения вкладок. До 8 вложенных горизонтальных и вертикальных панелей.",
    panesPoints: [
      "До 8 вложенных горизонтальных и вертикальных панелей",
      "Перетаскивание для разделения и замены; Alt+клик в боковой панели",
      "Независимый фокус, горячие клавиши, терминал и предпросмотр в каждой панели",
    ],
    panesVisualActive: "Активен",
    panesVisualBot: "Бот",
    panesVisualDiff: "Diff и терминал",

    botsBadge: "Десктоп, Web и моб.",
    botsTitle: "Постоянные боты с памятью",
    botsBody:
      "Создавайте выделенных агентов со своей папкой и долгосрочной памятью. Настраивайте расписания и вебхуки: в том числе со смартфона.",
    botsPoints: [
      "Отдельные SOUL.md и MEMORY.md для каждого бота с историей до 20 версий",
      "Готовые шаблоны (ревьюер PR, ежедневный отчёт), расписания и вебхуки",
      "Управление и уведомления по каждому боту на ПК и телефоне",
    ],
    botsVisualMemory: "Память",
    botsVisualHistory: "Сохранено 20 версий",
    botsVisualSchedule: "Каждые 4 ч · Webhook",

    connectBadge: "Десктоп, Web и моб.",
    connectTitle: "K3 Connect: E2E-доступ и публичный /mcp",
    connectBody:
      "Безопасно подключайтесь к домашнему ПК или VPS со смартфона и браузера. Выбирайте Kinocode Cloud (быстрый вход) или свой k3-relay без аккаунта: чаты, код, уведомления и гостевые ссылки защищены сквозным E2E-шифрованием.",
    connectPoints: [
      "Два равноценных режима: Kinocode Cloud (вход в 1 клик) или свой k3-relay (аккаунт не нужен)",
      "Автономная регистрация VPS (k3 connect --for <accountId>) с 8-значным кодом и без хранения учётных данных на сервере",
      "E2E-уведомления о статусе задач на мобильных, гостевые E2E-ссылки, опциональный Webhook и OAuth 2.1 /mcp (выключен по умолчанию, без логов)",
    ],
    connectVisualTitle: "K3 Connect",
    connectVisualE2E: "Сквозное E2E-шифрование · Без PII",
    connectVisualCloudTitle: "Kinocode Cloud",
    connectVisualCloudDesc: "Войдите, чтобы связать ПК, телефон и VPS",
    connectVisualSelfHostTitle: "Self-host (k3-relay)",
    connectVisualSelfHostDesc: "Свой URL релея · Аккаунт не требуется",
    connectVisualTags: ["k3 connect --for", "Статус задач", "Гостевые ссылки", "/mcp (OAuth 2.1)"],

    mcpBadge: "Внешние агенты и контроль",
    mcpTitle: "External Code MCP, лимиты затрат и 2-этапное ревью",
    mcpBody:
      "Позвольте Gemini Web, ChatGPT или CLI-агентам безопасно читать, искать и редактировать код через OAuth 2.1 с автооткатом, контролируя бюджет и качество лимитами расходов, вспомогательной моделью и двухэтапным ревью.",
    mcpPoints: [
      "External Code MCP (ext_*) и локальный stdio MCP Hub с 4 профилями (Off / Read-only / Standard / Power), автооткатом патчей и мгновенной паузой записи",
      "Лимиты расходов на сессию, день и месяц (+25% продление), вспомогательная малая модель и ручной/авто fallback провайдеров",
      "Двухэтапное состязательное ревью кода (t3_code_review), откат по hunk, карты символов, общий черновик и MCP слияния worktree",
    ],
    mcpVisualTitle: "External Code MCP и защита",
    mcpVisualProfile: "Профиль: Standard (Автооткат)",
    mcpVisualCap: "Лимит: $25/день · Вспомогательная модель активна",
    mcpVisualGuard: "Пауза записи в 1 клик · Маскировка секретов",

    migrationEyebrow: "Переход без усилий",
    migrationTitle: "Перенесите настройки T3 Code одной кнопкой.",
    migrationBody:
      "Уже пользуетесь T3 Code? K3 Code хранит данные в ~/.k3code и никогда не записывает в ~/.t3. Импортируйте настройки, провайдеров и историю в один клик.",
    migrationPoints: [
      "Импорт только для чтения: ~/.t3 не изменяется, оба приложения сосуществуют",
      "Автоматическая резервная копия .before-import перед заменой данных",
      "Активные треды и задачи по расписанию импортируются на паузе",
      "Доступно при первом запуске или в Настройки → Общие",
    ],
    migrationCardTitle: "Импорт из T3 Code",
    migrationCardBadge: "Только чтение · ~/.t3 не затронут",
    migrationItems: [
      { label: "Настройки и горячие клавиши", detail: "Тема, параметры, сочетания" },
      { label: "Провайдеры", detail: "Подключённые агенты и умолчания" },
      { label: "Сессии и история", detail: "Все треды и вложения" },
      { label: "Входы во встроенном браузере", detail: "Импорт профилей (Windows)" },
    ],
    migrationCardButton: "Импорт из T3 Code",

    securityEyebrow: "Чистота и прозрачность",
    securityTitle: "Абсолютно чист с точки зрения безопасности.",
    securityBody:
      "Никакой скрытой телеметрии, перепродажи токенов или закрытых модулей. Весь код K3 Code открыт под лицензией MIT и легко проверяется относительно T3 Code.",
    securityPillars: [
      {
        title: "100% Open Source (MIT)",
        body: "Весь исходный код на GitHub: можно проверить каждый коммит относительно T3 Code.",
      },
      {
        title: "Ноль телеметрии и рекламы",
        body: "Локальная работа без скрытого трекинга и несанкционированных запросов.",
      },
      {
        title: "Изолированные данные (~/.k3code)",
        body: "Полное разделение с ~/.t3 сохраняет вашу текущую среду и ключи.",
      },
      {
        title: "Сквозное шифрование и защита записи",
        body: "Чаты, действия и уведомления в K3 Connect защищены сквозным шифрованием, а внешний MCP по умолчанию выключен с профилями и мгновенной паузой записи.",
      },
    ],

    harnessTitle: "Используйте свои подписки",
    harnessBody:
      "K3 Code не перепродаёт токены. Подключайте Claude Code, Codex, Antigravity, OpenCode, Grok Build, Kiro, Pi, Muse Code, fx, OpenAI-совместимые API или любых ACP-агентов.",
    googleSignIn: "Вход через Google",
    harnessPoints: [
      "Без наценок и искусственных лимитов",
      "Лимиты затрат на сессию/день/месяц и вспомогательная модель",
      "Смена модели прямо в треде, ручной/авто fallback и поддержка ACP",
    ],

    gitVisualLabel: "Схема Git-процесса в K3 Code: просмотр diff, коммит и создание PR.",
    prReady: "Готово",
    prCommits: "3 коммита",
    viewDiff: "Открыть diff",
    openPullRequest: "Создать PR",
    commitPush: "Коммит и пуш",
    gitTitle: "Изолированные worktree и PR в 1 клик.",
    gitBody:
      "Каждый тред работает в отдельном Git worktree без конфликтов. Просматривайте diff, откатывайтесь к чекпоинтам и создавайте PR прямо из интерфейса.",
    gitPoints: [
      "Отдельный Git worktree на тред и MCP слияния дочерних worktree",
      "Двухэтапное ревью кода (t3_code_review) и откат отдельных hunk",
      "Автозавершение треда при слиянии или закрытии PR",
      "Общий черновик тредов, мультирепо и существующая авторизация GitHub",
    ],

    openTitle: "Прозрачный код. Соберите или форкните сами.",
    openPoints: [
      { lead: "Проверяйте каждое изменение.", rest: "Сравнивайте K3 Code с T3 Code на GitHub." },
      {
        lead: "Японский по умолчанию и мультиязычность.",
        rest: "Переключение между более чем 10 языками в любой момент.",
      },
      { lead: "Сборка из исходников.", rest: "Клонируйте репозиторий и настройте под себя." },
    ],
    stars: "{stars} звёзд",
    forkOnGithub: "Открыть на GitHub",
    browseUpstream: "Оригинальный T3 Code",

    faqEyebrow: "Частые вопросы",
    faqTitle: "Часто задаваемые вопросы",
    faqItems: [
      {
        q: "Чем K3 Code отличается от оригинального T3 Code?",
        a: "K3 Code следует за последними релизами T3 Code (MIT) и добавляет до 8 панелей, постоянных ботов с SOUL.md/MEMORY.md (20 версий истории) и перенос настроек T3 в 1 клик.",
      },
      {
        q: "Изменит ли импорт мою текущую установку T3 Code?",
        a: "Нет. K3 Code хранит данные в ~/.k3code и читает ~/.t3 только в режиме чтения: оба приложения безопасно сосуществуют.",
      },
      {
        q: "Безопасен ли K3 Code?",
        a: "Да. Это 100% открытый код (MIT) на GitHub без скрытой телеметрии и перепродажи токенов.",
      },
      {
        q: "Можно ли развернуть K3 Connect на своём сервере без аккаунта Kinocode?",
        a: "Да. K3 Connect предлагает Kinocode Cloud или собственный k3-relay (Docker) без регистрации. Действия, чаты, код, уведомления и гостевые ссылки остаются защищены сквозным E2E-шифрованием.",
      },
      {
        q: "Как защищён внешний MCP-доступ и контролируются расходы на ИИ?",
        a: "Публичный вход /mcp отключён по умолчанию, не ведёт логов на релее и требует OAuth 2.1. В настройках доступны 4 профиля, фильтрация проектов/stdio-серверов, мгновенная пауза записи и лимиты расходов.",
      },
      {
        q: "K3 Code бесплатен?",
        a: "Да, полностью бесплатен под лицензией MIT. Вы подключаете свои подписки Claude Code, Codex, OpenCode, Grok Build или Antigravity.",
      },
    ],

    ctaTitle: "Разрабатывайте быстрее со всеми агентами в одном месте.",
    ctaSub:
      "Скачайте бесплатный open-source K3 Code и начните работу с панелями, ботами и K3 Connect.",
  },
  download: {
    title: "Скачать K3 Code (macOS, Windows, Linux) | K3 Code",
    description:
      "Скачайте K3 Code для macOS, Windows или Linux. Open-source рабочее пространство по лицензии MIT.",
    breadcrumb: "Скачать",
    heading: "Скачать K3 Code",
    channelLabel: "Канал релизов",
    stable: "Стабильный",
    nightly: "Nightly",
    intelNote: "Mac на Intel? {link}.",
    intelLink: "Скачать сборку x64",
    armNote: "На ARM? Скачайте arm64 {deb} или {appimage}.",
    linuxNote: "Запускайте AppImage без распаковки для обновления из приложения.",
    sourceTitle: "Сборка из исходного кода",
    sourceNote: "Вы также можете изучить исходники и собрать K3 Code напрямую с GitHub:",
    migrationHint:
      "Уже используете T3 Code? Запустите K3 Code и нажмите «Импорт из T3 Code»: настройки перенесутся без изменения ~/.t3.",
    allBuilds: "Все сборки доступны на {link}",
    releasesPage: "странице GitHub Releases",
    builtAgo: "Собрано {age}",
    releasesFallback: "GitHub Releases",
  },
};
