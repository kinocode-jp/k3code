const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/gu,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!,
  );

export type McpHtmlLocale =
  | "en"
  | "ja"
  | "zh"
  | "ko"
  | "de"
  | "es"
  | "fr"
  | "pt-BR"
  | "ru"
  | "sv"
  | "pl";

interface McpHtmlCopy {
  readonly htmlLang: string;
  readonly errorTitle: string;
  readonly errorHeading: string;
  readonly errorCloseHint: string;
  readonly consentTitle: (clientName: string) => string;
  readonly consentHeading: (clientName: string) => string;
  readonly consentIntro: string;
  readonly clientLabel: string;
  readonly returnsTokenToLabel: string;
  readonly accessLevelLabel: string;
  readonly approvalCodeLabel: string;
  readonly approvalCodePlaceholder: string;
  readonly approvalCodeHint: string;
  readonly deny: string;
  readonly approve: string;
  readonly accessLabels: Readonly<Record<string, string>>;
  readonly errors: Readonly<Record<string, string>>;
}

const EN_COPY: McpHtmlCopy = {
  htmlLang: "en",
  errorTitle: "Sign-in failed",
  errorHeading: "This sign-in cannot continue",
  errorCloseHint: "Close this page and start the sign-in again from your agent.",
  consentTitle: (clientName) => `Connect ${clientName} to K3 Code`,
  consentHeading: (clientName) => `Allow ${clientName}?`,
  consentIntro:
    "An external AI client wants to connect to this K3 Code environment via K3 Connect.",
  clientLabel: "Client",
  returnsTokenToLabel: "Returns token to",
  accessLevelLabel: "Access level",
  approvalCodeLabel: "One-time approval code",
  approvalCodePlaceholder: "Paste code from K3 Code",
  approvalCodeHint:
    "Generate a code in K3 Code (Settings → Tools & automation → MCP → MCP & integrations, or Use in another app → Get code). An app approval code applies its own access level.",
  deny: "Deny",
  approve: "Approve",
  accessLabels: {
    "full-access": "Full access",
    auto: "Auto",
    "auto-accept-edits": "Auto accept edits",
    "approval-required": "Approval required",
    "read-only": "Read only",
  },
  errors: {},
};

const COPY: Readonly<Record<McpHtmlLocale, McpHtmlCopy>> = {
  en: EN_COPY,
  ja: {
    htmlLang: "ja",
    errorTitle: "サインインに失敗しました",
    errorHeading: "このサインインは続行できません",
    errorCloseHint: "このページを閉じて、アプリ側からサインインをやり直してください。",
    consentTitle: (clientName) => `${clientName} を K3 Code に接続`,
    consentHeading: (clientName) => `${clientName} を許可しますか？`,
    consentIntro:
      "外部の AI クライアントが K3 Connect 経由でこの K3 Code 環境への接続を求めています。",
    clientLabel: "クライアント",
    returnsTokenToLabel: "トークンの送信先",
    accessLevelLabel: "アクセスレベル",
    approvalCodeLabel: "ワンタイム承認コード",
    approvalCodePlaceholder: "K3 Code のコードを貼り付け",
    approvalCodeHint:
      "K3 Code でコードを発行してください（設定 → アクセス → 外部 MCP、または 別のアプリで使う → コードを取得）。アプリ承認コードには発行時のアクセスレベルが適用されます。",
    deny: "拒否",
    approve: "許可",
    accessLabels: {
      "full-access": "フルアクセス",
      auto: "自動",
      "auto-accept-edits": "編集を自動承認",
      "approval-required": "承認が必要",
      "read-only": "読み取り専用",
    },
    errors: {
      "Enter an approval code from K3 Code.": "K3 Code の承認コードを入力してください。",
      "This sign-in link names an unknown app. Start the sign-in again from it.":
        "このサインインリンクには不明なアプリが指定されています。アプリからもう一度やり直してください。",
      "This sign-in link sends you to an address the app did not register.":
        "このサインインリンクのリダイレクト先が登録されたアドレスと一致しません。",
      "Linking needs a plain pairing code, not an app approval code.":
        "環境のリンクにはアプリ承認コードではなく通常のペアリングコードが必要です。",
      "The code could not be checked. Try again.":
        "コードを確認できませんでした。もう一度お試しください。",
      "Your session cannot approve this request. Enter a pairing code instead.":
        "現在のセッションではこのリクエストを承認できません。代わりにペアリングコードを入力してください。",
      "That pairing code cannot grant this access. It has not been used, so choose an access level it grants, or create a code with the standard scopes.":
        "そのペアリングコードではこのアクセスレベルを許可できません。コードは消費されていないため、許可可能なアクセスレベルを選ぶか標準スコープのコードを発行してください。",
      "That is not a one-time pairing code.": "ワンタイムのペアリングコードではありません。",
      "That pairing code is unknown, expired, or already used.":
        "そのペアリングコードは無効、期限切れ、または使用済みです。",
    },
  },
  zh: {
    htmlLang: "zh",
    errorTitle: "登录失败",
    errorHeading: "无法继续此次登录",
    errorCloseHint: "请关闭此页面，并从你的应用中重新开始登录。",
    consentTitle: (clientName) => `将 ${clientName} 连接到 K3 Code`,
    consentHeading: (clientName) => `允许 ${clientName}？`,
    consentIntro: "外部 AI 客户端请求通过 K3 Connect 连接到此 K3 Code 环境。",
    clientLabel: "客户端",
    returnsTokenToLabel: "令牌返回至",
    accessLevelLabel: "访问级别",
    approvalCodeLabel: "一次性授权码",
    approvalCodePlaceholder: "粘贴来自 K3 Code 的代码",
    approvalCodeHint:
      "请在 K3 Code 中生成代码（在其他应用中使用 → 获取代码，或 设置 → 共享与访问）。",
    deny: "拒绝",
    approve: "允许",
    accessLabels: {
      "full-access": "完全访问",
      auto: "自动",
      "auto-accept-edits": "自动接受编辑",
      "approval-required": "需要批准",
      "read-only": "只读",
    },
    errors: {
      "Enter an approval code from K3 Code.": "请输入来自 K3 Code 的授权码。",
      "This sign-in link names an unknown app. Start the sign-in again from it.":
        "此登录链接包含未知应用，请从原应用重新发起登录。",
      "This sign-in link sends you to an address the app did not register.":
        "此登录链接跳转至未在该应用注册的地址。",
      "The code could not be checked. Try again.": "无法验证授权码，请重试。",
      "That is not a one-time pairing code.": "这不是一次性配对码。",
      "That pairing code is unknown, expired, or already used.": "该配对码无效、已过期或已被使用。",
    },
  },
  ko: {
    htmlLang: "ko",
    errorTitle: "로그인 실패",
    errorHeading: "로그인을 계속할 수 없습니다",
    errorCloseHint: "이 페이지를 닫고 앱에서 로그인을 다시 시작하세요.",
    consentTitle: (clientName) => `${clientName}을(를) K3 Code에 연결`,
    consentHeading: (clientName) => `${clientName}을(를) 허용하시겠습니까?`,
    consentIntro: "외부 AI 클라이언트가 K3 Connect를 통해 이 K3 Code 환경에 연결하려고 합니다.",
    clientLabel: "클라이언트",
    returnsTokenToLabel: "토큰 반환 대상",
    accessLevelLabel: "액세스 수준",
    approvalCodeLabel: "일회용 승인 코드",
    approvalCodePlaceholder: "K3 Code에서 받은 코드 붙여넣기",
    approvalCodeHint:
      "K3 Code에서 코드를 생성하세요(다른 앱에서 사용 → 코드 받기 또는 설정 → 공유 및 액세스).",
    deny: "거부",
    approve: "승인",
    accessLabels: {
      "full-access": "전체 액세스",
      auto: "자동",
      "auto-accept-edits": "편집 자동 수락",
      "approval-required": "승인 필요",
      "read-only": "읽기 전용",
    },
    errors: {
      "Enter an approval code from K3 Code.": "K3 Code의 승인 코드를 입력하세요.",
      "The code could not be checked. Try again.": "코드를 확인할 수 없습니다. 다시 시도하세요.",
      "That is not a one-time pairing code.": "일회용 페어링 코드가 아닙니다.",
      "That pairing code is unknown, expired, or already used.":
        "페어링 코드가 잘못되었거나 만료되었거나 이미 사용되었습니다.",
    },
  },
  de: {
    htmlLang: "de",
    errorTitle: "Anmeldung fehlgeschlagen",
    errorHeading: "Diese Anmeldung kann nicht fortgesetzt werden",
    errorCloseHint: "Schließen Sie diese Seite und starten Sie die Anmeldung in Ihrer App erneut.",
    consentTitle: (clientName) => `${clientName} mit K3 Code verbinden`,
    consentHeading: (clientName) => `${clientName} erlauben?`,
    consentIntro:
      "Ein externer KI-Client möchte sich über K3 Connect mit dieser K3 Code-Umgebung verbinden.",
    clientLabel: "Client",
    returnsTokenToLabel: "Token zurücksenden an",
    accessLevelLabel: "Zugriffsstufe",
    approvalCodeLabel: "Einmaliger Genehmigungscode",
    approvalCodePlaceholder: "Code aus K3 Code einfügen",
    approvalCodeHint:
      "Erzeugen Sie einen Code in K3 Code (In anderer App verwenden → Code abrufen oder Einstellungen → Freigabe & Zugriff).",
    deny: "Ablehnen",
    approve: "Genehmigen",
    accessLabels: {
      "full-access": "Vollzugriff",
      auto: "Automatisch",
      "auto-accept-edits": "Änderungen automatisch annehmen",
      "approval-required": "Genehmigung erforderlich",
      "read-only": "Nur Lesen",
    },
    errors: {
      "Enter an approval code from K3 Code.": "Geben Sie einen Genehmigungscode aus K3 Code ein.",
      "The code could not be checked. Try again.":
        "Der Code konnte nicht überprüft werden. Versuchen Sie es erneut.",
      "That is not a one-time pairing code.": "Dies ist kein einmaliger Kopplungscode.",
      "That pairing code is unknown, expired, or already used.":
        "Dieser Kopplungscode ist unbekannt, abgelaufen oder wurde bereits verwendet.",
    },
  },
  es: {
    htmlLang: "es",
    errorTitle: "Error al iniciar sesión",
    errorHeading: "No se puede continuar con este inicio de sesión",
    errorCloseHint: "Cierra esta página y vuelve a iniciar sesión desde tu aplicación.",
    consentTitle: (clientName) => `Conectar ${clientName} con K3 Code`,
    consentHeading: (clientName) => `¿Permitir a ${clientName}?`,
    consentIntro:
      "Un cliente de IA externo solicita conectarse a este entorno de K3 Code mediante K3 Connect.",
    clientLabel: "Cliente",
    returnsTokenToLabel: "Devuelve el token a",
    accessLevelLabel: "Nivel de acceso",
    approvalCodeLabel: "Código de aprobación de un solo uso",
    approvalCodePlaceholder: "Pega el código de K3 Code",
    approvalCodeHint:
      "Genera un código en K3 Code (Usar en otra app → Obtener código o Configuración → Compartir y acceso).",
    deny: "Denegar",
    approve: "Aprobar",
    accessLabels: {
      "full-access": "Acceso completo",
      auto: "Automático",
      "auto-accept-edits": "Aceptar ediciones automáticamente",
      "approval-required": "Requiere aprobación",
      "read-only": "Solo lectura",
    },
    errors: {
      "Enter an approval code from K3 Code.": "Introduce un código de aprobación de K3 Code.",
      "The code could not be checked. Try again.":
        "No se pudo verificar el código. Inténtalo de nuevo.",
      "That is not a one-time pairing code.":
        "Ese no es un código de emparejamiento de un solo uso.",
      "That pairing code is unknown, expired, or already used.":
        "Ese código es desconocido, caducó o ya se usó.",
    },
  },
  fr: {
    htmlLang: "fr",
    errorTitle: "Échec de la connexion",
    errorHeading: "Impossible de poursuivre cette connexion",
    errorCloseHint: "Fermez cette page et relancez la connexion depuis votre application.",
    consentTitle: (clientName) => `Connecter ${clientName} à K3 Code`,
    consentHeading: (clientName) => `Autoriser ${clientName} ?`,
    consentIntro:
      "Un client d'IA externe souhaite se connecter à cet environnement K3 Code via K3 Connect.",
    clientLabel: "Client",
    returnsTokenToLabel: "Renvoie le jeton à",
    accessLevelLabel: "Niveau d'accès",
    approvalCodeLabel: "Code d'approbation à usage unique",
    approvalCodePlaceholder: "Collez le code depuis K3 Code",
    approvalCodeHint:
      "Générez un code dans K3 Code (Utiliser dans une autre app → Obtenir un code ou Paramètres → Partage et accès).",
    deny: "Refuser",
    approve: "Autoriser",
    accessLabels: {
      "full-access": "Accès complet",
      auto: "Auto",
      "auto-accept-edits": "Accepter auto les modifications",
      "approval-required": "Approbation requise",
      "read-only": "Lecture seule",
    },
    errors: {
      "Enter an approval code from K3 Code.": "Saisissez un code d'approbation depuis K3 Code.",
      "The code could not be checked. Try again.":
        "Le code n'a pas pu être vérifié. Veuillez réessayer.",
      "That is not a one-time pairing code.":
        "Il ne s'agit pas d'un code d'appairage à usage unique.",
      "That pairing code is unknown, expired, or already used.":
        "Ce code est inconnu, expiré ou déjà utilisé.",
    },
  },
  "pt-BR": {
    htmlLang: "pt-BR",
    errorTitle: "Falha no login",
    errorHeading: "Não é possível continuar este login",
    errorCloseHint: "Feche esta página e inicie o login novamente pelo seu aplicativo.",
    consentTitle: (clientName) => `Conectar ${clientName} ao K3 Code`,
    consentHeading: (clientName) => `Permitir ${clientName}?`,
    consentIntro:
      "Um cliente de IA externo deseja se conectar a este ambiente K3 Code via K3 Connect.",
    clientLabel: "Cliente",
    returnsTokenToLabel: "Retorna o token para",
    accessLevelLabel: "Nível de acesso",
    approvalCodeLabel: "Código de aprovação único",
    approvalCodePlaceholder: "Cole o código do K3 Code",
    approvalCodeHint:
      "Gere um código no K3 Code (Usar em outro app → Obter código ou Configurações → Compartilhamento e acesso).",
    deny: "Negar",
    approve: "Aprovar",
    accessLabels: {
      "full-access": "Acesso total",
      auto: "Automático",
      "auto-accept-edits": "Aceitar edições automaticamente",
      "approval-required": "Requer aprovação",
      "read-only": "Somente leitura",
    },
    errors: {
      "Enter an approval code from K3 Code.": "Digite um código de aprovação do K3 Code.",
      "The code could not be checked. Try again.":
        "Não foi possível verificar o código. Tente novamente.",
      "That is not a one-time pairing code.": "Esse não é um código de pareamento único.",
      "That pairing code is unknown, expired, or already used.":
        "Esse código de pareamento é desconhecido, expirou ou já foi usado.",
    },
  },
  ru: {
    htmlLang: "ru",
    errorTitle: "Ошибка входа",
    errorHeading: "Не удается продолжить вход",
    errorCloseHint: "Закройте эту страницу и начните вход заново из вашего приложения.",
    consentTitle: (clientName) => `Подключить ${clientName} к K3 Code`,
    consentHeading: (clientName) => `Разрешить доступ ${clientName}?`,
    consentIntro:
      "Внешний ИИ-клиент запрашивает подключение к этой среде K3 Code через K3 Connect.",
    clientLabel: "Клиент",
    returnsTokenToLabel: "Передача токена",
    accessLevelLabel: "Уровень доступа",
    approvalCodeLabel: "Одноразовый код подтверждения",
    approvalCodePlaceholder: "Вставьте код из K3 Code",
    approvalCodeHint:
      "Создайте код в K3 Code (Использовать в другом приложении → Получить код или Настройки → Доступ).",
    deny: "Отклонить",
    approve: "Разрешить",
    accessLabels: {
      "full-access": "Полный доступ",
      auto: "Авто",
      "auto-accept-edits": "Автопринятие правок",
      "approval-required": "Требуется подтверждение",
      "read-only": "Только чтение",
    },
    errors: {
      "Enter an approval code from K3 Code.": "Введите код подтверждения из K3 Code.",
      "The code could not be checked. Try again.": "Не удалось проверить код. Попробуйте снова.",
      "That is not a one-time pairing code.": "Это не одноразовый код сопряжения.",
      "That pairing code is unknown, expired, or already used.":
        "Код сопряжения неизвестен, просрочен или уже использован.",
    },
  },
  sv: {
    htmlLang: "sv",
    errorTitle: "Inloggningen misslyckades",
    errorHeading: "Den här inloggningen kan inte fortsätta",
    errorCloseHint: "Stäng den här sidan och starta inloggningen igen från din app.",
    consentTitle: (clientName) => `Anslut ${clientName} till K3 Code`,
    consentHeading: (clientName) => `Tillåt ${clientName}?`,
    consentIntro: "En extern AI-klient vill ansluta till den här K3 Code-miljön via K3 Connect.",
    clientLabel: "Klient",
    returnsTokenToLabel: "Skickar token till",
    accessLevelLabel: "Åtkomstnivå",
    approvalCodeLabel: "Engångskod för godkännande",
    approvalCodePlaceholder: "Klistra in kod från K3 Code",
    approvalCodeHint:
      "Skapa en kod i K3 Code (Använd i en annan app → Hämta kod eller Inställningar → Delning & åtkomst).",
    deny: "Neka",
    approve: "Godkänn",
    accessLabels: {
      "full-access": "Full åtkomst",
      auto: "Auto",
      "auto-accept-edits": "Godkänn ändringar automatiskt",
      "approval-required": "Kräver godkännande",
      "read-only": "Skrivskyddad",
    },
    errors: {
      "Enter an approval code from K3 Code.": "Ange en godkännandekod från K3 Code.",
      "The code could not be checked. Try again.": "Koden kunde inte kontrolleras. Försök igen.",
      "That is not a one-time pairing code.": "Det där är inte en engångskod för parkoppling.",
      "That pairing code is unknown, expired, or already used.":
        "Parkopplingskoden är okänd, har gått ut eller har redan använts.",
    },
  },
  pl: {
    htmlLang: "pl",
    errorTitle: "Logowanie nie powiodło się",
    errorHeading: "Nie można kontynuować logowania",
    errorCloseHint: "Zamknij tę stronę i rozpocznij logowanie ponownie w aplikacji.",
    consentTitle: (clientName) => `Połącz ${clientName} z K3 Code`,
    consentHeading: (clientName) => `Zezwolić aplikacji ${clientName}?`,
    consentIntro:
      "Zewnętrzny klient AI chce połączyć się z tym środowiskiem K3 Code przez K3 Connect.",
    clientLabel: "Klient",
    returnsTokenToLabel: "Zwrot tokenu do",
    accessLevelLabel: "Poziom dostępu",
    approvalCodeLabel: "Jednorazowy kod zatwierdzenia",
    approvalCodePlaceholder: "Wklej kod z K3 Code",
    approvalCodeHint:
      "Wygeneruj kod w K3 Code (Użyj w innej aplikacji → Pobierz kod lub Ustawienia → Udostępnianie i dostęp).",
    deny: "Odrzuć",
    approve: "Zatwierdź",
    accessLabels: {
      "full-access": "Pełny dostęp",
      auto: "Automatycznie",
      "auto-accept-edits": "Automatycznie akceptuj zmiany",
      "approval-required": "Wymaga zatwierdzenia",
      "read-only": "Tylko odczyt",
    },
    errors: {
      "Enter an approval code from K3 Code.": "Wpisz kod zatwierdzenia z K3 Code.",
      "The code could not be checked. Try again.":
        "Nie udało się sprawdzić kodu. Spróbuj ponownie.",
      "That is not a one-time pairing code.": "To nie jest jednorazowy kod parowania.",
      "That pairing code is unknown, expired, or already used.":
        "Ten kod parowania jest nieznany, wygasł lub został już użyty.",
    },
  },
};

const matchLocale = (tag: string): McpHtmlLocale | undefined => {
  const normalized = tag.trim().toLowerCase();
  if (normalized === "" || normalized === "*") return undefined;
  const primary = normalized.split("-")[0]!;
  if (primary === "pt") return "pt-BR";
  if (primary === "en") return "en";
  if (primary === "ja") return "ja";
  if (primary === "zh") return "zh";
  if (primary === "ko") return "ko";
  if (primary === "de") return "de";
  if (primary === "es") return "es";
  if (primary === "fr") return "fr";
  if (primary === "ru") return "ru";
  if (primary === "sv") return "sv";
  if (primary === "pl") return "pl";
  return undefined;
};

/** Selects the best supported HTML consent-page locale from an HTTP Accept-Language header. */
export function negotiateMcpHtmlLocale(acceptLanguage: string | undefined): McpHtmlLocale {
  if (!acceptLanguage) return "en";
  const candidates = acceptLanguage
    .split(",")
    .map((part, index) => {
      const [range = "", ...params] = part.trim().split(";");
      let q = 1;
      for (const param of params) {
        const trimmedParam = param.trim();
        if (!/^q=/iu.test(trimmedParam)) continue;
        const match = /^q=(0(?:\.\d{1,3})?|1(?:\.0{1,3})?)$/iu.exec(trimmedParam);
        q = match ? Number(match[1]) : 0;
      }
      return { locale: matchLocale(range), q: Number.isFinite(q) ? q : 0, index };
    })
    .filter(
      (entry): entry is { locale: McpHtmlLocale; q: number; index: number } =>
        entry.locale !== undefined && entry.q > 0,
    )
    .toSorted((left, right) => (right.q !== left.q ? right.q - left.q : left.index - right.index));
  return candidates[0]?.locale ?? "en";
}

const STYLES = `
  :root { color-scheme: light dark; font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 32px 16px; background: #f6f7f9; color: #17191f; }
  main { width: min(100%, 460px); background: #ffffff; border: 1px solid #e2e4ea; border-radius: 14px; padding: 24px; box-sizing: border-box; }
  h1 { margin: 0 0 8px; font-size: 20px; }
  p { margin: 0 0 12px; line-height: 1.5; color: #4b5060; font-size: 14px; }
  dl { margin: 0 0 16px; padding: 12px; border-radius: 10px; background: #f3f4f7; display: grid; gap: 8px; font-size: 13px; }
  dt { color: #5b6171; font-weight: 500; }
  dd { margin: 2px 0 0; font-weight: 600; word-break: break-word; }
  label { display: block; font-size: 13px; font-weight: 600; margin: 12px 0 6px; }
  input[type="text"], select { width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 8px; border: 1px solid #cfd4df; background: inherit; color: inherit; font-size: 14px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .hint { font-size: 12px; color: #5b6171; margin-top: 6px; }
  .err { margin: 12px 0; padding: 10px 12px; border-radius: 8px; background: #fdecec; color: #9b1c1c; font-size: 13px; }
  .actions { display: flex; gap: 8px; margin-top: 18px; }
  button { cursor: pointer; border-radius: 8px; padding: 10px 14px; font-size: 14px; font-weight: 600; border: 1px solid transparent; }
  button.primary { background: #17191f; color: #ffffff; flex: 1; }
  button.secondary { background: transparent; border-color: #cfd4df; color: inherit; }
  @media (prefers-color-scheme: dark) {
    body { background: #0f1115; color: #e6e8ee; }
    main { background: #161920; border-color: #262b36; }
    p, dt, .hint { color: #a0a6b4; }
    dl { background: #1d212b; }
    input[type="text"], select { border-color: #323949; }
    .err { background: #3b181b; color: #fca5a5; }
    button.primary { background: #e6e8ee; color: #0f1115; }
    button.secondary { border-color: #323949; }
  }
`;

const shell = (lang: string, title: string, body: string) => `<!doctype html>
<html lang="${escapeHtml(lang)}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <title>${escapeHtml(title)}</title>
    <style>${STYLES}</style>
  </head>
  <body>
    <main>${body}</main>
  </body>
</html>`;

const localizeMessage = (copy: McpHtmlCopy, message: string): string =>
  Object.hasOwn(copy.errors, message) ? copy.errors[message]! : message;

export function renderErrorPage(description: string, locale: McpHtmlLocale = "en"): string {
  const copy = COPY[locale];
  return shell(
    copy.htmlLang,
    copy.errorTitle,
    `<h1>${escapeHtml(copy.errorHeading)}</h1>
    <p>${escapeHtml(localizeMessage(copy, description))}</p>
    <p>${escapeHtml(copy.errorCloseHint)}</p>`,
  );
}

export function renderMcpIngressConsentPage(input: {
  readonly actionPath: string;
  readonly clientName: string;
  readonly redirectHost: string;
  readonly hiddenFields: ReadonlyArray<readonly [string, string]>;
  readonly levels: ReadonlyArray<string>;
  readonly selectedAccess: string;
  readonly errorMessage?: string;
  readonly locale?: McpHtmlLocale;
}): string {
  const copy = COPY[input.locale ?? "en"];
  const hiddenInputs = input.hiddenFields
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}" />`,
    )
    .join("");
  const options = input.levels
    .map((level) => {
      const label = Object.hasOwn(copy.accessLabels, level)
        ? copy.accessLabels[level]!
        : Object.hasOwn(EN_COPY.accessLabels, level)
          ? EN_COPY.accessLabels[level]!
          : level;
      const selected = level === input.selectedAccess ? " selected" : "";
      return `<option value="${escapeHtml(level)}"${selected}>${escapeHtml(label)}</option>`;
    })
    .join("");
  const errorBlock =
    input.errorMessage === undefined
      ? ""
      : `<div class="err" role="alert">${escapeHtml(localizeMessage(copy, input.errorMessage))}</div>`;
  return shell(
    copy.htmlLang,
    copy.consentTitle(input.clientName),
    `<h1>${escapeHtml(copy.consentHeading(input.clientName))}</h1>
    <p>${escapeHtml(copy.consentIntro)}</p>
    <dl>
      <div><dt>${escapeHtml(copy.clientLabel)}</dt><dd>${escapeHtml(input.clientName)}</dd></div>
      <div><dt>${escapeHtml(copy.returnsTokenToLabel)}</dt><dd>${escapeHtml(input.redirectHost)}</dd></div>
    </dl>
    ${errorBlock}
    <form method="post" action="${escapeHtml(input.actionPath)}">
      ${hiddenInputs}
      <label for="mcp-access">${escapeHtml(copy.accessLevelLabel)}</label>
      <select id="mcp-access" name="access">${options}</select>
      <label for="mcp-code">${escapeHtml(copy.approvalCodeLabel)}</label>
      <input id="mcp-code" name="code" type="text" autofocus autocomplete="one-time-code" autocapitalize="none" spellcheck="false" placeholder="${escapeHtml(copy.approvalCodePlaceholder)}" />
      <p class="hint">${escapeHtml(copy.approvalCodeHint)}</p>
      <div class="actions">
        <button class="primary" type="submit" name="decision" value="approve">${escapeHtml(copy.approve)}</button>
        <button class="secondary" type="submit" name="decision" value="deny">${escapeHtml(copy.deny)}</button>
      </div>
    </form>`,
  );
}
