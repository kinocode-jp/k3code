import type { Locale } from "./locales";

export interface HomeSectionsCopy {
  readonly navApps: string;
  readonly navGuides: string;
  readonly navCompare: string;
  readonly navTemplates: string;
  readonly navPrivacy: string;
  readonly demoTitle: string;
  readonly demoVideoName: string;
  readonly demoDesc: string;
  readonly demoDesktop: string;
  readonly demoMobile: string;
  readonly useCasesTitle: string;
  readonly useCasesDesc: string;
  readonly tabDev: string;
  readonly tabWork: string;
  readonly tabDaily: string;
  readonly devTitle: string;
  readonly devDesc: string;
  readonly devPointBots: string;
  readonly devPointFeatures: string;
  readonly devCtaDownload: string;
  readonly devCtaCompare: string;
  readonly workTitle: string;
  readonly workDesc: string;
  readonly workPointBots: string;
  readonly workPointFeatures: string;
  readonly workCtaTemplates: string;
  readonly dailyTitle: string;
  readonly dailyDesc: string;
  readonly dailyPointBots: string;
  readonly dailyPointFeatures: string;
  readonly dailyCtaTemplates: string;
  readonly downloadLabel: string;
}

const SECTIONS: Record<Locale, HomeSectionsCopy> = {
  sv: {
    navApps: "Appar",
    navGuides: "Guider",
    navCompare: "Jämför med T3 Code",
    navTemplates: "Botmallar",
    navPrivacy: "Integritet",
    demoTitle: "Se K3 Code på 24 sekunder",
    demoVideoName: "Se K3 Code på 24 sekunder",
    demoDesc: "Filmen visas i bredbild på datorn och i stående format på mobilen.",
    demoDesktop: "Dator (16:9)",
    demoMobile: "Mobil (9:16)",
    useCasesTitle: "För utveckling och vardagsarbete",
    useCasesDesc: "Välj mellan kodning, skrivande och studier.",
    tabDev: "Utveckling",
    tabWork: "Arbete och skrivande",
    tabDaily: "Vardag och studier",
    devTitle: "Använd åtta paneler och anslut med K3 Connect",
    devDesc:
      "Kör Claude Code, Codex och Grok Build i separata Git-arbetsträd och granska dina ändringar.",
    devPointBots: "Botar för kodgranskning, tester och dagliga rapporter",
    devPointFeatures: "Åtta paneler, K3 Connect, extern MCP och kostnadsgränser",
    devCtaDownload: "Ladda ned gratis",
    devCtaCompare: "Jämför med T3 Code",
    workTitle: "Automatisera mötesanteckningar och utkast",
    workDesc: "Samla beslut och uppgifter från mötesanteckningar och anpassa texter med MEMORY.md.",
    workPointBots: "Botar för mötesuppföljning och skrivande",
    workPointFeatures: "Botar med minne och en mobilapp",
    workCtaTemplates: "Visa botmallar",
    dailyTitle: "Morgonnyheter, anteckningar och korta studiepass",
    dailyDesc:
      "Schemalägg nyhetssammanfattningar, skapa uppgiftslistor och repetera med frågesport.",
    dailyPointBots: "Botar för nyheter, anteckningar och studier",
    dailyPointFeatures: "Schemalagda uppgifter och färdiga mallar",
    dailyCtaTemplates: "Utforska vardagsmallar",
    downloadLabel: "Ladda ned",
  },
  ja: {
    navApps: "アプリ紹介",
    navGuides: "ガイド",
    navCompare: "T3 Code 比較",
    navTemplates: "Bot テンプレート",
    navPrivacy: "プライバシー",
    demoTitle: "24 秒でわかる K3 Code",
    demoVideoName: "24 秒でわかる K3 Code デモ動画",
    demoDesc:
      "お使いの端末に合わせて、PC では横型（16:9）、スマホでは縦型（9:16）のデモ動画を自動で再生します。",
    demoDesktop: "PC版 (16:9)",
    demoMobile: "スマホ版 (9:16)",
    useCasesTitle: "あなたの使い方に合わせて選べます",
    useCasesDesc:
      "ゴリゴリの並列開発から、毎朝のニュース整理やメモ・学習サポートまで。目的に合わせて30秒で始められます。",
    tabDev: "開発に使う",
    tabWork: "仕事・発信に使う",
    tabDaily: "日常・学習に使う",
    devTitle: "複数エージェントを最大 8 ペインで並列駆動 & K3 Connect でどこからでも操作",
    devDesc:
      "Claude Code・Codex・Grok Build を 1 画面に並べて実装・テスト・2 段階レビュー（t3_code_review）を同時進行。K3 Connect（Kinocode Cloud / 自前 k3-relay）で外出先から操作でき、External Code MCP で Gemini Web 等の外部 AI とも安全に連携できます。",
    devPointBots: "おすすめ Bot: PR シニアレビュアー / テスト監視 / 開発日報",
    devPointFeatures:
      "推し機能: 最大 8 ペイン分割 + K3 Connect（E2E） + External Code MCP + コスト上限管理",
    devCtaDownload: "無料で始める",
    devCtaCompare: "T3 Code との違いを見る",
    workTitle: "議事録・メール・SNS 発信を常駐 Bot に任せる",
    workDesc:
      "打ち合わせのメモを貼るだけで決定事項・アクション一覧・お礼メールを一括作成。あなたの文体を MEMORY.md で覚えるので、使うほど自分らしい文章になります。",
    workPointBots: "おすすめ Bot: 議事録＆お礼メール / X・Note 投稿ドラフト",
    workPointFeatures: "推し機能: 記憶を持つ常駐 Bot + スマホからの確認・指示",
    workCtaTemplates: "Bot テンプレートを見る",
    dailyTitle: "毎朝のニュース要約・メモ整理・5 分学習クイズ",
    dailyDesc:
      "コードを書かない日でも大活躍。毎朝 8 時に気になるニュースを 3 分要約したり、雑なメモから TODO を抜き出したり、語学・資格の復習クイズを自動で出してくれます。",
    dailyPointBots: "おすすめ Bot: 毎朝ニュースまとめ / メモ整理 / 毎日 5 分学習コーチ",
    dailyPointFeatures: "推し機能: 定期スケジュール自動実行 + 1 クリックのプリセット作成",
    dailyCtaTemplates: "日常向けテンプレートを見る",
    downloadLabel: "ダウンロード",
  },
  en: {
    navApps: "Apps",
    navGuides: "Guides",
    navCompare: "vs T3 Code",
    navTemplates: "Bot Templates",
    navPrivacy: "Privacy",
    demoTitle: "See K3 Code in 24 seconds",
    demoVideoName: "See K3 Code in 24 seconds",
    demoDesc:
      "Automatically serves widescreen (16:9) on desktop and vertical (9:16) on mobile devices.",
    demoDesktop: "Desktop (16:9)",
    demoMobile: "Mobile (9:16)",
    useCasesTitle: "Built for developers and everyday workflows",
    useCasesDesc:
      "From multi-agent engineering to daily notes, writing, and study coaching: pick your workflow in 30 seconds.",
    tabDev: "Engineering",
    tabWork: "Work & Writing",
    tabDaily: "Daily & Study",
    devTitle: "Drive multiple coding agents in 8 split panes & access anywhere via K3 Connect",
    devDesc:
      "Run Claude Code, Codex, and Grok Build side-by-side with isolated Git worktrees, two-stage verified code reviews, spend caps, E2E K3 Connect remote access, and External Code MCP integration.",
    devPointBots: "Recommended Bots: PR Reviewer, Test Watcher, Daily Dev Digest",
    devPointFeatures:
      "Key Features: 8-pane splits, E2E K3 Connect, External Code MCP & spend limits",
    devCtaDownload: "Download Free",
    devCtaCompare: "Compare with T3 Code",
    workTitle: "Automate meeting notes, follow-ups, and writing drafts",
    workDesc:
      "Drop rough meeting notes or bullet points and get structured decisions, action tables, and drafts tailored to your voice via MEMORY.md.",
    workPointBots: "Recommended Bots: Meeting Notes & Follow-up, Writing & SNS Partner",
    workPointFeatures: "Key Features: Persistent Bots with memory + mobile companion",
    workCtaTemplates: "Browse Bot Templates",
    dailyTitle: "Morning news digests, memo sorting, and 5-minute daily study",
    dailyDesc:
      "Great even on non-coding days: scheduled morning briefings, effortless TODO extraction from messy notes, and spaced-repetition study quizzes.",
    dailyPointBots: "Recommended Bots: Morning Briefing, Memo Organizer, Study Coach",
    dailyPointFeatures: "Key Features: Scheduled auto-runs + 1-click built-in presets",
    dailyCtaTemplates: "Explore Everyday Templates",
    downloadLabel: "Download",
  },
  "zh-Hans": {
    navApps: "应用介绍",
    navGuides: "使用指南",
    navCompare: "对比 T3 Code",
    navTemplates: "Bot 模板",
    navPrivacy: "隐私政策",
    demoTitle: "24 秒了解 K3 Code",
    demoVideoName: "24 秒了解 K3 Code 演示视频",
    demoDesc: "根据您的设备自动播放桌面横屏（16:9）或手机竖屏（9:16）演示视频。",
    demoDesktop: "桌面版 (16:9)",
    demoMobile: "手机版 (9:16)",
    useCasesTitle: "按你的使用场景自由选择",
    useCasesDesc: "从多智能体并行开发，到每日新闻摘要、笔记整理与学习辅导，30 秒即可上手。",
    tabDev: "开发编程",
    tabWork: "办公与写作",
    tabDaily: "日常与学习",
    devTitle: "最多 8 分屏并行驱动多个编程助手，通过 K3 Connect 随时远程操作",
    devDesc:
      "在单屏内并行运行 Claude Code、Codex 与 Grok Build，配合独立 Git worktree、两阶段代码审查、预算上限、端到端加密 K3 Connect 远程访问与 External Code MCP。",
    devPointBots: "推荐 Bot：PR 审查员 / 测试监控 / 每日开发简报",
    devPointFeatures: "核心功能：8 分屏工作区 + E2E K3 Connect + External Code MCP + 预算上限",
    devCtaDownload: "免费下载",
    devCtaCompare: "查看与 T3 Code 的对比",
    workTitle: "让常驻 Bot 自动整理会议纪要、邮件与社媒草稿",
    workDesc:
      "贴入零散会议记录即可自动生成决议、待办表格与跟进邮件，并通过 MEMORY.md 记住你的写作风格。",
    workPointBots: "推荐 Bot：会议纪要与跟进邮件 / 社媒与博客写作助手",
    workPointFeatures: "核心功能：带长期记忆的常驻 Bot + 移动端随时查看与指示",
    workCtaTemplates: "浏览 Bot 模板",
    dailyTitle: "每日早报摘要、杂乱笔记整理与 5 分钟复习测验",
    dailyDesc:
      "即使不写代码也很实用：定时推送早晨资讯简报、从零碎笔记提取待办，并自动安排间隔复习测验。",
    dailyPointBots: "推荐 Bot：早报助手 / 笔记待办整理 / 每日 5 分钟学习教练",
    dailyPointFeatures: "核心功能：定时自动执行 + 一键内置预设",
    dailyCtaTemplates: "查看日常模板",
    downloadLabel: "下载",
  },
  ko: {
    navApps: "앱 소개",
    navGuides: "가이드",
    navCompare: "T3 Code 비교",
    navTemplates: "Bot 템플릿",
    navPrivacy: "개인정보",
    demoTitle: "24초 만에 보는 K3 Code",
    demoVideoName: "24초 K3 Code 데모 영상",
    demoDesc:
      "기기에 맞춰 데스크톱에서는 가로(16:9), 모바일에서는 세로(9:16) 데모 영상을 자동 재생합니다.",
    demoDesktop: "PC 버전 (16:9)",
    demoMobile: "모바일 버전 (9:16)",
    useCasesTitle: "워크플로에 맞춰 바로 시작하세요",
    useCasesDesc:
      "멀티 에이전트 병렬 개발부터 아침 뉴스 요약, 메모 정리, 학습 코칭까지 30초 만에 시작할 수 있습니다.",
    tabDev: "개발에 사용",
    tabWork: "업무 및 글쓰기",
    tabDaily: "일상 및 학습",
    devTitle: "최대 8분할 패널로 에이전트를 병렬 실행하고 K3 Connect로 어디서나 제어",
    devDesc:
      "Claude Code, Codex, Grok Build를 한 화면에 띄워 독립 Git worktree, 2단계 검증 코드 리뷰, 비용 상한, E2E K3 Connect 원격 접속, External Code MCP를 함께 활용하세요.",
    devPointBots: "추천 Bot: PR 리뷰어 / 테스트 감시 / 일일 개발 요약",
    devPointFeatures: "핵심 기능: 최대 8분할 패널 + E2E K3 Connect + External Code MCP + 비용 상한",
    devCtaDownload: "무료로 시작하기",
    devCtaCompare: "T3 Code와 차이점 보기",
    workTitle: "회의록, 이메일, SNS 초안을 상주 Bot에 맡기세요",
    workDesc:
      "거친 회의 메모만 붙여 넣으면 결정 사항, 담당자별 액션, 팔로업 메일을 한 번에 정리하고 MEMORY.md로 본인만의 문체를 학습합니다.",
    workPointBots: "추천 Bot: 회의록 및 팔로업 메일 / 글쓰기 및 SNS 파트너",
    workPointFeatures: "핵심 기능: 기억을 유지하는 상주 Bot + 모바일 원격 확인 및 지시",
    workCtaTemplates: "Bot 템플릿 보기",
    dailyTitle: "아침 뉴스 요약, 메모 정리, 매일 5분 학습 퀴즈",
    dailyDesc:
      "코드를 쓰지 않는 날에도 유용합니다. 예약된 아침 브리핑, 메모에서 할 일 추출, 간격 반복 학습 퀴즈를 자동으로 실행합니다.",
    dailyPointBots: "추천 Bot: 아침 브리핑 / 메모 정리 / 매일 5분 학습 코치",
    dailyPointFeatures: "핵심 기능: 정기 스케줄 자동 실행 + 원클릭 기본 프리셋",
    dailyCtaTemplates: "일상 템플릿 보기",
    downloadLabel: "다운로드",
  },
  es: {
    navApps: "Apps",
    navGuides: "Guías",
    navCompare: "vs T3 Code",
    navTemplates: "Plantillas Bot",
    navPrivacy: "Privacidad",
    demoTitle: "Conoce K3 Code en 24 segundos",
    demoVideoName: "Demo de K3 Code en 24 segundos",
    demoDesc:
      "Reproduce automáticamente formato panorámico (16:9) en escritorio y vertical (9:16) en móviles.",
    demoDesktop: "Escritorio (16:9)",
    demoMobile: "Móvil (9:16)",
    useCasesTitle: "Diseñado para desarrollo y flujos diarios",
    useCasesDesc:
      "Desde ingeniería paralela con múltiples agentes hasta notas, redacción y estudio diario en 30 segundos.",
    tabDev: "Desarrollo",
    tabWork: "Trabajo y redacción",
    tabDaily: "Día a día y estudio",
    devTitle:
      "Ejecuta múltiples agentes en hasta 8 paneles y accede desde cualquier lugar con K3 Connect",
    devDesc:
      "Usa Claude Code, Codex y Grok Build en paralelo con Git worktrees aislados, revisión de código en dos etapas, límites de gasto, acceso remoto E2E K3 Connect y External Code MCP.",
    devPointBots: "Bots recomendados: Revisor de PR, Monitor de tests, Resumen diario",
    devPointFeatures:
      "Clave: 8 paneles divididos, K3 Connect E2E, External Code MCP y límites de gasto",
    devCtaDownload: "Descargar gratis",
    devCtaCompare: "Comparar con T3 Code",
    workTitle: "Automatiza actas de reuniones, correos y borradores",
    workDesc:
      "Pega notas rápidas y obtén decisiones, lista de tareas y borradores adaptados a tu estilo mediante MEMORY.md.",
    workPointBots: "Bots recomendados: Actas y seguimiento, Asistente de redacción y redes",
    workPointFeatures: "Clave: Bots persistentes con memoria y acceso móvil",
    workCtaTemplates: "Ver plantillas de Bot",
    dailyTitle: "Resumen matutino, organización de notas y estudio de 5 minutos",
    dailyDesc:
      "Útil incluso sin programar: resúmenes diarios programados, extracción de tareas desde notas y cuestionarios de repaso.",
    dailyPointBots: "Bots recomendados: Resumen matutino, Organizador de notas, Coach de estudio",
    dailyPointFeatures: "Clave: Ejecución programada automática y ajustes listos en 1 clic",
    dailyCtaTemplates: "Explorar plantillas",
    downloadLabel: "Descargar",
  },
  "pt-BR": {
    navApps: "Apps",
    navGuides: "Guias",
    navCompare: "vs T3 Code",
    navTemplates: "Modelos de Bot",
    navPrivacy: "Privacidade",
    demoTitle: "Veja o K3 Code em 24 segundos",
    demoVideoName: "Demonstração do K3 Code em 24 segundos",
    demoDesc:
      "Reproduz automaticamente em widescreen (16:9) no desktop e vertical (9:16) no celular.",
    demoDesktop: "Desktop (16:9)",
    demoMobile: "Celular (9:16)",
    useCasesTitle: "Feito para desenvolvimento e rotinas diárias",
    useCasesDesc:
      "Da engenharia paralela com vários agentes até notas diárias, escrita e estudo: comece em 30 segundos.",
    tabDev: "Desenvolvimento",
    tabWork: "Trabalho e escrita",
    tabDaily: "Dia a dia e estudo",
    devTitle: "Execute vários agentes em até 8 painéis e acesse de qualquer lugar com o K3 Connect",
    devDesc:
      "Rode Claude Code, Codex e Grok Build lado a lado com Git worktrees isolados, revisão em duas etapas, limites de gasto, acesso remoto E2E K3 Connect e External Code MCP.",
    devPointBots: "Bots recomendados: Revisor de PR, Monitor de testes, Resumo diário",
    devPointFeatures:
      "Destaques: 8 painéis divididos, K3 Connect E2E, External Code MCP e limites de gasto",
    devCtaDownload: "Baixar grátis",
    devCtaCompare: "Comparar com T3 Code",
    workTitle: "Automatize atas de reunião, e-mails e rascunhos",
    workDesc:
      "Cole anotações simples para gerar decisões, tabela de ações e mensagens no seu tom com MEMORY.md.",
    workPointBots: "Bots recomendados: Atas e follow-up, Parceiro de escrita e redes sociais",
    workPointFeatures: "Destaques: Bots persistentes com memória e acompanhamento pelo celular",
    workCtaTemplates: "Ver modelos de Bot",
    dailyTitle: "Resumo de notícias matinal, organização de notas e quiz de 5 minutos",
    dailyDesc:
      "Útil mesmo sem programar: boletins agendados pela manhã, extração de tarefas e quizzes de revisão espaçada.",
    dailyPointBots: "Bots recomendados: Resumo matinal, Organizador de notas, Coach de estudo",
    dailyPointFeatures: "Destaques: Agendamento automático e presets em 1 clique",
    dailyCtaTemplates: "Explorar modelos",
    downloadLabel: "Baixar",
  },
  fr: {
    navApps: "Apps",
    navGuides: "Guides",
    navCompare: "vs T3 Code",
    navTemplates: "Modèles Bot",
    navPrivacy: "Confidentialité",
    demoTitle: "Découvrez K3 Code en 24 secondes",
    demoVideoName: "Démo K3 Code en 24 secondes",
    demoDesc:
      "Affiche automatiquement le format large (16:9) sur ordinateur et vertical (9:16) sur mobile.",
    demoDesktop: "Ordinateur (16:9)",
    demoMobile: "Mobile (9:16)",
    useCasesTitle: "Adapté au développement comme au quotidien",
    useCasesDesc:
      "Du développement parallèle multi-agents aux notes, à la rédaction et aux révisions : démarrez en 30 secondes.",
    tabDev: "Développement",
    tabWork: "Travail et rédaction",
    tabDaily: "Quotidien et étude",
    devTitle: "Pilotez plusieurs agents dans 8 panneaux et accédez à distance via K3 Connect",
    devDesc:
      "Lancez Claude Code, Codex et Grok Build côte à côte avec des Git worktrees isolés, une revue en deux étapes, des plafonds de coût, l'accès distant E2E K3 Connect et External Code MCP.",
    devPointBots: "Bots recommandés : Relecteur PR, Veilleur de tests, Résumé dev quotidien",
    devPointFeatures:
      "Points clés : 8 panneaux, K3 Connect E2E, External Code MCP et plafonds de dépense",
    devCtaDownload: "Télécharger gratuitement",
    devCtaCompare: "Comparer avec T3 Code",
    workTitle: "Automatisez comptes rendus, e-mails et brouillons",
    workDesc:
      "Collez vos notes brutes pour obtenir décisions, actions et brouillons fidèles à votre ton grâce à MEMORY.md.",
    workPointBots: "Bots recommandés : Comptes rendus & suivi, Assistant de rédaction",
    workPointFeatures: "Points clés : Bots persistants avec mémoire et contrôle sur mobile",
    workCtaTemplates: "Voir les modèles de Bot",
    dailyTitle: "Veille matinale, tri de notes et quiz de 5 minutes",
    dailyDesc:
      "Utile même sans coder : résumés programmés le matin, extraction de tâches et quiz de révision espacée.",
    dailyPointBots: "Bots recommandés : Briefing matinal, Tri de notes, Coach d'étude",
    dailyPointFeatures: "Points clés : Exécution planifiée et préréglages en 1 clic",
    dailyCtaTemplates: "Explorer les modèles",
    downloadLabel: "Télécharger",
  },
  de: {
    navApps: "Apps",
    navGuides: "Guides",
    navCompare: "vs T3 Code",
    navTemplates: "Bot-Vorlagen",
    navPrivacy: "Datenschutz",
    demoTitle: "K3 Code in 24 Sekunden",
    demoVideoName: "K3 Code Demo in 24 Sekunden",
    demoDesc:
      "Zeigt auf dem Desktop automatisch Breitbild (16:9) und auf Smartphones Hochformat (9:16).",
    demoDesktop: "Desktop (16:9)",
    demoMobile: "Mobil (9:16)",
    useCasesTitle: "Für Entwicklung und den Alltag gebaut",
    useCasesDesc:
      "Von paralleler Multi-Agent-Entwicklung bis zu Notizen, Texten und täglichem Lernen in 30 Sekunden startklar.",
    tabDev: "Entwicklung",
    tabWork: "Arbeit & Texte",
    tabDaily: "Alltag & Lernen",
    devTitle:
      "Mehrere Coding-Agenten in bis zu 8 Panes parallel steuern & mobil per K3 Connect nutzen",
    devDesc:
      "Nutze Claude Code, Codex und Grok Build nebeneinander mit isolierten Git-Worktrees, zweistufigem Code-Review, Ausgabenlimits, E2E-Fernzugriff per K3 Connect und External Code MCP.",
    devPointBots: "Empfohlene Bots: PR-Reviewer, Test-Watcher, Täglicher Dev-Überblick",
    devPointFeatures:
      "Highlights: 8 Split-Panes, E2E K3 Connect, External Code MCP & Ausgabenlimits",
    devCtaDownload: "Kostenlos laden",
    devCtaCompare: "Mit T3 Code vergleichen",
    workTitle: "Meeting-Notizen, Follow-ups und Entwürfe automatisieren",
    workDesc:
      "Füge Stichpunkte ein und erhalte strukturierte Entscheidungen, Aufgabenlisten und Texte in deinem Stil per MEMORY.md.",
    workPointBots: "Empfohlene Bots: Meeting-Protokoll & Follow-up, Schreib- und Social-Partner",
    workPointFeatures: "Highlights: Persistente Bots mit Gedächtnis + mobile Steuerung",
    workCtaTemplates: "Bot-Vorlagen ansehen",
    dailyTitle: "Morgen-Briefings, Notizen sortieren und 5-Minuten-Lernquiz",
    dailyDesc:
      "Auch an Tagen ohne Code hilfreich: geplante Morgen-Zusammenfassungen, TODO-Extraktion und Lernquiz mit Wiederholung.",
    dailyPointBots: "Empfohlene Bots: Morgen-Briefing, Notiz-Organizer, Lerncoach",
    dailyPointFeatures: "Highlights: Geplante Automatikläufe + 1-Klick-Vorlagen",
    dailyCtaTemplates: "Alltags-Vorlagen entdecken",
    downloadLabel: "Download",
  },
  pl: {
    navApps: "Aplikacje",
    navGuides: "Poradniki",
    navCompare: "vs T3 Code",
    navTemplates: "Szablony Botów",
    navPrivacy: "Prywatność",
    demoTitle: "Poznaj K3 Code w 24 sekundy",
    demoVideoName: "Demo K3 Code w 24 sekundy",
    demoDesc:
      "Automatycznie odtwarza wersję panoramiczną (16:9) na komputerze i pionową (9:16) na telefonie.",
    demoDesktop: "Desktop (16:9)",
    demoMobile: "Mobilna (9:16)",
    useCasesTitle: "Dopasowany do kodu i codziennej pracy",
    useCasesDesc:
      "Od równoległej pracy wielu agentów po codzienne notatki, teksty i naukę: zacznij w 30 sekund.",
    tabDev: "Programowanie",
    tabWork: "Praca i teksty",
    tabDaily: "Codzienność i nauka",
    devTitle: "Uruchamiaj wielu agentów w 8 panelach i steruj zdalnie przez K3 Connect",
    devDesc:
      "Korzystaj z Claude Code, Codex i Grok Build obok siebie z izolowanymi Git worktree, dwuetapowym przeglądem kodu, limitami kosztów, szyfrowanym K3 Connect E2E oraz External Code MCP.",
    devPointBots: "Polecane boty: Recenzent PR, Monitor testów, Dzienny raport dev",
    devPointFeatures: "Funkcje: 8 paneli, K3 Connect E2E, External Code MCP i limity wydatków",
    devCtaDownload: "Pobierz za darmo",
    devCtaCompare: "Porównaj z T3 Code",
    workTitle: "Zautomatyzuj notatki ze spotkań, maile i szkice postów",
    workDesc:
      "Wklej surowe notatki, aby otrzymać decyzje, listę zadań i gotowe teksty dopasowane do Twojego stylu dzięki MEMORY.md.",
    workPointBots: "Polecane boty: Notatki i podsumowania, Asystent pisania i social media",
    workPointFeatures: "Funkcje: Trwałe boty z pamięcią oraz obsługa z telefonu",
    workCtaTemplates: "Przeglądaj szablony Botów",
    dailyTitle: "Poranne podsumowania, porządkowanie notatek i 5-minutowe quizy",
    dailyDesc:
      "Przydatny także poza kodowaniem: zaplanowane przeglądy wiadomości, wyciąganie zadań z notatek i powtórki do nauki.",
    dailyPointBots: "Polecane boty: Poranny przegląd, Organizer notatek, Trener nauki",
    dailyPointFeatures: "Funkcje: Harmonogram automatyczny i gotowe szablony 1 kliknięciem",
    dailyCtaTemplates: "Zobacz szablony codzienne",
    downloadLabel: "Pobierz",
  },
  ru: {
    navApps: "Приложения",
    navGuides: "Руководства",
    navCompare: "vs T3 Code",
    navTemplates: "Шаблоны ботов",
    navPrivacy: "Конфиденциальность",
    demoTitle: "K3 Code за 24 секунды",
    demoVideoName: "Демо K3 Code за 24 секунды",
    demoDesc:
      "Автоматически показывает широкоформатное видео (16:9) на ПК и вертикальное (9:16) на смартфоне.",
    demoDesktop: "ПК (16:9)",
    demoMobile: "Смартфон (9:16)",
    useCasesTitle: "Подходит для разработки и повседневных задач",
    useCasesDesc:
      "От параллельной разработки с несколькими агентами до заметок, текстов и ежедневного обучения за 30 секунд.",
    tabDev: "Разработка",
    tabWork: "Работа и тексты",
    tabDaily: "Быт и обучение",
    devTitle: "Запускайте нескольких агентов в 8 панелях и управляйте с телефона через K3 Connect",
    devDesc:
      "Работайте с Claude Code, Codex и Grok Build на одном экране с изолированными Git worktree, двухэтапным код-ревью, лимитами расходов, E2E-доступом K3 Connect и External Code MCP.",
    devPointBots: "Рекомендуемые боты: PR-ревьюер, Монитор тестов, Ежедневный дайджест",
    devPointFeatures: "Главное: до 8 панелей, K3 Connect E2E, External Code MCP и лимиты бюджета",
    devCtaDownload: "Скачать бесплатно",
    devCtaCompare: "Сравнить с T3 Code",
    workTitle: "Автоматизируйте итоги встреч, письма и черновики постов",
    workDesc:
      "Вставьте черновые заметки и получите список решений, задач и тексты в вашем стиле благодаря MEMORY.md.",
    workPointBots: "Рекомендуемые боты: Итоги встреч и письма, Помощник по текстам",
    workPointFeatures: "Главное: постоянные боты с памятью и управление со смартфона",
    workCtaTemplates: "Смотреть шаблоны ботов",
    dailyTitle: "Утренние дайджесты, разбор заметок и 5-минутные квизы",
    dailyDesc:
      "Полезен даже без кода: утренние сводки по расписанию, извлечение задач из заметок и интервальные викторины.",
    dailyPointBots: "Рекомендуемые боты: Утренний дайджест, Разбор заметок, Тренер обучения",
    dailyPointFeatures: "Главное: запуск по расписанию и готовые пресеты в 1 клик",
    dailyCtaTemplates: "Повседневные шаблоны",
    downloadLabel: "Скачать",
  },
};

export const sectionsFor = (locale: Locale): HomeSectionsCopy => SECTIONS[locale];
