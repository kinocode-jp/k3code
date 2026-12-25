import type { Messages } from "./en";

export const ptBR: Messages = {
  layout: {
    defaultTitle: "K3 Code",
    defaultDescription:
      "K3 Code é um workspace open-source para agentes de programação mantido pela Kinocode, com até 8 painéis divididos, Bots persistentes e externos, acesso remoto E2E K3 Connect e K3 Agent integrado.",
    socialImageAlt:
      "K3 Code: workspace open-source para agentes de programação com Bots, painéis divididos e acesso remoto E2E.",
    homeLabel: "Início do K3 Code",
    navFeatures: "Recursos",
    navMigration: "Migração T3",
    navSecurity: "Segurança",
    download: "Download",
    starsLabel: "Dar estrela ao K3 Code no GitHub ({stars} estrelas)",
    githubStars: "GitHub · {stars}",
    githubLabel: "GitHub",
    language: "Idioma",
    mitLicensed: "Licença MIT",
    basedOnT3: "Fork do T3 Code (MIT) · Mantido pela Kinocode · Sem afiliação com a T3 Tools Inc.",
    upstreamLink: "T3 Code original",
    shareOnX: "Compartilhar no X",
    shareText:
      "K3 Code: workspace open-source com 8 painéis divididos, Bots persistentes, bots externos e acesso remoto E2E.",
    keywords:
      "K3 Code, fork T3 Code, interface agentes IA, Claude Code GUI, Codex GUI, painéis divididos, Bots IA, MIT",
  },
  home: {
    title: "K3 Code | Workspace multiagente open-source com Bots e painéis",
    description:
      "Workspace open-source com até 8 painéis divididos, Bots persistentes e externos, acesso remoto E2E K3 Connect, K3 Agent integrado, External Code MCP e limites de gasto.",
    forkBadge: "Open Source MIT · Grátis · Desktop, Mobile e Web",
    heroTitle: ["Execute vários agentes", "e Bots persistentes", "em um só workspace rápido."],
    heroSub:
      "K3 Code é um workspace open-source desenvolvido pela Kinocode. Combine até 8 painéis divididos, Bots persistentes e bots externos, acesso remoto E2E com K3 Connect e K3 Agent integrado.",
    downloadForMac: "Baixar para macOS",
    downloadForWindows: "Baixar para Windows",
    downloadForLinux: "Baixar para Linux",
    downloadForAndroid: "Baixar para Android",
    downloadDefault: "Baixar K3 Code",
    otherPlatforms: "Todas as plataformas",
    sourceLink: "Ver código no GitHub",
    forkNotice:
      "K3 Code é um fork independente sob licença MIT do {t3}, mantido pela Kinocode (sem vínculo com a T3 Tools Inc.).",
    screenshotAlt: "K3 Code executando vários agentes de código em uma interface rápida",

    exclusiveEyebrow: "Recursos principais",
    exclusiveTitle: "Do código em paralelo ao acesso remoto, tudo em uma só janela.",
    exclusiveSub:
      "Até 8 painéis divididos, Bots persistentes com memória e automação, K3 Connect com criptografia E2E, External Code MCP e limites de gasto já integrados.",

    panesBadge: "Desktop e Web",
    panesTitle: "Workspace com múltiplos painéis",
    panesBody:
      "Execute vários agentes, Bots, diffs e terminais lado a lado sem trocar de aba. Divida até 8 painéis na horizontal e vertical.",
    panesPoints: [
      "Até 8 painéis aninhados na horizontal e vertical",
      "Arraste e solte para dividir ou redimensionar; Alt+clique na barra lateral",
      "Foco, atalhos, terminal e preview independentes por painel",
    ],
    panesVisualActive: "Ativo",
    panesVisualBot: "Bot",
    panesVisualDiff: "Diff e Terminal",

    botsBadge: "Desktop, Web e Mobile",
    botsTitle: "Bots persistentes com memória",
    botsBody:
      "Crie agentes dedicados com papel, pasta própria e memória contínua. Agende execuções ou acione via Webhooks: inclusive pelo celular.",
    botsPoints: [
      "SOUL.md e MEMORY.md por Bot com restauração de 20 versões",
      "Modelos prontos (revisor de PR, relatório diário), agendamentos e Webhooks",
      "Crie, configure e controle notificações por Bot no desktop e mobile",
    ],
    botsVisualMemory: "Memória",
    botsVisualHistory: "20 versões salvas",
    botsVisualSchedule: "A cada 4h · Webhook",

    connectBadge: "Desktop, Web e Mobile",
    connectTitle: "K3 Connect: acesso remoto E2E e /mcp público",
    connectBody:
      "Acesse seu PC ou VPS pelo celular ou navegador com segurança. Escolha Kinocode Cloud (login rápido) ou auto-hospede o k3-relay sem conta: conversas, código, notificações e links de convidado continuam criptografados de ponta a ponta.",
    connectPoints: [
      "Dois modos equivalentes: Kinocode Cloud (login em 1 clique) ou k3-relay próprio (sem conta)",
      "Cadastro headless de VPS (k3 connect --for <accountId>) com código de 8 dígitos e zero credenciais no servidor",
      "Notificações E2E ao vivo no celular, compartilhamento E2E com convidados, Webhook opcional e /mcp OAuth 2.1 (desligado por padrão, zero logs)",
    ],
    connectVisualTitle: "K3 Connect",
    connectVisualE2E: "Criptografia E2E · Zero dados pessoais",
    connectVisualCloudTitle: "Kinocode Cloud",
    connectVisualCloudDesc: "Entre para conectar PC, celular e VPS",
    connectVisualSelfHostTitle: "Auto-hospedado (k3-relay)",
    connectVisualSelfHostDesc: "Sua própria URL de relay · Sem conta",
    connectVisualTags: [
      "k3 connect --for",
      "Atividade ao vivo",
      "Convidados E2E",
      "/mcp (OAuth 2.1)",
    ],

    mcpBadge: "Agentes externos e limites",
    mcpTitle: "External Code MCP, limites de gasto e revisão em 2 etapas",
    mcpBody:
      "Permita que Gemini Web, ChatGPT ou agentes CLI leiam, pesquisem e editem projetos via OAuth 2.1 com rollback automático, protegendo orçamento e qualidade com tetos de gasto, modelo auxiliar e revisão verificada.",
    mcpPoints: [
      "External Code MCP (ext_*) e stdio MCP Hub local com 4 perfis (Off / Read-only / Standard / Power), patches com rollback e pausa imediata de escrita",
      "Limites de gasto por sessão, dia e mês (+25% extensível), modelo auxiliar leve e fallback manual ou automático de provedores",
      "Revisão adversarial em 2 etapas (t3_code_review), reversão por hunk, mapa de símbolos, bloco compartilhado e MCP de merge de worktree",
    ],
    mcpVisualTitle: "External Code MCP e proteções",
    mcpVisualProfile: "Perfil: Standard (Rollback automático)",
    mcpVisualCap: "Limite: $25/dia · Modelo auxiliar ativo",
    mcpVisualGuard: "Pausa rápida de escrita · Ocultação de segredos",

    migrationEyebrow: "Troca sem atrito",
    migrationTitle: "Migre do T3 Code com um único botão.",
    migrationBody:
      "Já usa o T3 Code? O K3 Code armazena dados em ~/.k3code e nunca escreve em ~/.t3. Importe configurações, provedores, histórico e logins em um clique.",
    migrationPoints: [
      "Importação somente leitura: ~/.t3 permanece intocado",
      "Backups automáticos .before-import antes de substituir dados",
      "Threads ativas e tarefas agendadas chegam pausadas para evitar duplicidade",
      "Disponível na primeira abertura ou em Configurações → Geral",
    ],
    migrationCardTitle: "Importar do T3 Code",
    migrationCardBadge: "Somente leitura · ~/.t3 intacto",
    migrationItems: [
      { label: "Configurações e atalhos", detail: "Tema, preferências e teclas" },
      { label: "Provedores", detail: "Agentes configurados e padrões" },
      { label: "Sessões e histórico", detail: "Todas as threads e anexos" },
      { label: "Logins do navegador interno", detail: "Perfis importados (Windows)" },
    ],
    migrationCardButton: "Importar do T3 Code",

    securityEyebrow: "Limpo e auditável",
    securityTitle: "Completamente limpo, do código à execução.",
    securityBody:
      "Sem telemetria oculta, sem revenda de tokens e sem caixas-pretas. Todo o código do K3 Code é aberto (MIT) e auditável frente ao T3 Code.",
    securityPillars: [
      {
        title: "100% Open Source (MIT)",
        body: "Todo o código está público no GitHub para auditar cada commit frente ao upstream.",
      },
      {
        title: "Zero telemetria e adware",
        body: "Execução local limpa, sem rastreamento oculto ou envio indevido de dados.",
      },
      {
        title: "Dados isolados (~/.k3code)",
        body: "Totalmente separado de ~/.t3, preservando seu ambiente e credenciais existentes.",
      },
      {
        title: "Criptografia E2E e proteção de escrita",
        body: "Conversas, ações e notificações do K3 Connect são criptografadas de ponta a ponta, e o MCP externo fica desativado por padrão com perfis e pausa imediata.",
      },
    ],

    harnessTitle: "Traga sua própria assinatura",
    harnessBody:
      "O K3 Code não revende tokens. Conecte Claude Code, Codex, Antigravity, OpenCode, Grok Build, Kiro, Pi, Muse Code, fx, APIs compatíveis com OpenAI ou qualquer agente ACP.",
    googleSignIn: "Entrar com Google",
    harnessPoints: [
      "Sem revenda de tokens nem limites artificiais",
      "Limites de gasto por sessão, dia e mês + modelo auxiliar leve",
      "Troque de modelo no meio da thread com fallback manual/automático e ACP",
    ],

    gitVisualLabel: "Ilustração do fluxo Git do K3 Code: revisar diff, commitar e abrir PR.",
    prReady: "Pronto",
    prCommits: "3 commits",
    viewDiff: "Ver diff",
    openPullRequest: "Abrir pull request",
    commitPush: "Commit e push",
    gitTitle: "Worktrees isolados e PR em um clique.",
    gitBody:
      "Cada thread roda em seu próprio Git worktree sem conflitos. Revise diffs inline, volte a checkpoints e faça commit, push e merge pela interface.",
    gitPoints: [
      "Worktrees por thread e MCP de merge de sub-worktrees para trabalho paralelo",
      "Revisão adversarial em 2 etapas (t3_code_review) e reversão por hunk",
      "Conclusão automática de threads ao mesclar ou fechar PRs",
      "Bloco compartilhado, projetos multi-repo e autenticação GitHub existente",
    ],

    openTitle: "Código transparente. Compile ou faça fork.",
    openPoints: [
      {
        lead: "Audite cada alteração.",
        rest: "Compare o K3 Code diretamente com o T3 Code no GitHub.",
      },
      {
        lead: "Japonês principal e multilíngue.",
        rest: "Alterne entre mais de 10 idiomas quando quiser.",
      },
      { lead: "Compile do código-fonte.", rest: "Clone o repositório e adapte ao seu fluxo." },
    ],
    stars: "{stars} estrelas",
    forkOnGithub: "Ver no GitHub",
    browseUpstream: "T3 Code original",

    faqEyebrow: "FAQ",
    faqTitle: "Perguntas frequentes",
    faqItems: [
      {
        q: "Qual a diferença entre o K3 Code e o T3 Code?",
        a: "O K3 Code acompanha o T3 Code mais recente (MIT) e adiciona até 8 painéis divididos, Bots persistentes com SOUL.md/MEMORY.md (20 versões) e migração em 1 clique do T3 Code.",
      },
      {
        q: "Importar do T3 Code altera minha instalação atual do T3 Code?",
        a: "Não. O K3 Code salva dados em ~/.k3code e lê ~/.t3 em modo somente leitura, permitindo convivência segura.",
      },
      {
        q: "O K3 Code é limpo em termos de segurança?",
        a: "Sim. 100% open source MIT no GitHub, sem telemetria oculta e sem revenda de tokens.",
      },
      {
        q: "Posso auto-hospedar o K3 Connect sem conta da Kinocode?",
        a: "Sim. O K3 Connect oferece Kinocode Cloud ou k3-relay próprio (Docker) sem exigir conta. Ações, chats, código, notificações e links de convidado seguem criptografados de ponta a ponta.",
      },
      {
        q: "Como o K3 Code protege o acesso MCP externo e os gastos de IA?",
        a: "O endpoint /mcp público vem desligado por padrão, sem logs no relay e com OAuth 2.1. Nas configurações você escolhe entre 4 perfis, restringe projetos/servidores stdio, pausa escritas em 1 clique e define tetos de gasto.",
      },
      {
        q: "O K3 Code é gratuito?",
        a: "Sim, totalmente gratuito sob licença MIT. Basta conectar suas assinaturas atuais de Claude Code, Codex, OpenCode, Grok Build ou Antigravity.",
      },
    ],

    ctaTitle: "Construa mais rápido com todos os agentes em um só lugar.",
    ctaSub:
      "Baixe o K3 Code grátis e comece a usar painéis divididos, Bots persistentes e acesso remoto E2E.",
  },
  download: {
    title: "Baixar K3 Code (macOS, Windows, Linux) | K3 Code",
    description:
      "Baixe o K3 Code diretamente para macOS, Windows ou Linux. Workspace open-source sob licença MIT.",
    breadcrumb: "Download",
    heading: "Baixar K3 Code",
    channelLabel: "Canal de lançamento",
    stable: "Estável",
    nightly: "Nightly",
    intelNote: "Usando um Mac Intel? {link}.",
    intelLink: "Baixe a versão x64",
    armNote: "Em ARM? Baixe o {deb} ou {appimage} arm64.",
    linuxNote: "Execute o AppImage diretamente para atualizar pelo aplicativo.",
    sourceTitle: "Compilar do código-fonte",
    sourceNote: "Você também pode inspecionar e compilar o K3 Code direto do GitHub:",
    migrationHint:
      'Já usa o T3 Code? Abra o K3 Code e clique em "Importar do T3 Code" para migrar tudo sem tocar em ~/.t3.',
    allBuilds: "Todas as compilações estão na {link}",
    releasesPage: "página de GitHub Releases",
    builtAgo: "Compilado {age}",
    releasesFallback: "GitHub Releases",
  },
};
