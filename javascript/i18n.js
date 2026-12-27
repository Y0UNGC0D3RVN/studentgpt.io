// StudentGPT UI translations + language picker.
// Usage: data-i18n="key" (text), data-i18n-placeholder="key", data-i18n-title="key" (title + aria-label).
// JS: t("key", { var: value }). Changing language fires the "studentgpt:language" event on window.

const LANG_KEY = "studentgpt.language";

export const LANGUAGES = [
    { code: "en", name: "English", flag: "us" },
    { code: "es", name: "Español", flag: "es" },
    { code: "vi", name: "Tiếng Việt", flag: "vn" },
    { code: "zh", name: "中文", flag: "cn" },
    { code: "ko", name: "한국어", flag: "kr" },
    { code: "ja", name: "日本語", flag: "jp" },
    { code: "fr", name: "Français", flag: "fr" },
    { code: "de", name: "Deutsch", flag: "de" }
];

const STRINGS = {
    en: {
        upgrade: "Upgrade",
        billing: "Billing",
        planFree: "Free",
        planPro: "Pro",
        currentPlan: "Your current plan",
        getPro: "Get Pro",
        perMonth: "/ month",
        freeTokens: "20,000 tokens every 6 hours",
        planFiles: "Read images, PDF, Word, code and CSV files",
        planThinking: "Low, Medium and High thinking",
        planSync: "Chats saved to your account",
        freeCon1: "6× fewer tokens than Pro",
        freeCon2: "Up to a 6-hour wait when you run out",
        freeCon3: "Medium and High thinking use up your tokens faster",
        proTokens: "120,000 tokens every 2 hours",
        proMore: "6× more tokens than Free",
        proReset: "Limit resets 3× sooner than Free",
        proThinking: "More room for High thinking and long documents",
        proAll: "Everything in Free",
        paymentSoon: "Online payment isn't available yet. You have not been charged.",
        newChat: "New chat", pinned: "Pinned", recents: "Recents", noPinned: "No pinned chats",
        noOther: "No other chats", noConvos: "No conversations yet", ready: "Ready when you are.",
        askPlaceholder: "Ask StudentGPT", send: "Send", stop: "Stop", logout: "Log out",
        settings: "Settings", account: "Account", profile: "Profile", security: "Security & 2FA",
        statusConnecting: "Connecting…", statusChecking: "Checking server…", statusOnline: "Online",
        statusAnswering: "Answering…", statusThinking: "Thinking…", statusOffline: "Colab server offline · retrying…",
        statusFailed: "Request failed", statusNoConfig: "AI offline · set config/ai in Firebase",
        attach: "Attach files", attachImages: "Photos & images", attachDocs: "PDF & Word documents",
        attachCode: "Text & code files", attachSheets: "Spreadsheets (CSV)",
        processing: "Reading…", uploading: "Saving…", uploadFailed: "Failed", removeFile: "Remove file",
        fileTooLarge: "{name} is too large (max {max} MB).", tooManyFiles: "You can attach up to {max} files per message.",
        unsupportedFile: "{name}: this file type is not supported.",
        thinking: "Thinking", thinkLow: "Low", thinkMedium: "Medium", thinkHigh: "High",
        thinkHint: "Higher thinking gives better answers but uses more tokens.",
        thoughtProcess: "Thought process",
        tokens: "{used} / {limit} tokens", resetsIn: "Resets in {time}", tierInfo: "{tier} plan · resets every {hours}h",
        limitReached: "Token limit reached. Please try again next time.",
        selfLimitTitle: "Your personal token limit has been reached",
        selfLimitBody: "You have used {used} tokens. The limit you set for yourself is {limit}.",
        continue: "Continue", cancelOperation: "Cancel operation",
        language: "Language", selfLimitLabel: "Personal token limit",
        selfLimitHint: "Get a warning when you pass this many tokens in the current window. Leave empty for no limit.",
        save: "Save", clear: "Clear", saved: "Saved.", cleared: "Cleared.", invalidNumber: "Enter a number of at least 1,000.",
        theme: "Website Tone / Theme", accent: "Accent Color", density: "Chat Spacing Style",
        textSize: "Text Size", aiTone: "AI Answer Tone (Temperature)", resetDefaults: "Reset to defaults",
        stopped: "Stopped.", noResponse: "No response received. Please try again.", errorPrefix: "Error: ",
        imageAlt: "Attached image"
    },
    es: {
        upgrade: "Mejorar plan",
        billing: "Facturación",
        planFree: "Gratis",
        planPro: "Pro",
        currentPlan: "Tu plan actual",
        getPro: "Obtener Pro",
        perMonth: "/ mes",
        freeTokens: "20.000 tokens cada 6 horas",
        planFiles: "Lee imágenes, PDF, Word, código y CSV",
        planThinking: "Razonamiento bajo, medio y alto",
        planSync: "Chats guardados en tu cuenta",
        freeCon1: "6 veces menos tokens que Pro",
        freeCon2: "Hasta 6 horas de espera si se agotan",
        freeCon3: "El razonamiento medio y alto gasta tus tokens más rápido",
        proTokens: "120.000 tokens cada 2 horas",
        proMore: "6 veces más tokens que Gratis",
        proReset: "El límite se restablece 3 veces antes que en Gratis",
        proThinking: "Más margen para razonamiento alto y documentos largos",
        proAll: "Todo lo incluido en Gratis",
        paymentSoon: "El pago en línea aún no está disponible. No se te ha cobrado nada.",
        newChat: "Nuevo chat", pinned: "Fijados", recents: "Recientes", noPinned: "No hay chats fijados",
        noOther: "No hay otros chats", noConvos: "Aún no hay conversaciones", ready: "Listo cuando tú lo estés.",
        askPlaceholder: "Pregunta a StudentGPT", send: "Enviar", stop: "Detener", logout: "Cerrar sesión",
        settings: "Configuración", account: "Cuenta", profile: "Perfil", security: "Seguridad y 2FA",
        statusConnecting: "Conectando…", statusChecking: "Comprobando servidor…", statusOnline: "En línea",
        statusAnswering: "Respondiendo…", statusThinking: "Pensando…", statusOffline: "Servidor Colab sin conexión · reintentando…",
        statusFailed: "Error en la solicitud", statusNoConfig: "IA sin conexión · configura config/ai en Firebase",
        attach: "Adjuntar archivos", attachImages: "Fotos e imágenes", attachDocs: "Documentos PDF y Word",
        attachCode: "Archivos de texto y código", attachSheets: "Hojas de cálculo (CSV)",
        processing: "Leyendo…", uploading: "Guardando…", uploadFailed: "Error", removeFile: "Quitar archivo",
        fileTooLarge: "{name} es demasiado grande (máx. {max} MB).", tooManyFiles: "Puedes adjuntar hasta {max} archivos por mensaje.",
        unsupportedFile: "{name}: este tipo de archivo no es compatible.",
        thinking: "Razonamiento", thinkLow: "Bajo", thinkMedium: "Medio", thinkHigh: "Alto",
        thinkHint: "Más razonamiento da mejores respuestas pero usa más tokens.",
        thoughtProcess: "Proceso de razonamiento",
        tokens: "{used} / {limit} tokens", resetsIn: "Se restablece en {time}", tierInfo: "Plan {tier} · se restablece cada {hours} h",
        limitReached: "Límite de tokens alcanzado. Inténtalo de nuevo más tarde.",
        selfLimitTitle: "Has alcanzado tu límite personal de tokens",
        selfLimitBody: "Has usado {used} tokens. El límite que te pusiste es {limit}.",
        continue: "Continuar", cancelOperation: "Cancelar operación",
        language: "Idioma", selfLimitLabel: "Límite personal de tokens",
        selfLimitHint: "Recibe un aviso al superar esta cantidad de tokens en el periodo actual. Déjalo vacío para no tener límite.",
        save: "Guardar", clear: "Borrar", saved: "Guardado.", cleared: "Borrado.", invalidNumber: "Introduce un número de al menos 1.000.",
        theme: "Tono / tema del sitio", accent: "Color de acento", density: "Espaciado del chat",
        textSize: "Tamaño del texto", aiTone: "Tono de respuesta de la IA (temperatura)", resetDefaults: "Restablecer valores",
        stopped: "Detenido.", noResponse: "No se recibió respuesta. Inténtalo de nuevo.", errorPrefix: "Error: ",
        imageAlt: "Imagen adjunta"
    },
    vi: {
        upgrade: "Nâng cấp",
        billing: "Thanh toán",
        planFree: "Miễn phí",
        planPro: "Pro",
        currentPlan: "Gói hiện tại của bạn",
        getPro: "Nâng cấp lên Pro",
        perMonth: "/ tháng",
        freeTokens: "20.000 token mỗi 6 giờ",
        planFiles: "Đọc ảnh, PDF, Word, mã nguồn và CSV",
        planThinking: "Mức suy nghĩ Thấp, Vừa và Cao",
        planSync: "Lưu cuộc trò chuyện vào tài khoản",
        freeCon1: "Ít token hơn Pro 6 lần",
        freeCon2: "Chờ tối đa 6 giờ khi hết token",
        freeCon3: "Mức suy nghĩ Vừa và Cao dùng hết token nhanh hơn",
        proTokens: "120.000 token mỗi 2 giờ",
        proMore: "Nhiều token gấp 6 lần gói Miễn phí",
        proReset: "Đặt lại giới hạn nhanh gấp 3 lần gói Miễn phí",
        proThinking: "Thoải mái hơn với mức suy nghĩ Cao và tài liệu dài",
        proAll: "Mọi thứ trong gói Miễn phí",
        paymentSoon: "Chưa hỗ trợ thanh toán trực tuyến. Bạn chưa bị trừ tiền.",
        newChat: "Cuộc trò chuyện mới", pinned: "Đã ghim", recents: "Gần đây", noPinned: "Chưa có cuộc trò chuyện được ghim",
        noOther: "Không có cuộc trò chuyện khác", noConvos: "Chưa có cuộc trò chuyện nào", ready: "Sẵn sàng khi bạn cần.",
        askPlaceholder: "Hỏi StudentGPT", send: "Gửi", stop: "Dừng", logout: "Đăng xuất",
        settings: "Cài đặt", account: "Tài khoản", profile: "Hồ sơ", security: "Bảo mật & 2FA",
        statusConnecting: "Đang kết nối…", statusChecking: "Đang kiểm tra máy chủ…", statusOnline: "Trực tuyến",
        statusAnswering: "Đang trả lời…", statusThinking: "Đang suy nghĩ…", statusOffline: "Máy chủ Colab ngoại tuyến · đang thử lại…",
        statusFailed: "Yêu cầu thất bại", statusNoConfig: "AI ngoại tuyến · hãy đặt config/ai trong Firebase",
        attach: "Đính kèm tệp", attachImages: "Ảnh & hình ảnh", attachDocs: "Tài liệu PDF & Word",
        attachCode: "Tệp văn bản & mã nguồn", attachSheets: "Bảng tính (CSV)",
        processing: "Đang đọc…", uploading: "Đang lưu…", uploadFailed: "Lỗi", removeFile: "Xóa tệp",
        fileTooLarge: "{name} quá lớn (tối đa {max} MB).", tooManyFiles: "Bạn có thể đính kèm tối đa {max} tệp mỗi tin nhắn.",
        unsupportedFile: "{name}: loại tệp này không được hỗ trợ.",
        thinking: "Suy nghĩ", thinkLow: "Thấp", thinkMedium: "Vừa", thinkHigh: "Cao",
        thinkHint: "Suy nghĩ càng cao thì câu trả lời càng tốt nhưng tốn nhiều token hơn.",
        thoughtProcess: "Quá trình suy nghĩ",
        tokens: "{used} / {limit} token", resetsIn: "Đặt lại sau {time}", tierInfo: "Gói {tier} · đặt lại mỗi {hours} giờ",
        limitReached: "Đã hết token. Vui lòng thử lại lần sau.",
        selfLimitTitle: "Bạn đã đạt giới hạn token tự đặt",
        selfLimitBody: "Bạn đã dùng {used} token. Giới hạn bạn tự đặt là {limit}.",
        continue: "Tiếp tục", cancelOperation: "Hủy thao tác",
        language: "Ngôn ngữ", selfLimitLabel: "Giới hạn token cá nhân",
        selfLimitHint: "Nhận cảnh báo khi bạn dùng quá số token này trong chu kỳ hiện tại. Để trống nếu không giới hạn.",
        save: "Lưu", clear: "Xóa", saved: "Đã lưu.", cleared: "Đã xóa.", invalidNumber: "Nhập một số từ 1.000 trở lên.",
        theme: "Tông màu / Giao diện", accent: "Màu nhấn", density: "Khoảng cách trò chuyện",
        textSize: "Cỡ chữ", aiTone: "Phong cách trả lời của AI (nhiệt độ)", resetDefaults: "Khôi phục mặc định",
        stopped: "Đã dừng.", noResponse: "Không nhận được phản hồi. Vui lòng thử lại.", errorPrefix: "Lỗi: ",
        imageAlt: "Ảnh đính kèm"
    },
    zh: {
        upgrade: "升级",
        billing: "账单",
        planFree: "免费版",
        planPro: "Pro",
        currentPlan: "你当前的套餐",
        getPro: "获取 Pro",
        perMonth: "/ 月",
        freeTokens: "每 6 小时 20,000 个 token",
        planFiles: "读取图片、PDF、Word、代码和 CSV 文件",
        planThinking: "低、中、高三档思考",
        planSync: "聊天保存到你的账户",
        freeCon1: "token 仅为 Pro 的六分之一",
        freeCon2: "用完后最多需等待 6 小时",
        freeCon3: "中、高档思考会更快用完 token",
        proTokens: "每 2 小时 120,000 个 token",
        proMore: "token 是免费版的 6 倍",
        proReset: "额度重置速度是免费版的 3 倍",
        proThinking: "更适合高档思考和长文档",
        proAll: "包含免费版的全部功能",
        paymentSoon: "暂不支持在线支付。你没有被扣款。",
        newChat: "新聊天", pinned: "已置顶", recents: "最近", noPinned: "没有置顶的聊天",
        noOther: "没有其他聊天", noConvos: "还没有对话", ready: "随时为你服务。",
        askPlaceholder: "向 StudentGPT 提问", send: "发送", stop: "停止", logout: "退出登录",
        settings: "设置", account: "账户", profile: "个人资料", security: "安全与双重验证",
        statusConnecting: "正在连接…", statusChecking: "正在检查服务器…", statusOnline: "在线",
        statusAnswering: "正在回答…", statusThinking: "正在思考…", statusOffline: "Colab 服务器离线 · 正在重试…",
        statusFailed: "请求失败", statusNoConfig: "AI 离线 · 请在 Firebase 中设置 config/ai",
        attach: "添加文件", attachImages: "照片和图片", attachDocs: "PDF 和 Word 文档",
        attachCode: "文本和代码文件", attachSheets: "电子表格 (CSV)",
        processing: "读取中…", uploading: "保存中…", uploadFailed: "失败", removeFile: "移除文件",
        fileTooLarge: "{name} 太大（最大 {max} MB）。", tooManyFiles: "每条消息最多可附加 {max} 个文件。",
        unsupportedFile: "{name}：不支持此文件类型。",
        thinking: "思考", thinkLow: "低", thinkMedium: "中", thinkHigh: "高",
        thinkHint: "思考程度越高，回答越好，但消耗的 token 越多。",
        thoughtProcess: "思考过程",
        tokens: "{used} / {limit} tokens", resetsIn: "{time} 后重置", tierInfo: "{tier} 套餐 · 每 {hours} 小时重置",
        limitReached: "已达到 token 上限，请稍后再试。",
        selfLimitTitle: "已达到你自己设置的 token 上限",
        selfLimitBody: "你已使用 {used} 个 token，你设置的上限为 {limit}。",
        continue: "继续", cancelOperation: "取消操作",
        language: "语言", selfLimitLabel: "个人 token 上限",
        selfLimitHint: "当前周期内使用超过此数量时提醒你。留空表示不限制。",
        save: "保存", clear: "清除", saved: "已保存。", cleared: "已清除。", invalidNumber: "请输入不小于 1,000 的数字。",
        theme: "网站色调 / 主题", accent: "强调色", density: "聊天间距",
        textSize: "文字大小", aiTone: "AI 回答风格（温度）", resetDefaults: "恢复默认",
        stopped: "已停止。", noResponse: "未收到回复，请重试。", errorPrefix: "错误：",
        imageAlt: "附加的图片"
    },
    ko: {
        upgrade: "업그레이드",
        billing: "결제",
        planFree: "무료",
        planPro: "Pro",
        currentPlan: "현재 요금제",
        getPro: "Pro 이용하기",
        perMonth: "/ 월",
        freeTokens: "6시간마다 20,000토큰",
        planFiles: "이미지, PDF, Word, 코드, CSV 파일 읽기",
        planThinking: "낮음, 보통, 높음 사고 수준",
        planSync: "계정에 채팅 저장",
        freeCon1: "토큰이 Pro의 6분의 1",
        freeCon2: "모두 사용하면 최대 6시간 대기",
        freeCon3: "보통 및 높음 사고는 토큰을 더 빨리 소모",
        proTokens: "2시간마다 120,000토큰",
        proMore: "무료보다 6배 많은 토큰",
        proReset: "무료보다 3배 빠른 한도 초기화",
        proThinking: "높음 사고와 긴 문서에 더 넉넉한 한도",
        proAll: "무료 요금제의 모든 기능",
        paymentSoon: "아직 온라인 결제를 사용할 수 없습니다. 요금이 청구되지 않았습니다.",
        newChat: "새 채팅", pinned: "고정됨", recents: "최근", noPinned: "고정된 채팅이 없습니다",
        noOther: "다른 채팅이 없습니다", noConvos: "아직 대화가 없습니다", ready: "언제든 준비되어 있어요.",
        askPlaceholder: "StudentGPT에게 물어보세요", send: "보내기", stop: "중지", logout: "로그아웃",
        settings: "설정", account: "계정", profile: "프로필", security: "보안 및 2FA",
        statusConnecting: "연결 중…", statusChecking: "서버 확인 중…", statusOnline: "온라인",
        statusAnswering: "답변 중…", statusThinking: "생각 중…", statusOffline: "Colab 서버 오프라인 · 재시도 중…",
        statusFailed: "요청 실패", statusNoConfig: "AI 오프라인 · Firebase에서 config/ai를 설정하세요",
        attach: "파일 첨부", attachImages: "사진 및 이미지", attachDocs: "PDF 및 Word 문서",
        attachCode: "텍스트 및 코드 파일", attachSheets: "스프레드시트 (CSV)",
        processing: "읽는 중…", uploading: "저장 중…", uploadFailed: "실패", removeFile: "파일 제거",
        fileTooLarge: "{name} 파일이 너무 큽니다 (최대 {max} MB).", tooManyFiles: "메시지당 최대 {max}개의 파일을 첨부할 수 있습니다.",
        unsupportedFile: "{name}: 지원되지 않는 파일 형식입니다.",
        thinking: "사고", thinkLow: "낮음", thinkMedium: "보통", thinkHigh: "높음",
        thinkHint: "사고 수준이 높을수록 답변이 좋아지지만 토큰을 더 사용합니다.",
        thoughtProcess: "사고 과정",
        tokens: "{used} / {limit} 토큰", resetsIn: "{time} 후 초기화", tierInfo: "{tier} 요금제 · {hours}시간마다 초기화",
        limitReached: "토큰 한도에 도달했습니다. 다음에 다시 시도해 주세요.",
        selfLimitTitle: "직접 설정한 토큰 한도에 도달했습니다",
        selfLimitBody: "{used} 토큰을 사용했습니다. 설정한 한도는 {limit}입니다.",
        continue: "계속", cancelOperation: "작업 취소",
        language: "언어", selfLimitLabel: "개인 토큰 한도",
        selfLimitHint: "현재 기간에 이 토큰 수를 넘으면 알려 드립니다. 비워 두면 제한이 없습니다.",
        save: "저장", clear: "지우기", saved: "저장되었습니다.", cleared: "지워졌습니다.", invalidNumber: "1,000 이상의 숫자를 입력하세요.",
        theme: "웹사이트 톤 / 테마", accent: "강조 색상", density: "채팅 간격",
        textSize: "글자 크기", aiTone: "AI 답변 톤 (온도)", resetDefaults: "기본값으로 재설정",
        stopped: "중지되었습니다.", noResponse: "응답을 받지 못했습니다. 다시 시도해 주세요.", errorPrefix: "오류: ",
        imageAlt: "첨부된 이미지"
    },
    ja: {
        upgrade: "アップグレード",
        billing: "お支払い",
        planFree: "無料",
        planPro: "Pro",
        currentPlan: "現在のプラン",
        getPro: "Pro にする",
        perMonth: "/ 月",
        freeTokens: "6 時間ごとに 20,000 トークン",
        planFiles: "画像、PDF、Word、コード、CSV を読み取り",
        planThinking: "低・中・高の思考レベル",
        planSync: "チャットをアカウントに保存",
        freeCon1: "トークンは Pro の 6 分の 1",
        freeCon2: "使い切ると最大 6 時間待ち",
        freeCon3: "中・高の思考はトークンの消費が速い",
        proTokens: "2 時間ごとに 120,000 トークン",
        proMore: "無料の 6 倍のトークン",
        proReset: "無料の 3 倍の速さで上限リセット",
        proThinking: "高い思考レベルや長い文書にも余裕",
        proAll: "無料プランのすべての機能",
        paymentSoon: "オンライン決済はまだ利用できません。請求は発生していません。",
        newChat: "新しいチャット", pinned: "ピン留め", recents: "最近", noPinned: "ピン留めしたチャットはありません",
        noOther: "他のチャットはありません", noConvos: "まだ会話はありません", ready: "いつでもどうぞ。",
        askPlaceholder: "StudentGPT に質問", send: "送信", stop: "停止", logout: "ログアウト",
        settings: "設定", account: "アカウント", profile: "プロフィール", security: "セキュリティと2FA",
        statusConnecting: "接続中…", statusChecking: "サーバーを確認中…", statusOnline: "オンライン",
        statusAnswering: "回答中…", statusThinking: "考え中…", statusOffline: "Colab サーバーがオフライン · 再試行中…",
        statusFailed: "リクエスト失敗", statusNoConfig: "AI オフライン · Firebase で config/ai を設定してください",
        attach: "ファイルを添付", attachImages: "写真と画像", attachDocs: "PDF と Word 文書",
        attachCode: "テキストとコードファイル", attachSheets: "スプレッドシート (CSV)",
        processing: "読み込み中…", uploading: "保存中…", uploadFailed: "失敗", removeFile: "ファイルを削除",
        fileTooLarge: "{name} は大きすぎます（最大 {max} MB）。", tooManyFiles: "1 メッセージにつき最大 {max} 個のファイルを添付できます。",
        unsupportedFile: "{name}：このファイル形式には対応していません。",
        thinking: "思考", thinkLow: "低", thinkMedium: "中", thinkHigh: "高",
        thinkHint: "思考レベルが高いほど回答は良くなりますが、トークンを多く使います。",
        thoughtProcess: "思考プロセス",
        tokens: "{used} / {limit} トークン", resetsIn: "{time} 後にリセット", tierInfo: "{tier} プラン · {hours} 時間ごとにリセット",
        limitReached: "トークンの上限に達しました。また後で試してください。",
        selfLimitTitle: "自分で設定したトークン上限に達しました",
        selfLimitBody: "{used} トークンを使用しました。設定した上限は {limit} です。",
        continue: "続行", cancelOperation: "操作をキャンセル",
        language: "言語", selfLimitLabel: "個人のトークン上限",
        selfLimitHint: "現在の期間でこのトークン数を超えると通知します。空欄で上限なし。",
        save: "保存", clear: "クリア", saved: "保存しました。", cleared: "クリアしました。", invalidNumber: "1,000 以上の数値を入力してください。",
        theme: "サイトのトーン / テーマ", accent: "アクセントカラー", density: "チャットの間隔",
        textSize: "文字サイズ", aiTone: "AI の回答トーン（温度）", resetDefaults: "初期設定に戻す",
        stopped: "停止しました。", noResponse: "応答がありませんでした。もう一度お試しください。", errorPrefix: "エラー: ",
        imageAlt: "添付画像"
    },
    fr: {
        upgrade: "Passer à Pro",
        billing: "Facturation",
        planFree: "Gratuit",
        planPro: "Pro",
        currentPlan: "Votre offre actuelle",
        getPro: "Obtenir Pro",
        perMonth: "/ mois",
        freeTokens: "20 000 tokens toutes les 6 heures",
        planFiles: "Lecture d'images, PDF, Word, code et CSV",
        planThinking: "Réflexion faible, moyenne et élevée",
        planSync: "Discussions enregistrées dans votre compte",
        freeCon1: "6 fois moins de tokens que Pro",
        freeCon2: "Jusqu'à 6 heures d'attente une fois épuisés",
        freeCon3: "La réflexion moyenne ou élevée consomme vos tokens plus vite",
        proTokens: "120 000 tokens toutes les 2 heures",
        proMore: "6 fois plus de tokens que Gratuit",
        proReset: "Limite réinitialisée 3 fois plus tôt que Gratuit",
        proThinking: "Plus de marge pour la réflexion élevée et les longs documents",
        proAll: "Tout ce qui est inclus dans Gratuit",
        paymentSoon: "Le paiement en ligne n'est pas encore disponible. Vous n'avez pas été débité.",
        newChat: "Nouveau chat", pinned: "Épinglés", recents: "Récents", noPinned: "Aucun chat épinglé",
        noOther: "Aucun autre chat", noConvos: "Pas encore de conversations", ready: "Prêt quand vous l'êtes.",
        askPlaceholder: "Demandez à StudentGPT", send: "Envoyer", stop: "Arrêter", logout: "Se déconnecter",
        settings: "Paramètres", account: "Compte", profile: "Profil", security: "Sécurité et 2FA",
        statusConnecting: "Connexion…", statusChecking: "Vérification du serveur…", statusOnline: "En ligne",
        statusAnswering: "Réponse en cours…", statusThinking: "Réflexion…", statusOffline: "Serveur Colab hors ligne · nouvelle tentative…",
        statusFailed: "Échec de la requête", statusNoConfig: "IA hors ligne · définissez config/ai dans Firebase",
        attach: "Joindre des fichiers", attachImages: "Photos et images", attachDocs: "Documents PDF et Word",
        attachCode: "Fichiers texte et code", attachSheets: "Feuilles de calcul (CSV)",
        processing: "Lecture…", uploading: "Enregistrement…", uploadFailed: "Échec", removeFile: "Retirer le fichier",
        fileTooLarge: "{name} est trop volumineux (max {max} Mo).", tooManyFiles: "Vous pouvez joindre jusqu'à {max} fichiers par message.",
        unsupportedFile: "{name} : ce type de fichier n'est pas pris en charge.",
        thinking: "Réflexion", thinkLow: "Faible", thinkMedium: "Moyenne", thinkHigh: "Élevée",
        thinkHint: "Plus de réflexion donne de meilleures réponses mais consomme plus de tokens.",
        thoughtProcess: "Raisonnement",
        tokens: "{used} / {limit} tokens", resetsIn: "Réinitialisation dans {time}", tierInfo: "Offre {tier} · réinitialisée toutes les {hours} h",
        limitReached: "Limite de tokens atteinte. Veuillez réessayer plus tard.",
        selfLimitTitle: "Votre limite personnelle de tokens est atteinte",
        selfLimitBody: "Vous avez utilisé {used} tokens. Votre limite personnelle est de {limit}.",
        continue: "Continuer", cancelOperation: "Annuler l'opération",
        language: "Langue", selfLimitLabel: "Limite personnelle de tokens",
        selfLimitHint: "Recevez un avertissement au-delà de ce nombre de tokens dans la période actuelle. Laissez vide pour aucune limite.",
        save: "Enregistrer", clear: "Effacer", saved: "Enregistré.", cleared: "Effacé.", invalidNumber: "Entrez un nombre d'au moins 1 000.",
        theme: "Ton / thème du site", accent: "Couleur d'accent", density: "Espacement du chat",
        textSize: "Taille du texte", aiTone: "Ton des réponses de l'IA (température)", resetDefaults: "Réinitialiser",
        stopped: "Arrêté.", noResponse: "Aucune réponse reçue. Veuillez réessayer.", errorPrefix: "Erreur : ",
        imageAlt: "Image jointe"
    },
    de: {
        upgrade: "Upgrade",
        billing: "Abrechnung",
        planFree: "Kostenlos",
        planPro: "Pro",
        currentPlan: "Dein aktueller Tarif",
        getPro: "Pro holen",
        perMonth: "/ Monat",
        freeTokens: "20.000 Tokens alle 6 Stunden",
        planFiles: "Liest Bilder, PDF, Word, Code und CSV",
        planThinking: "Denkstufen Niedrig, Mittel und Hoch",
        planSync: "Chats in deinem Konto gespeichert",
        freeCon1: "6-mal weniger Tokens als Pro",
        freeCon2: "Bis zu 6 Stunden Wartezeit, wenn sie aufgebraucht sind",
        freeCon3: "Mittlere und hohe Denkstufe verbrauchen Tokens schneller",
        proTokens: "120.000 Tokens alle 2 Stunden",
        proMore: "6-mal mehr Tokens als Kostenlos",
        proReset: "Limit wird 3-mal früher zurückgesetzt als bei Kostenlos",
        proThinking: "Mehr Spielraum für hohe Denkstufe und lange Dokumente",
        proAll: "Alles aus Kostenlos",
        paymentSoon: "Online-Zahlung ist noch nicht verfügbar. Dir wurde nichts berechnet.",
        newChat: "Neuer Chat", pinned: "Angeheftet", recents: "Zuletzt", noPinned: "Keine angehefteten Chats",
        noOther: "Keine weiteren Chats", noConvos: "Noch keine Unterhaltungen", ready: "Bereit, wenn du es bist.",
        askPlaceholder: "Frag StudentGPT", send: "Senden", stop: "Stopp", logout: "Abmelden",
        settings: "Einstellungen", account: "Konto", profile: "Profil", security: "Sicherheit & 2FA",
        statusConnecting: "Verbinde…", statusChecking: "Server wird geprüft…", statusOnline: "Online",
        statusAnswering: "Antwortet…", statusThinking: "Denkt nach…", statusOffline: "Colab-Server offline · neuer Versuch…",
        statusFailed: "Anfrage fehlgeschlagen", statusNoConfig: "KI offline · config/ai in Firebase festlegen",
        attach: "Dateien anhängen", attachImages: "Fotos & Bilder", attachDocs: "PDF- & Word-Dokumente",
        attachCode: "Text- & Code-Dateien", attachSheets: "Tabellen (CSV)",
        processing: "Wird gelesen…", uploading: "Wird gespeichert…", uploadFailed: "Fehler", removeFile: "Datei entfernen",
        fileTooLarge: "{name} ist zu groß (max. {max} MB).", tooManyFiles: "Du kannst bis zu {max} Dateien pro Nachricht anhängen.",
        unsupportedFile: "{name}: Dieser Dateityp wird nicht unterstützt.",
        thinking: "Denken", thinkLow: "Niedrig", thinkMedium: "Mittel", thinkHigh: "Hoch",
        thinkHint: "Mehr Nachdenken liefert bessere Antworten, verbraucht aber mehr Tokens.",
        thoughtProcess: "Denkprozess",
        tokens: "{used} / {limit} Tokens", resetsIn: "Zurückgesetzt in {time}", tierInfo: "{tier}-Tarif · alle {hours} Std. zurückgesetzt",
        limitReached: "Token-Limit erreicht. Bitte versuche es später erneut.",
        selfLimitTitle: "Dein persönliches Token-Limit ist erreicht",
        selfLimitBody: "Du hast {used} Tokens verbraucht. Dein eigenes Limit liegt bei {limit}.",
        continue: "Fortfahren", cancelOperation: "Vorgang abbrechen",
        language: "Sprache", selfLimitLabel: "Persönliches Token-Limit",
        selfLimitHint: "Erhalte eine Warnung, wenn du im aktuellen Zeitraum mehr Tokens verbrauchst. Leer lassen für kein Limit.",
        save: "Speichern", clear: "Löschen", saved: "Gespeichert.", cleared: "Gelöscht.", invalidNumber: "Gib eine Zahl ab 1.000 ein.",
        theme: "Website-Ton / Design", accent: "Akzentfarbe", density: "Chat-Abstand",
        textSize: "Textgröße", aiTone: "KI-Antwortstil (Temperatur)", resetDefaults: "Zurücksetzen",
        stopped: "Gestoppt.", noResponse: "Keine Antwort erhalten. Bitte erneut versuchen.", errorPrefix: "Fehler: ",
        imageAlt: "Angehängtes Bild"
    }
};

function detectDefault() {
    const nav = (navigator.language || "en").slice(0, 2).toLowerCase();
    return STRINGS[nav] ? nav : "en";
}

let current = (() => {
    try {
        const saved = localStorage.getItem(LANG_KEY);
        if (saved && STRINGS[saved]) return saved;
    } catch {
        // ignore
    }
    return detectDefault();
})();

export function getLanguage() {
    return current;
}

export function t(key, vars) {
    let text = (STRINGS[current] && STRINGS[current][key]) ?? STRINGS.en[key] ?? key;
    if (vars) {
        Object.entries(vars).forEach(([name, value]) => {
            text = text.split(`{${name}}`).join(String(value));
        });
    }
    return text;
}

export function applyTranslations(root = document) {
    document.documentElement.lang = current;
    root.querySelectorAll("[data-i18n]").forEach((el) => {
        el.textContent = t(el.getAttribute("data-i18n"));
    });
    root.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
        el.setAttribute("placeholder", t(el.getAttribute("data-i18n-placeholder")));
    });
    root.querySelectorAll("[data-i18n-title]").forEach((el) => {
        const text = t(el.getAttribute("data-i18n-title"));
        el.setAttribute("title", text);
        el.setAttribute("aria-label", text);
    });
}

function renderLanguagePicker() {
    const grid = document.querySelector("#languageGrid");
    if (!grid) return;
    grid.innerHTML = "";
    LANGUAGES.forEach((lang) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "lang-btn" + (lang.code === current ? " active" : "");
        btn.setAttribute("aria-pressed", String(lang.code === current));
        const img = document.createElement("img");
        img.src = `https://flagcdn.com/w40/${lang.flag}.png`;
        img.alt = "";
        img.width = 22;
        img.height = 16;
        img.loading = "lazy";
        const label = document.createElement("span");
        label.textContent = lang.name;
        btn.append(img, label);
        btn.addEventListener("click", () => setLanguage(lang.code));
        grid.appendChild(btn);
    });
}

export function setLanguage(code) {
    if (!STRINGS[code] || code === current) return;
    current = code;
    try {
        localStorage.setItem(LANG_KEY, code);
    } catch {
        // ignore
    }
    applyTranslations();
    renderLanguagePicker();
    window.dispatchEvent(new CustomEvent("studentgpt:language", { detail: { code } }));
}

applyTranslations();
renderLanguagePicker();
