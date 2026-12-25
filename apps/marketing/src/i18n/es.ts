import type { Messages } from "./en";

export const es: Messages = {
  layout: {
    defaultTitle: "K3 Code",
    defaultDescription:
      "K3 Code es un espacio de trabajo open-source para agentes de programación creado por Kinocode, con hasta 8 paneles divididos, Bots persistentes y externos, acceso remoto E2E K3 Connect y K3 Agent integrado.",
    socialImageAlt:
      "K3 Code: espacio de trabajo open-source para agentes de programación con Bots, paneles divididos y acceso remoto E2E.",
    homeLabel: "Inicio de K3 Code",
    navFeatures: "Funciones",
    navMigration: "Migración T3",
    navSecurity: "Seguridad",
    download: "Descargar",
    starsLabel: "Dar estrella a K3 Code en GitHub ({stars} estrellas)",
    githubStars: "GitHub · {stars}",
    githubLabel: "GitHub",
    language: "Idioma",
    mitLicensed: "Licencia MIT",
    basedOnT3: "Fork de T3 Code (MIT) · Mantenido por Kinocode · Sin afiliación con T3 Tools Inc.",
    upstreamLink: "T3 Code original",
    shareOnX: "Compartir en X",
    shareText:
      "K3 Code: espacio de trabajo open-source con 8 paneles divididos, Bots persistentes, bots externos y acceso remoto E2E.",
    keywords:
      "K3 Code, fork T3 Code, interfaz agentes IA, Claude Code GUI, Codex GUI, paneles divididos, Bots IA, MIT",
  },
  home: {
    title: "K3 Code | Espacio de trabajo multiagente open-source con Bots y paneles",
    description:
      "Espacio de trabajo open-source con hasta 8 paneles divididos, Bots persistentes y externos, acceso remoto E2E K3 Connect, K3 Agent integrado, External Code MCP y límites de gasto.",
    forkBadge: "Open Source MIT · Gratis · Desktop, Mobile y Web",
    heroTitle: ["Ejecuta todos tus agentes", "y Bots persistentes", "en un solo espacio rápido."],
    heroSub:
      "K3 Code es un espacio de trabajo open-source creado por Kinocode. Reúne hasta 8 paneles divididos, Bots persistentes y bots externos, acceso remoto E2E con K3 Connect y K3 Agent integrado.",
    downloadForMac: "Descargar para macOS",
    downloadForWindows: "Descargar para Windows",
    downloadForLinux: "Descargar para Linux",
    downloadForAndroid: "Descargar para Android",
    downloadDefault: "Descargar K3 Code",
    otherPlatforms: "Todas las plataformas",
    sourceLink: "Ver código en GitHub",
    forkNotice:
      "K3 Code es un fork independiente con licencia MIT de {t3}, mantenido por Kinocode (sin afiliación con T3 Tools Inc.).",
    screenshotAlt:
      "K3 Code ejecutando múltiples agentes de programación en una sola interfaz rápida",

    exclusiveEyebrow: "Funciones principales",
    exclusiveTitle: "Del desarrollo en paralelo al acceso remoto, todo en una ventana.",
    exclusiveSub:
      "Incluye de serie hasta 8 paneles divididos, Bots con memoria y automatización, K3 Connect cifrado E2E, External Code MCP y límites de gasto.",

    panesBadge: "Escritorio y Web",
    panesTitle: "Espacio de trabajo multipanel",
    panesBody:
      "Ejecuta varios agentes, Bots, diffs y terminales lado a lado sin cambiar de pestaña. Divide horizontal y verticalmente hasta 8 paneles.",
    panesPoints: [
      "Hasta 8 paneles anidados en horizontal y vertical",
      "Arrastra y suelta para dividir o intercambiar; Alt+clic desde la barra lateral",
      "Foco, atajos, terminal y vista previa independientes por panel",
    ],
    panesVisualActive: "Activo",
    panesVisualBot: "Bot",
    panesVisualDiff: "Diff y Terminal",

    botsBadge: "Escritorio, Web y Móvil",
    botsTitle: "Bots persistentes con memoria",
    botsBody:
      "Crea agentes dedicados con rol, carpeta propia y memoria a largo plazo. Prográmalos con horarios o Webhooks y gestiónalos también desde el móvil.",
    botsPoints: [
      "SOUL.md y MEMORY.md por Bot con restauración de hasta 20 versiones",
      "Plantillas listas (revisor de PR, reporte diario), horarios y Webhooks",
      "Gestión y notificaciones por Bot en escritorio y móvil",
    ],
    botsVisualMemory: "Memoria",
    botsVisualHistory: "20 versiones guardadas",
    botsVisualSchedule: "Cada 4 h · Webhook",

    connectBadge: "Escritorio, Web y Móvil",
    connectTitle: "K3 Connect: acceso remoto E2E y /mcp público",
    connectBody:
      "Conecta con tu PC o VPS desde el móvil o navegador. Elige Kinocode Cloud (inicio rápido) o autohospeda k3-relay sin cuenta: chats, código, notificaciones y enlaces de invitado siguen cifrados de extremo a extremo.",
    connectPoints: [
      "Dos modos equivalentes: Kinocode Cloud (1 clic) o k3-relay propio (sin cuenta requerida)",
      "Registro desatendido en VPS (k3 connect --for <accountId>) con código de 8 caracteres y cero credenciales en el servidor",
      "Notificaciones E2E de actividad en vivo, enlaces E2E para invitados, Webhook opcional e ingreso OAuth 2.1 /mcp (apagado por defecto, cero registros)",
    ],
    connectVisualTitle: "K3 Connect",
    connectVisualE2E: "Cifrado E2E · Sin datos personales",
    connectVisualCloudTitle: "Kinocode Cloud",
    connectVisualCloudDesc: "Inicia sesión para vincular PC, móvil y VPS",
    connectVisualSelfHostTitle: "Autohospedado (k3-relay)",
    connectVisualSelfHostDesc: "Tu propia URL de relay · Sin cuenta",
    connectVisualTags: [
      "k3 connect --for",
      "Actividad en vivo",
      "Invitados E2E",
      "/mcp (OAuth 2.1)",
    ],

    mcpBadge: "Agentes externos y control de gasto",
    mcpTitle: "External Code MCP, límites de gasto y revisión en 2 etapas",
    mcpBody:
      "Permite que Gemini Web, ChatGPT o agentes CLI lean, busquen y editen proyectos vía OAuth 2.1 con reversión automática, mientras proteges presupuesto y calidad con topes de gasto, modelo auxiliar y revisión verificada.",
    mcpPoints: [
      "External Code MCP (ext_*) y stdio MCP Hub local con 4 perfiles (Off / Read-only / Standard / Power), parches con rollback y pausa instantánea de escritura",
      "Límites de gasto por sesión, día y mes (+25 % extensible), modelo auxiliar ligero y respaldo manual o automático entre proveedores",
      "Revisión adversarial en 2 etapas (t3_code_review), reversión por hunk, mapas de símbolos, bloc compartido y MCP de fusión de worktrees",
    ],
    mcpVisualTitle: "External Code MCP y protecciones",
    mcpVisualProfile: "Perfil: Standard (Auto-rollback)",
    mcpVisualCap: "Límite: $25/día · Modelo auxiliar activo",
    mcpVisualGuard: "Pausa de escritura instantánea · Redacción de secretos",

    migrationEyebrow: "Cambio sin fricción",
    migrationTitle: "Migra desde T3 Code con un solo botón.",
    migrationBody:
      "¿Ya usas T3 Code? K3 Code guarda sus datos en ~/.k3code y nunca escribe en ~/.t3. Importa ajustes, proveedores, historial y sesiones del navegador en un clic.",
    migrationPoints: [
      "Importación de solo lectura: ~/.t3 nunca se modifica y ambas apps conviven",
      "Copias de seguridad .before-import automáticas antes de reemplazar datos",
      "Hilos activos y tareas programadas se importan pausados para evitar duplicados",
      "Disponible al iniciar por primera vez o en Ajustes → General",
    ],
    migrationCardTitle: "Importar desde T3 Code",
    migrationCardBadge: "Solo lectura · ~/.t3 intacto",
    migrationItems: [
      { label: "Ajustes y atajos de teclado", detail: "Tema, preferencias y teclas" },
      { label: "Proveedores", detail: "Agentes configurados y valores por defecto" },
      { label: "Sesiones e historial", detail: "Todos los hilos y adjuntos" },
      { label: "Sesiones del navegador interno", detail: "Perfiles importados (Windows)" },
    ],
    migrationCardButton: "Importar desde T3 Code",

    securityEyebrow: "Limpio y verificable",
    securityTitle: "Completamente limpio, del código fuente a la ejecución.",
    securityBody:
      "Sin telemetría oculta, sin reventa de tokens y sin cajas negras. Todo K3 Code es código abierto MIT auditable directamente frente a T3 Code.",
    securityPillars: [
      {
        title: "100% Código abierto (MIT)",
        body: "Todo el código es público en GitHub. Verifica cada cambio frente al T3 Code original.",
      },
      {
        title: "Cero telemetría ni adware",
        body: "Ejecución local sin rastreo oculto ni comunicaciones no autorizadas.",
      },
      {
        title: "Datos aislados (~/.k3code)",
        body: "Totalmente separado de ~/.t3 para no alterar tu instalación ni tus credenciales.",
      },
      {
        title: "Cifrado E2E y protección de escritura",
        body: "Las conversaciones, acciones y notificaciones de K3 Connect viajan cifradas de extremo a extremo, y el MCP externo viene desactivado por defecto con perfiles y pausa instantánea.",
      },
    ],

    harnessTitle: "Trae tu propia suscripción",
    harnessBody:
      "K3 Code no revende tokens. Conecta Claude Code, Codex, Antigravity, OpenCode, Grok Build, Kiro, Pi, Muse Code, fx, APIs compatibles con OpenAI o cualquier agente ACP con tus cuentas actuales.",
    googleSignIn: "Iniciar sesión con Google",
    harnessPoints: [
      "Sin recargos ni límites artificiales",
      "Límites de gasto por sesión, día y mes + modelo auxiliar ligero",
      "Cambia de modelo a mitad de hilo con respaldo manual/automático y ACP",
    ],

    gitVisualLabel: "Ilustración del flujo Git de K3 Code: revisar diff, confirmar y crear PR.",
    prReady: "Listo",
    prCommits: "3 commits",
    viewDiff: "Ver diff",
    openPullRequest: "Abrir pull request",
    commitPush: "Commit y push",
    gitTitle: "Worktrees aislados y PRs en un clic.",
    gitBody:
      "Cada hilo trabaja en su propio worktree de Git sin colisiones. Revisa diffs en línea, vuelve a puntos de control y crea o fusiona PRs desde la interfaz.",
    gitPoints: [
      "Worktrees por hilo y MCP de fusión de sub-worktrees para paralelo seguro",
      "Revisión adversarial en 2 etapas (t3_code_review) y reversión por hunk",
      "Cierre automático de hilos al fusionar o cerrar PRs",
      "Bloc compartido entre hilos, multi-repo y tu autenticación de GitHub",
    ],

    openTitle: "Código transparente. Compila o haz fork tú mismo.",
    openPoints: [
      { lead: "Audita cada cambio.", rest: "Compara K3 Code con T3 Code directamente en GitHub." },
      {
        lead: "Japonés principal y multilingüe.",
        rest: "Disponible en más de 10 idiomas en cualquier momento.",
      },
      {
        lead: "Compila desde el código fuente.",
        rest: "Clona el repositorio y adáptalo a tu flujo.",
      },
    ],
    stars: "{stars} estrellas",
    forkOnGithub: "Ver en GitHub",
    browseUpstream: "T3 Code original",

    faqEyebrow: "Preguntas frecuentes",
    faqTitle: "Preguntas frecuentes",
    faqItems: [
      {
        q: "¿En qué se diferencia K3 Code de T3 Code?",
        a: "K3 Code sigue las últimas versiones de T3 Code (MIT) y añade espacios divididos hasta 8 paneles, Bots persistentes con SOUL.md/MEMORY.md (20 versiones) y migración en 1 clic desde T3 Code.",
      },
      {
        q: "¿Importar desde T3 Code modifica mi instalación actual de T3 Code?",
        a: "No. K3 Code guarda sus datos en ~/.k3code y lee ~/.t3 en modo solo lectura, por lo que ambas apps conviven sin problemas.",
      },
      {
        q: "¿Es seguro y limpio desde el punto de vista de la seguridad?",
        a: "Sí. Es 100% código abierto MIT en GitHub, sin telemetría oculta ni reventa de tokens, auditable directamente frente a T3 Code.",
      },
      {
        q: "¿Puedo autohospedar K3 Connect sin una cuenta de Kinocode?",
        a: "Sí. K3 Connect ofrece dos opciones equivalentes: Kinocode Cloud o k3-relay propio (Docker) sin cuenta requerida. Las acciones, chats, código, notificaciones y enlaces de invitado siguen cifrados E2E.",
      },
      {
        q: "¿Cómo mantiene K3 Code seguros el MCP externo y el gasto en IA?",
        a: "El punto /mcp público viene apagado por defecto, sin registros y con OAuth 2.1. Puedes elegir perfiles Off / Read-only / Standard / Power, restringir proyectos o servidores stdio, pausar escrituras en 1 clic y fijar límites de gasto.",
      },
      {
        q: "¿K3 Code es gratuito?",
        a: "Sí, totalmente gratuito bajo licencia MIT. Conectas tus propias suscripciones de Claude Code, Codex, OpenCode, Grok Build o Antigravity.",
      },
    ],

    ctaTitle: "Desarrolla más rápido con todos tus agentes unidos.",
    ctaSub:
      "Descarga K3 Code gratis y empieza a usar paneles divididos, Bots persistentes y acceso remoto E2E.",
  },
  download: {
    title: "Descargar K3 Code (macOS, Windows, Linux) | K3 Code",
    description:
      "Descarga K3 Code directamente para macOS, Windows o Linux. Espacio de trabajo open-source bajo licencia MIT.",
    breadcrumb: "Descargar",
    heading: "Descargar K3 Code",
    channelLabel: "Canal de lanzamiento",
    stable: "Estable",
    nightly: "Nightly",
    intelNote: "¿En un Mac con Intel? {link}.",
    intelLink: "Descarga la versión x64",
    armNote: "¿En ARM? Descarga el {deb} o {appimage} arm64.",
    linuxNote: "Ejecuta el archivo AppImage directamente para actualizar desde la aplicación.",
    sourceTitle: "Compilar desde el código fuente",
    sourceNote: "También puedes revisar el código y compilar K3 Code desde GitHub:",
    migrationHint:
      "¿Ya usas T3 Code? Abre K3 Code y pulsa «Importar desde T3 Code» para migrar tus ajustes sin tocar ~/.t3.",
    allBuilds: "Todas las compilaciones están en la {link}",
    releasesPage: "página de GitHub Releases",
    builtAgo: "Compilado {age}",
    releasesFallback: "GitHub Releases",
  },
};
