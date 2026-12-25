import type { Locale } from "./locales";

export const MORE_FEATURE_IDS = [
  "k3-agent",
  "external-bots",
  "handoff",
  "devices",
  "next-prompt",
  "usage",
  "run-as-bot",
  "mail",
] as const;

export type MoreFeatureId = (typeof MORE_FEATURE_IDS)[number];

interface MoreFeatureItem {
  readonly badge: string;
  readonly title: string;
  readonly body: string;
}

export interface MoreFeaturesVisualCopy {
  readonly k3AgentReady: string;
  readonly k3AgentNoKey: string;
  readonly k3AgentNoInstall: string;
  readonly externalThread: string;
  readonly externalSidePane: string;
  readonly handoffPayload: string;
  readonly handoffTarget: string;
  readonly deviceLive: string;
  readonly deviceAction: string;
  readonly nextPromptHint: string;
  readonly usageMultiPc: string;
  readonly botWaiting: string;
  readonly mailNoPassword: string;
}

// `items` は MORE_FEATURE_IDS と同じ順番で 8 件。
export interface MoreFeaturesCopy {
  readonly eyebrow: string;
  readonly title: string;
  readonly sub: string;
  readonly visual: MoreFeaturesVisualCopy;
  readonly items: readonly [
    MoreFeatureItem,
    MoreFeatureItem,
    MoreFeatureItem,
    MoreFeatureItem,
    MoreFeatureItem,
    MoreFeatureItem,
    MoreFeatureItem,
    MoreFeatureItem,
  ];
}

const MORE_FEATURES: Record<Locale, MoreFeaturesCopy> = {
  ja: {
    eyebrow: "毎日のワークフロー",
    title: "エージェントも、端末も、シームレスに繋ぐ。",
    sub: "ログインだけですぐ動く K3 Agent から、他社ボットの並置、PC 間の作業引き継ぎ、スマホ画面の直接操作まで。",
    visual: {
      k3AgentReady: "準備完了",
      k3AgentNoKey: "API キー不要",
      k3AgentNoInstall: "追加インストールなし",
      externalThread: "作業中のスレッド",
      externalSidePane: "隣に並べて開く",
      handoffPayload: "会話 + 未コミット差分",
      handoffTarget: "デスクトップ / VPS",
      deviceLive: "画面を共有中",
      deviceAction: "確認してそのまま操作",
      nextPromptHint: "テストを実行して差分を確認して",
      usageMultiPc: "複数 PC を集計",
      botWaiting: "承認待ち 2 件",
      mailNoPassword: "パスワード非保存",
    },
    items: [
      {
        badge: "すぐ使える",
        title: "ログインだけで、すぐ動き出す K3 Agent",
        body: "追加インストールも API キーの設定も不要。Kinocode アカウントで K3 Connect にログインした瞬間から、すぐ開発を始められます。",
      },
      {
        badge: "外部ボット",
        title: "他社のボットも、作業中の隣に並べる",
        body: "ChatGPT Dots・Claude Duet・Muse・Grok Bot を同じ一覧に集約。アプリを行き来せず、スレッドの横に並べてそのまま使えます。",
      },
      {
        badge: "PC 間ハンドオフ",
        title: "会話も未コミットの差分も、別の PC へ",
        body: "ノート PC で始めた作業を、同じアカウントのデスクトップや VPS へ丸ごと引き継ぎ。会話も編集途中のコードも続きから再開できます。",
      },
      {
        badge: "シミュレータ & 実機",
        title: "スマホ画面をスレッドの横に。見て、そのまま操作",
        body: "iOS シミュレータ、Android エミュレータ、Android 実機を会話の横に並べて表示。エージェントが画面を確認しながら操作まで進めます。",
      },
      {
        badge: "入力アシスト",
        title: "次のひと言を、Tab ひとつで",
        body: "返答が終わると次の指示候補を入力欄に先読み表示。よければ Tab で確定でき、すべてのエージェントで使えます。",
      },
      {
        badge: "使用量 & 残量",
        title: "9 エージェントの使用量を 1 画面で",
        body: "Codex・Claude Code・Grok Build などの消費量とサブスク残量を横断表示。複数 PC の分もまとめて把握できます。",
      },
      {
        badge: "Bot 予約実行",
        title: "予約タスクは、専任 Bot の権限で実行",
        body: "予約に Bot を割り当てれば、そのフォルダ・モデル・権限で自動稼働。承認や返事待ちの会話も一覧で逃しません。",
      },
      {
        badge: "メール連携",
        title: "サインイン済みブラウザで、メールも読む",
        body: "既定の Gmail をはじめ受信箱をブラウザ経由で確認。パスワードを K3 Code に預けずに、要約やタスク抽出を任せられます。",
      },
    ],
  },
  en: {
    eyebrow: "Daily Workflow",
    title: "Every agent and device, connected in one flow.",
    sub: "From a built-in agent ready at sign-in to side-by-side external bots, machine handoff, and live mobile device control.",
    visual: {
      k3AgentReady: "Ready",
      k3AgentNoKey: "No API key",
      k3AgentNoInstall: "Zero extra setup",
      externalThread: "Active thread",
      externalSidePane: "Side by side",
      handoffPayload: "Chat + uncommitted diff",
      handoffTarget: "Desktop / VPS",
      deviceLive: "Live screen",
      deviceAction: "Inspect & operate",
      nextPromptHint: "Run tests and review the diff",
      usageMultiPc: "Synced across PCs",
      botWaiting: "2 waiting",
      mailNoPassword: "No password stored",
    },
    items: [
      {
        badge: "Built-in",
        title: "K3 Agent, ready the moment you sign in",
        body: "No extra CLI installs and no API keys to configure. Sign in to K3 Connect with your Kinocode account and start building right away.",
      },
      {
        badge: "External Bots",
        title: "Put other bots right beside your thread",
        body: "Keep ChatGPT Dots, Claude Duet, Muse, and Grok Bot in one bot list. Open Dots, Duet, and Muse next to your active thread without switching apps.",
      },
      {
        badge: "Machine Handoff",
        title: "Move chat and uncommitted code to another PC",
        body: "Hand off a thread to any computer on the same K3 Connect account: conversation, files, and uncommitted edits included. Start on a laptop, finish on a desktop or VPS.",
      },
      {
        badge: "Simulators & Devices",
        title: "A phone screen beside your thread, ready to drive",
        body: "Dock an iOS Simulator, Android Emulator, or Android phone next to the conversation so agents can see the UI and operate it directly.",
      },
      {
        badge: "Composer",
        title: "Accept your next prompt with one Tab",
        body: "As soon as a reply lands, the composer suggests your next follow-up. Press Tab to accept. Works across every agent.",
      },
      {
        badge: "Usage & Quotas",
        title: "Track 9 agents and limits on one screen",
        body: "Monitor usage across Codex, Claude Code, Grok Build, and more in one place, with subscription limits aggregated across all your computers.",
      },
      {
        badge: "Scheduled Bots",
        title: "Run scheduled work with a bot's own permissions",
        body: "Assign a bot to any schedule so it runs in its folder with its model and guardrails. Conversations waiting for approval or replies surface in one list.",
      },
      {
        badge: "Mail",
        title: "Read mail through your signed-in browser",
        body: "Let agents check Gmail and webmail via a browser session you already signed into, with no passwords stored in K3 Code.",
      },
    ],
  },
  "zh-Hans": {
    eyebrow: "日常工作流",
    title: "把代理与设备无缝连成一条线。",
    sub: "从登录即用的内置代理，到并排打开外部 Bot、跨电脑无缝接力，以及在会话旁直接操作手机画面。",
    visual: {
      k3AgentReady: "已就绪",
      k3AgentNoKey: "无需 API 密钥",
      k3AgentNoInstall: "无需额外安装",
      externalThread: "当前会话",
      externalSidePane: "并排打开",
      handoffPayload: "对话 + 未提交更改",
      handoffTarget: "台式机 / VPS",
      deviceLive: "实时画面",
      deviceAction: "查看并直接操作",
      nextPromptHint: "运行测试并检查差异",
      usageMultiPc: "汇总多台电脑",
      botWaiting: "2 项待处理",
      mailNoPassword: "不保存密码",
    },
    items: [
      {
        badge: "开箱即用",
        title: "登录即可启动的 K3 Agent",
        body: "无需额外安装 CLI，也不用配置 API 密钥。用 Kinocode 账号登录 K3 Connect 即可立刻开始开发。",
      },
      {
        badge: "外部 Bot",
        title: "其他公司的 Bot，就放在会话旁边",
        body: "将 ChatGPT Dots、Claude Duet、Muse 与 Grok Bot 汇入同一列表。无需切换窗口，直接在当前会话旁并排使用。",
      },
      {
        badge: "跨机接力",
        title: "连同未提交更改，整套移到另一台电脑",
        body: "把会话历史、代码与未提交修改一键交接给同一 K3 Connect 账号下的台式机或 VPS，换设备也能无缝继续。",
      },
      {
        badge: "模拟器与真机",
        title: "手机画面并排显示，看得见也能直接操作",
        body: "把 iOS 模拟器、Android 模拟器或 Android 真机放在会话旁，让代理边看界面边完成点击与输入。",
      },
      {
        badge: "输入建议",
        title: "下一句指令，按一下 Tab 就好",
        body: "回复完成后自动在输入框预填下一步建议，合适就按 Tab 确认，所有代理通用。",
      },
      {
        badge: "用量与额度",
        title: "9 个代理的用量，一屏掌握",
        body: "在一个界面查看 Codex、Claude Code、Grok Build 等 9 个代理的消耗与订阅额度，并汇总多台电脑的余量。",
      },
      {
        badge: "Bot 定时运行",
        title: "定时任务交给专属 Bot 按权限执行",
        body: "为定时任务指定 Bot，即在其目录、模型与权限下自动运行；等待批准或回复的会话也会集中列出。",
      },
      {
        badge: "邮件读取",
        title: "通过已登录浏览器读取邮件",
        body: "代理借助你已登录的浏览器读取 Gmail 等收件箱，K3 Code 不保存你的密码。",
      },
    ],
  },
  ko: {
    eyebrow: "데일리 워크플로",
    title: "에이전트도 기기도, 하나의 흐름으로 연결.",
    sub: "로그인만으로 바로 쓰는 K3 Agent부터 외부 봇 나란히 열기, PC 간 작업 인계, 모바일 화면 직접 조작까지.",
    visual: {
      k3AgentReady: "준비 완료",
      k3AgentNoKey: "API 키 불필요",
      k3AgentNoInstall: "추가 설치 없음",
      externalThread: "작업 중인 스레드",
      externalSidePane: "나란히 열기",
      handoffPayload: "대화 + 커밋 전 변경",
      handoffTarget: "데스크톱 / VPS",
      deviceLive: "실시간 화면",
      deviceAction: "보고 바로 조작",
      nextPromptHint: "테스트를 실행하고 변경점을 확인해 줘",
      usageMultiPc: "여러 PC 통합 집계",
      botWaiting: "대기 중 2건",
      mailNoPassword: "비밀번호 미저장",
    },
    items: [
      {
        badge: "바로 시작",
        title: "로그인만으로 바로 움직이는 K3 Agent",
        body: "추가 설치도 API 키 설정도 필요 없습니다. Kinocode 계정으로 K3 Connect에 로그인하는 순간 바로 개발을 시작할 수 있습니다.",
      },
      {
        badge: "외부 봇",
        title: "타사 봇도 작업 중인 스레드 옆에",
        body: "ChatGPT Dots, Claude Duet, Muse, Grok Bot을 같은 목록에 모아 두고, 앱을 오가지 않고 스레드 옆에 나란히 열어 쓸 수 있습니다.",
      },
      {
        badge: "PC 간 인계",
        title: "대화도 커밋 전 코드도 다른 PC로 그대로",
        body: "노트북에서 시작한 작업을 같은 계정의 데스크톱이나 VPS로 통째로 옮겨, 대화와 작업 중인 변경 사항을 이어서 진행할 수 있습니다.",
      },
      {
        badge: "시뮬레이터 & 실기기",
        title: "스마트폰 화면을 스레드 옆에. 보고 바로 조작",
        body: "iOS 시뮬레이터, Android 에뮬레이터, Android 실기기를 대화 옆에 띄워 에이전트가 화면을 확인하며 직접 조작하게 합니다.",
      },
      {
        badge: "입력 제안",
        title: "다음 한마디를 Tab 한 번으로",
        body: "응답이 끝나면 입력창에 다음 지시 후보를 먼저 제안합니다. 마음에 들면 Tab으로 확정하며 모든 에이전트에서 동작합니다.",
      },
      {
        badge: "사용량 & 잔여 한도",
        title: "9개 에이전트 사용량을 한 화면에서",
        body: "Codex, Claude Code, Grok Build 등 9개 에이전트의 사용량과 구독 잔여 한도를 여러 PC 분량까지 한눈에 확인합니다.",
      },
      {
        badge: "Bot 예약 실행",
        title: "예약 작업은 전담 Bot의 권한으로 자동 실행",
        body: "예약에 Bot을 지정하면 해당 폴더, 모델, 권한으로 실행됩니다. 승인이나 답변을 기다리는 대화도 한 목록에서 바로 찾습니다.",
      },
      {
        badge: "메일 연동",
        title: "로그인된 브라우저로 메일까지 읽기",
        body: "기본 Gmail을 비롯해 이미 로그인한 브라우저를 통해 에이전트가 메일을 확인합니다. 비밀번호는 K3 Code에 저장되지 않습니다.",
      },
    ],
  },
  es: {
    eyebrow: "Flujo diario",
    title: "Cada agente y dispositivo, conectados en un solo flujo.",
    sub: "Desde un agente listo al iniciar sesión hasta bots externos lado a lado, traspaso entre ordenadores y control de pantallas móviles.",
    visual: {
      k3AgentReady: "Listo",
      k3AgentNoKey: "Sin clave API",
      k3AgentNoInstall: "Sin instalación extra",
      externalThread: "Hilo activo",
      externalSidePane: "Lado a lado",
      handoffPayload: "Chat + cambios sin commit",
      handoffTarget: "Sobremesa / VPS",
      deviceLive: "Pantalla en vivo",
      deviceAction: "Ver y operar",
      nextPromptHint: "Ejecuta los tests y revisa el diff",
      usageMultiPc: "Todos tus equipos",
      botWaiting: "2 en espera",
      mailNoPassword: "Sin guardar contraseñas",
    },
    items: [
      {
        badge: "Integrado",
        title: "K3 Agent, listo nada más iniciar sesión",
        body: "Sin instalaciones extra ni claves API. Inicia sesión en K3 Connect con tu cuenta Kinocode y empieza a trabajar al instante.",
      },
      {
        badge: "Bots externos",
        title: "Bots de otras empresas junto a tu hilo",
        body: "Reúne ChatGPT Dots, Claude Duet, Muse y Grok Bot en la misma lista y ábrelos al lado de tu hilo activo sin cambiar de app.",
      },
      {
        badge: "Traspaso entre PC",
        title: "Lleva el chat y el código sin commit a otro equipo",
        body: "Pasa un hilo completo a otro ordenador de la misma cuenta K3 Connect: conversación, archivos y cambios locales incluidos.",
      },
      {
        badge: "Simuladores y móviles",
        title: "La pantalla del móvil junto a tu hilo, lista para operar",
        body: "Coloca un simulador iOS, un emulador Android o un teléfono Android junto a la conversación para que el agente la vea y la controle.",
      },
      {
        badge: "Sugerencias",
        title: "Tu siguiente mensaje, con un solo Tab",
        body: "Cuando acaba una respuesta, el editor sugiere qué decir después. Pulsa Tab para aceptarlo en cualquier agente.",
      },
      {
        badge: "Uso y límites",
        title: "Controla 9 agentes y límites en una sola pantalla",
        body: "Consulta el consumo de Codex, Claude Code, Grok Build y más, con los límites de suscripción agregados entre todos tus equipos.",
      },
      {
        badge: "Tareas con Bot",
        title: "Ejecuta tareas programadas con los permisos de un bot",
        body: "Asigna un bot a una programación para que corra en su carpeta, modelo y permisos, con una vista única para hilos en espera.",
      },
      {
        badge: "Correo",
        title: "Lee el correo desde tu navegador ya autenticado",
        body: "Permite que los agentes consulten Gmail u otro correo web sin guardar contraseñas en K3 Code.",
      },
    ],
  },
  "pt-BR": {
    eyebrow: "Fluxo diário",
    title: "Todos os agentes e dispositivos em um só fluxo.",
    sub: "De um agente pronto ao entrar até bots externos lado a lado, transferência entre PCs e controle de telas móveis.",
    visual: {
      k3AgentReady: "Pronto",
      k3AgentNoKey: "Sem chave de API",
      k3AgentNoInstall: "Sem instalação extra",
      externalThread: "Conversa ativa",
      externalSidePane: "Lado a lado",
      handoffPayload: "Chat + diff não commitado",
      handoffTarget: "Desktop / VPS",
      deviceLive: "Tela ao vivo",
      deviceAction: "Ver e operar",
      nextPromptHint: "Rode os testes e revise o diff",
      usageMultiPc: "Todos os seus PCs",
      botWaiting: "2 aguardando",
      mailNoPassword: "Sem salvar senha",
    },
    items: [
      {
        badge: "Integrado",
        title: "K3 Agent, pronto assim que você entra",
        body: "Sem instalar nada extra nem configurar chave de API. Entre no K3 Connect com sua conta Kinocode e comece na hora.",
      },
      {
        badge: "Bots externos",
        title: "Bots de outras empresas ao lado da conversa",
        body: "Reúna ChatGPT Dots, Claude Duet, Muse e Grok Bot na mesma lista e abra ao lado da conversa ativa sem trocar de janela.",
      },
      {
        badge: "Troca de PC",
        title: "Leve conversa e código não commitado para outro PC",
        body: "Transfira um thread inteiro para outro computador da mesma conta K3 Connect: histórico, arquivos e edições locais incluídos.",
      },
      {
        badge: "Simuladores e celular",
        title: "Tela do celular ao lado da conversa, pronta para operar",
        body: "Fixe um simulador iOS, emulador Android ou celular Android ao lado do chat para que o agente veja a tela e interaja com ela.",
      },
      {
        badge: "Sugestões",
        title: "Sua próxima mensagem com um único Tab",
        body: "Assim que uma resposta termina, o campo sugere o próximo passo. Pressione Tab para confirmar em qualquer agente.",
      },
      {
        badge: "Uso e limites",
        title: "Acompanhe 9 agentes e limites em uma só tela",
        body: "Veja o consumo de Codex, Claude Code, Grok Build e outros em um só lugar, somando limites de todos os seus computadores.",
      },
      {
        badge: "Bots agendados",
        title: "Rode tarefas agendadas com as permissões do bot",
        body: "Atribua um bot ao agendamento para rodar na pasta, modelo e permissões dele, com lista dedicada para aprovações pendentes.",
      },
      {
        badge: "E-mail",
        title: "Leia e-mails pelo navegador em que já entrou",
        body: "Os agentes consultam o Gmail ou webmail pela sessão já conectada do navegador, sem guardar senhas no K3 Code.",
      },
    ],
  },
  fr: {
    eyebrow: "Flux quotidien",
    title: "Tous vos agents et appareils, réunis dans un même flux.",
    sub: "D'un agent prêt dès la connexion aux bots externes côte à côte, au transfert entre ordinateurs et au pilotage mobile.",
    visual: {
      k3AgentReady: "Prêt",
      k3AgentNoKey: "Sans clé API",
      k3AgentNoInstall: "Aucune installation",
      externalThread: "Fil actif",
      externalSidePane: "Côte à côte",
      handoffPayload: "Chat + diff non validé",
      handoffTarget: "Poste fixe / VPS",
      deviceLive: "Écran en direct",
      deviceAction: "Voir et piloter",
      nextPromptHint: "Lance les tests et vérifie le diff",
      usageMultiPc: "Tous vos ordinateurs",
      botWaiting: "2 en attente",
      mailNoPassword: "Aucun mot de passe stocké",
    },
    items: [
      {
        badge: "Intégré",
        title: "K3 Agent, prêt dès la connexion",
        body: "Rien à installer, aucune clé API à configurer. Connectez-vous à K3 Connect avec votre compte Kinocode et commencez aussitôt.",
      },
      {
        badge: "Bots externes",
        title: "Les bots d'autres éditeurs juste à côté de votre fil",
        body: "Regroupez ChatGPT Dots, Claude Duet, Muse et Grok Bot dans une seule liste et ouvrez-les à côté du fil actif sans changer d'app.",
      },
      {
        badge: "Transfert PC",
        title: "Déplacez fil et modifications locales vers un autre PC",
        body: "Transférez conversation, code et changements non validés vers un autre ordinateur du même compte K3 Connect, du portable au VPS.",
      },
      {
        badge: "Simulateurs & mobiles",
        title: "L'écran du téléphone à côté du fil, prêt à être piloté",
        body: "Affichez un simulateur iOS, un émulateur Android ou un téléphone Android à côté du fil pour que l'agent voie l'écran et agisse dessus.",
      },
      {
        badge: "Suggestions",
        title: "Validez votre prochain message d'un seul Tab",
        body: "Dès qu'une réponse s'achève, la zone de saisie propose la suite. Appuyez sur Tab pour confirmer avec n'importe quel agent.",
      },
      {
        badge: "Usage & limites",
        title: "Suivez 9 agents et vos quotas sur un seul écran",
        body: "Consultez la consommation de Codex, Claude Code, Grok Build et plus encore, avec les limites agrégées de tous vos ordinateurs.",
      },
      {
        badge: "Bots planifiés",
        title: "Exécutez les tâches planifiées avec les droits d'un bot",
        body: "Assignez un bot à une tâche planifiée pour qu'elle tourne dans son dossier, son modèle et ses permissions, avec une liste des validations.",
      },
      {
        badge: "E-mail",
        title: "Lisez vos e-mails via votre navigateur connecté",
        body: "Les agents lisent Gmail ou votre webmail via une session déjà ouverte, sans jamais stocker votre mot de passe dans K3 Code.",
      },
    ],
  },
  de: {
    eyebrow: "Täglicher Workflow",
    title: "Alle Agenten und Geräte nahtlos in einem Flow.",
    sub: "Vom sofort startklaren Agenten über externe Bots nebeneinander bis zum Rechner-Umzug und direkter Mobilgeräte-Steuerung.",
    visual: {
      k3AgentReady: "Bereit",
      k3AgentNoKey: "Kein API-Key",
      k3AgentNoInstall: "Kein Zusatz-Setup",
      externalThread: "Aktiver Thread",
      externalSidePane: "Direkt daneben",
      handoffPayload: "Chat + offener Diff",
      handoffTarget: "Desktop / VPS",
      deviceLive: "Live-Bildschirm",
      deviceAction: "Sehen & steuern",
      nextPromptHint: "Tests ausführen und Diff prüfen",
      usageMultiPc: "Alle Rechner gebündelt",
      botWaiting: "2 wartend",
      mailNoPassword: "Kein Passwort gespeichert",
    },
    items: [
      {
        badge: "Integriert",
        title: "K3 Agent – sofort bereit nach der Anmeldung",
        body: "Keine zusätzliche Installation, kein API-Schlüssel. Mit dem Kinocode-Konto bei K3 Connect anmelden und sofort loslegen.",
      },
      {
        badge: "Externe Bots",
        title: "Bots anderer Anbieter direkt neben deinem Thread",
        body: "Sammle ChatGPT Dots, Claude Duet, Muse und Grok Bot in derselben Liste und öffne sie ohne App-Wechsel neben deinem Thread.",
      },
      {
        badge: "Geräte-Übergabe",
        title: "Chat und uncommitteten Code auf einen anderen PC ziehen",
        body: "Übertrage Unterhaltung, Dateien und offene Änderungen auf einen anderen Rechner im selben K3-Connect-Konto – vom Laptop zum Desktop oder VPS.",
      },
      {
        badge: "Simulatoren & Geräte",
        title: "Der Handybildschirm neben dem Thread – live steuerbar",
        body: "Zeige iOS-Simulator, Android-Emulator oder Android-Handy neben dem Chat an, damit Agenten die Oberfläche sehen und bedienen.",
      },
      {
        badge: "Vorschläge",
        title: "Die nächste Nachricht mit einem Tab übernehmen",
        body: "Nach jeder Antwort schlägt das Eingabefeld den nächsten Schritt vor. Ein Druck auf Tab genügt – bei jedem Agenten.",
      },
      {
        badge: "Nutzung & Limits",
        title: "Verbrauch von 9 Agenten auf einem Bildschirm",
        body: "Behalte Codex, Claude Code, Grok Build und mehr im Blick – inklusive gebündelter Abo-Limits über alle deine Rechner.",
      },
      {
        badge: "Geplante Bots",
        title: "Geplante Aufgaben mit den Rechten eines Bots ausführen",
        body: "Weise einem Zeitplan einen Bot samt Ordner, Modell und Berechtigungen zu. Wartende Freigaben und Antworten erscheinen gesammelt.",
      },
      {
        badge: "E-Mail",
        title: "E-Mails über deinen angemeldeten Browser lesen",
        body: "Agenten prüfen Gmail und Webmail über deine aktive Browser-Sitzung – ohne Passwörter in K3 Code zu speichern.",
      },
    ],
  },
  pl: {
    eyebrow: "Codzienny przepływ",
    title: "Każdy agent i urządzenie połączone w jeden rytm.",
    sub: "Od agenta gotowego po zalogowaniu, przez zewnętrzne boty obok wątku, po przenoszenie pracy między komputerami i podgląd telefonu.",
    visual: {
      k3AgentReady: "Gotowy",
      k3AgentNoKey: "Bez klucza API",
      k3AgentNoInstall: "Bez instalacji",
      externalThread: "Aktywny wątek",
      externalSidePane: "Obok siebie",
      handoffPayload: "Czat + lokalny diff",
      handoffTarget: "Komputer / VPS",
      deviceLive: "Podgląd na żywo",
      deviceAction: "Podgląd i obsługa",
      nextPromptHint: "Uruchom testy i sprawdź diff",
      usageMultiPc: "Ze wszystkich PC",
      botWaiting: "2 oczekują",
      mailNoPassword: "Bez zapisu hasła",
    },
    items: [
      {
        badge: "Wbudowany",
        title: "K3 Agent gotowy zaraz po zalogowaniu",
        body: "Bez dodatkowej instalacji i bez konfiguracji klucza API. Zaloguj się kontem Kinocode w K3 Connect i od razu działaj.",
      },
      {
        badge: "Zewnętrzne boty",
        title: "Boty innych firm tuż obok Twojego wątku",
        body: "Zbierz ChatGPT Dots, Claude Duet, Muse i Grok Bot na jednej liście i otwieraj je obok bieżącego wątku bez przełączania okien.",
      },
      {
        badge: "Przenoszenie pracy",
        title: "Przenieś rozmowę i niezatwierdzony kod na inny PC",
        body: "Przekaż cały wątek wraz ze zmianami na inny komputer z tego samego konta K3 Connect – z laptopa na stacjonarny lub VPS.",
      },
      {
        badge: "Symulatory i telefony",
        title: "Ekran telefonu obok wątku, gotowy do sterowania",
        body: "Przypnij symulator iOS, emulator Androida lub telefon z Androidem obok rozmowy, aby agent widział ekran i nim sterował.",
      },
      {
        badge: "Podpowiedzi",
        title: "Następna wiadomość jednym naciśnięciem Tab",
        body: "Po zakończeniu odpowiedzi pole tekstowe podpowiada kolejny krok. Naciśnij Tab, aby go zaakceptować – działa w każdym agencie.",
      },
      {
        badge: "Zużycie i limity",
        title: "9 agentów i limity na jednym ekranie",
        body: "Śledź zużycie Codex, Claude Code, Grok Build i innych w jednym miejscu, wraz z limitami ze wszystkich Twoich komputerów.",
      },
      {
        badge: "Harmonogramy botów",
        title: "Zaplanowane zadania z uprawnieniami wybranego bota",
        body: "Przypisz bota do harmonogramu, by działał w swoim folderze, modelu i uprawnieniach, a oczekujące decyzje zbieraj w jednej liście.",
      },
      {
        badge: "Poczta",
        title: "Czytanie poczty przez zalogowaną przeglądarkę",
        body: "Agenci czytają Gmaila i pocztę webową przez Twoją aktywną sesję w przeglądarce – bez zapisywania hasła w K3 Code.",
      },
    ],
  },
  ru: {
    eyebrow: "Ежедневный поток",
    title: "Агенты и устройства в одном бесшовном потоке.",
    sub: "От встроенного агента после входа до сторонних ботов рядом с тредом, переноса работы между ПК и управления экраном смартфона.",
    visual: {
      k3AgentReady: "Готов",
      k3AgentNoKey: "Без API-ключа",
      k3AgentNoInstall: "Без доп. установки",
      externalThread: "Активный тред",
      externalSidePane: "Рядом в окне",
      handoffPayload: "Чат + локальный diff",
      handoffTarget: "Десктоп / VPS",
      deviceLive: "Экран в реальном времени",
      deviceAction: "Просмотр и управление",
      nextPromptHint: "Запусти тесты и проверь diff",
      usageMultiPc: "Со всех ПК",
      botWaiting: "2 ждут ответа",
      mailNoPassword: "Пароль не сохраняется",
    },
    items: [
      {
        badge: "Встроенный",
        title: "K3 Agent готов сразу после входа",
        body: "Ничего дополнительно устанавливать не нужно, API-ключ тоже не требуется. Войдите в K3 Connect с аккаунтом Kinocode и начинайте работу.",
      },
      {
        badge: "Сторонние боты",
        title: "Боты других компаний прямо рядом с тредом",
        body: "Держите ChatGPT Dots, Claude Duet, Muse и Grok Bot в одном списке и открывайте рядом с активным тредом без переключения приложений.",
      },
      {
        badge: "Перенос между ПК",
        title: "Переносите чат и незакоммиченный код на другой ПК",
        body: "Передайте тред целиком на другой компьютер того же аккаунта K3 Connect: вместе с историей и локальными правками.",
      },
      {
        badge: "Симуляторы и смартфоны",
        title: "Экран телефона рядом с тредом и под управлением",
        body: "Закрепите симулятор iOS, эмулятор Android или смартфон Android рядом с перепиской, чтобы агент видел интерфейс и управлял им.",
      },
      {
        badge: "Подсказки",
        title: "Следующее сообщение по одному нажатию Tab",
        body: "После ответа поле ввода предлагает следующий шаг. Нажмите Tab, чтобы отправить. Работает со всеми агентами.",
      },
      {
        badge: "Расход и лимиты",
        title: "9 агентов и лимиты на одном экране",
        body: "Следите за расходом Codex, Claude Code, Grok Build и других на одном экране, включая сводные лимиты со всех ваших ПК.",
      },
      {
        badge: "Задачи для ботов",
        title: "Задачи по расписанию с правами нужного бота",
        body: "Назначьте бота расписанию: он выполнит задачу в своей папке и со своей моделью, а ожидающие подтверждения диалоги соберутся в одном списке.",
      },
      {
        badge: "Почта",
        title: "Чтение почты через браузер, где вы уже вошли",
        body: "Агенты проверяют Gmail и веб-почту через вашу открытую сессию браузера, и K3 Code не хранит пароль.",
      },
    ],
  },
  sv: {
    eyebrow: "Dagligt flöde",
    title: "Alla agenter och enheter i ett sammanhängande flöde.",
    sub: "Från en inbyggd agent klar vid inloggning till externa botar sida vid sida, datorbyte mitt i arbetet och mobilskärm direkt i fönstret.",
    visual: {
      k3AgentReady: "Redo",
      k3AgentNoKey: "Ingen API-nyckel",
      k3AgentNoInstall: "Ingen extra setup",
      externalThread: "Aktiv tråd",
      externalSidePane: "Sida vid sida",
      handoffPayload: "Chatt + osparad diff",
      handoffTarget: "Stationär / VPS",
      deviceLive: "Liveskärm",
      deviceAction: "Se & styr direkt",
      nextPromptHint: "Kör testerna och granska diffen",
      usageMultiPc: "Alla dina datorer",
      botWaiting: "2 väntar",
      mailNoPassword: "Inget lösenord sparas",
    },
    items: [
      {
        badge: "Inbyggd",
        title: "K3 Agent – redo i samma stund du loggar in",
        body: "Inget extra att installera och ingen API-nyckel att ordna. Logga in på K3 Connect med ditt Kinocode-konto och sätt igång direkt.",
      },
      {
        badge: "Externa botar",
        title: "Andra företags botar direkt bredvid din tråd",
        body: "Samla ChatGPT Dots, Claude Duet, Muse och Grok Bot i samma lista och öppna dem bredvid den aktiva tråden utan att byta app.",
      },
      {
        badge: "Byt dator",
        title: "Flytta chatt och ocommittad kod till en annan dator",
        body: "Lämna över en hel tråd till en annan dator på samma K3 Connect-konto – konversation, filer och lokala ändringar följer med.",
      },
      {
        badge: "Simulatorer & mobiler",
        title: "Mobilskärmen bredvid tråden, redo att styras",
        body: "Visa en iOS-simulator, Android-emulator eller Android-telefon bredvid samtalet så att agenten kan se skärmen och styra den.",
      },
      {
        badge: "Förslag",
        title: "Nästa meddelande med ett enda Tab",
        body: "När svaret är klart föreslår skrivfältet nästa steg. Tryck på Tab för att använda det – fungerar med alla agenter.",
      },
      {
        badge: "Användning & gränser",
        title: "Följ 9 agenter och gränser på en skärm",
        body: "Se förbrukningen för Codex, Claude Code, Grok Build med flera samlat, inklusive abonnemangsgränser från alla dina datorer.",
      },
      {
        badge: "Schemalagda botar",
        title: "Kör schemalagda jobb med botens egna behörigheter",
        body: "Tilldela en bot till ett schema så körs det i botens mapp och modell. Samtal som väntar på godkännande samlas i en lista.",
      },
      {
        badge: "E-post",
        title: "Läs e-post via din redan inloggade webbläsare",
        body: "Låt agenter läsa Gmail och webbmejl via webbläsarsessionen du redan loggat in i – utan att spara lösenord i K3 Code.",
      },
    ],
  },
};

export const moreFeaturesFor = (locale: Locale): MoreFeaturesCopy => MORE_FEATURES[locale];
