const words = (list: string): string => list.trim().split(/\s*\n\s*/).join('|');

const SPACED_NAMES = words(`
    pass(?:word|wd|phrase|code)s?
    pwd
    pw(?=\\s*[:=])
    (?<!keep\\s|a\\s)secrets?
    (?<!(?:input|output|cached|max|total)\\s)token(?![\\s-]+(?:usage|counts?|limit|budget|window|rate|cost|estimate|bucket|length))
    tokens(?=\\s*[:=：])
    credentials?
    (?:api|access|private|secret|client|encryption|signing|ssh|master|license|licence|deploy|recovery|security|auth|reset|confirmation|activation|invite)[\\s_-]?(?:key|code)s?
    (?:one[\\s-]?time|verification|pairing|2fa|login)[\\s-](?:code|pin|password)s?
    (?:seed|recovery|secret)[\\s-]phrases?
    connection[\\s-]strings?
    session[\\s-]cookies?
    (?-i:PIN|OTP|DSN)
    mots?\\sde\\spasse
    mdp
    phrase\\ssecr[èe]te
    cl[ée]s?\\s(?:d['’])?(?:api|secr[èe]te|priv[ée]e|d['’]acc[èe]s)
    codes?\\s(?:secret|d['’]acc[èe]s|pin|de\\sv[ée]rification)
    jetons?
    identifiants
    contrase[ñn]as?
    claves?
    secretos?
    credencial(?:es)?
    c[óo]digo\\sde\\s(?:acceso|verificaci[óo]n|seguridad)
    \\p{L}*(?:passwort|kennwort|passw[öo]rter)(?:e?s)?
    \\p{L}*geheimnis(?:se)?
    geheimzahl
    (?:api|zugangs)[\\s-]?schl[üu]ssel
    geheime[rn]?\\sschl[üu]ssel
    zugangsdaten
    anmeldedaten
    parola\\sd['’]ordine
    chiave\\s(?:api|segreta|privata|d['’]accesso)
    segreto
    credenziali
    codice\\s(?:di\\s(?:accesso|verifica|sicurezza)|segreto)
    senhas?
    chave\\s(?:de\\s(?:api|acesso)|secreta|privada)
    segredos?
    credenciais
    c[óo]digo\\sde\\s(?:acesso|verifica[çc][ãa]o)
    contrasinais?
    contrasinal
    wachtwoord(?:zin|en)?
    (?:api[\\s-]?|geheime\\s)sleutel
    geheim
    inloggegevens
    toegangscode
    pincode
    has[łl]\\p{L}{0,3}
    klucz\\p{L}{0,2}\\s(?:api|prywatny|tajny)
    sekret\\p{L}{0,3}
    po[śs]wiadczenia
    dane\\slogowania
    kod\\s(?:pin|dost[ęe]pu)
    [şs]ifre\\p{L}{0,6}
    parola\\p{L}{0,6}
    (?:api\\sanahtar|gizli\\sanahtar)\\p{L}{0,4}
    kimlik\\sbilgileri
    do[ğg]rulama\\skodu
    парол\\p{L}{0,3}
    (?:api[\\s-]?ключ|ключ\\s(?:api|доступу)|секретний\\sключ)\\p{L}{0,3}
    секрет\\p{L}{0,3}
    токен\\p{L}{0,3}
    облікові\\sдані
    код\\s(?:доступу|підтвердження)
`);

const GLUED_NAMES = words(`
    كلمة\\s(?:ال)?(?:مرور|سر)(?:كم|ك)?
    رمز\\s(?:الدخول|التحقق|المرور)
    المفتاح\\s(?:السري|الخاص)
    مفتاح\\s?API
    الرمز\\sالمميز
    بيانات\\sالاعتماد
    (?<!\\p{L})[وبل]?السر(?!\\p{L})
    סיסמ[הא]
    ססמה
    מפתח\\s(?:API|סודי)
    אסימון
    טוקן
    (?<!\\p{L})[הובל]?סוד(?!\\p{L})
    קוד\\s(?:גישה|אימות)
    パスワード
    パスフレーズ
    パスコード
    暗証番号
    合言葉
    APIキー
    アクセスキー
    秘密鍵
    シークレット
    トークン(?!数|量|上限)
    認証(?:情報|コード)
    비밀\\s?번호
    패스워드
    암호(?!화)
    (?:API|액세스|비밀)\\s?키
    시크릿
    토큰(?!\\s?수)
    인증\\s?(?:코드|번호)
    자격\\s?증명
    密[码碼]
    口令
    密[钥鑰匙]
    金[钥鑰]
    秘密
    令牌
    (?:访问|訪問)(?:密钥|金鑰)
    [验驗][证證][码碼]
    凭[据證证]
    憑[證据]
    私[钥鑰]
`);

export const SECRET_NAMES = `(?<![\\p{L}\\p{N}_])(?:${SPACED_NAMES})(?![\\p{L}\\p{N}_])|(?:${GLUED_NAMES})`;

export const SECRET_PART = /(?:password|passwd|passphrase|passcode)s?$|^(?:pwd|secrets?|token|apikey|credentials?)$/;
export const KEY_OWNER = /^(?:api|access|private|secret|client|encryption|signing|ssh|master|auth)$/;
export const VERB_PART = /^(?:use|get|set|is|has|create|fetch|handle|refresh|validate|verify|check|generate|render|parse|on|update|reset|clear|read|load|save)$/;

export const LINKERS = words(`
    (?<![\\p{L}\\p{N}_])(?:is|are|was|were|be|been|contains?|includes?|starts?\\swith|begins?\\swith|ends?\\s(?:with|in)|equals|quedó|quedou|como|becomes|became|reads|remains|stays|est|sont|[ée]tait|sera|vaut|devient|es|ser[áa]|ser[íi]a|vale|queda|ist|sind|lautet|wird|hei[ßs]t|bleibt|è|sono|sar[àa]|é|são|fica|zijn|wordt|luidt|це|є|буде|був)(?![\\p{L}\\p{N}_])
    ['’]s(?![\\p{L}\\p{N}_])
    (?<!\\p{L})(?:هي|هو|تكون|يكون|ستكون|سيكون|كان(?:ت)?|يصبح|أصبح(?:ت)?|היא|הוא|זה|זו|הינ[הו]|יהיה)(?!\\p{L})
    是|为|為|改成|叫做?|等于|等於|设成|設成
    은(?=\\s)|는(?=\\s)
    (?<=번호|암호|키|토큰|릿|워드)(?:이|가|를|을)(?=\\s)
    は|が
`);

export const POLISH_NAME = /^(?:has[łl]|klucz|sekret|po[śs]wiad|dane|kod)/iu;
export const SPANISH_NAME = /^(?:contrase|clave|secreto|credencial|c[óo]digo)/iu;
export const TURKISH_NAME = /^(?:[şs]ifre|parola(?!\s)|anahtar|gizli|kimlik|do[ğg]rulama)/iu;

export const CHANGES = /(?<!\p{L})(?:set|sets|setting|chang\p{L}*|reset|updat\p{L}*|switch\p{L}*|rotat\p{L}*|renam\p{L}*|replac\p{L}*|default\p{L}*|swap\p{L}*|remplac\p{L}*|sustitu\p{L}*|ersetz\p{L}*|substitu\p{L}*|sostitu\p{L}*|mis|d[ée]fini|chang[ée]\p{L}*|cambi\p{L}*|puse|gesetzt|setze|ge[äa]ndert|[äa]ndere|impost\p{L}*|alter\p{L}*|mud\p{L}*|ustawi\p{L}*|zmieni\p{L}*)(?!\p{L})/iu;

export const DETERMINER = /^(?:the|a|an|this|that|these|those|your|my|our|their|his|her|its|one|each|every|any|no|le|la|les|un|une|ce|votre|el|los|una|su|tu|der|die|das|den|dem|ein|eine|il|lo|uma|um|het|de)$/i;

export const PREDICATE = new RegExp(`^(?:${words(`
    fixed
    working
    broken
    valid
    invalid
    expired
    missing
    required
    optional
    empty
    set
    unset
    stored
    saved
    hashed
    encrypted
    checked
    validated
    refreshed
    rotated
    renewed
    updated
    changed
    reset
    correct
    incorrect
    wrong
    right
    ok
    okay
    fine
    ready
    gone
    removed
    deleted
    used
    unused
    sent
    read
    loaded
    generated
    created
    revoked
    leaked
    exposed
    protected
    safe
    secure
    weak
    strong
    long
    short
    null
    undefined
    needed
    rejected
    accepted
    verified
    handled
    cached
    encoded
    signed
    passed
    returned
    issued
    shown
    hidden
    masked
    redacted
    configured
    defined
    exported
    logged
    kept
    written
    managed
    provided
    supported
    enabled
    disabled
    done
    complete
    good
    bad
    new
    old
    different
    same
    available
    unavailable
    stale
    fresh
    mandatory
    configurable
    printed
    compared
    renamed
    added
    lived
    sensitive
    case-sensitive
    about
    visible
    ignored
    included
    excluded
    salted
    persisted
    transmitted
    scoped
    bound
    tied
    attached
    injected
    copied
    synced
    derived
    deprecated
    unchanged
    untouched
    public
    private
    local
    shared
    unique
    random
    temporary
    invalidated
    exchanged
    fetched
    processed
    envoyée?
    enregistrée?
    générée?
    renouvelée?
    masquée?
    cachée?
    guardad[ao]
    enviad[ao]
    cifrad[ao]
    generad[ao]
    renovad[ao]
    erneuert
    gesendet
    erzeugt
    gehasht
    sichtbar
    green
    enough
    expir[ée]
    valide
    invalide
    manquant
    requis
    vide
    stock[ée]
    chiffr[ée]
    caducad[ao]
    v[áa]lid[ao]
    incorrect[ao]
    correct[ao]
    requerid[ao]
    abgelaufen
    g[üu]ltig
    ung[üu]ltig
    falsch
    richtig
    leer
    gespeichert
    verschl[üu]sselt
    erforderlich
`)})$`, 'iu');

export const PURPOSE = /^(?:make|avoid|keep|get|let|fix|match|prevent|stop|allow|support|improve|reflect|be|use|show|hide|follow|include|handle|rotate|reset|change|update|revoke|renew|regenerate|generate|create|delete|remove|replace|refresh|manage|view|copy|sign|log|authenticate|connect|verify|confirm)$/i;

export const HEAD_NOUN = /^[\s-]*(?:(?:fields?|page|form|input|box|reset|resets|refresh|rotation|endpoints?|storage|store|cache|file|files|manager|managers|logic|flow|checks?|check(?:ing)?|service|parser|bucket|usage|counts?|limit|budget|window|rate|cost|estimate|length|policy|policies|rules?|strength|meter|prompt|screen|dialog|generator|column|settings?|options?|hint|link|email|attempts?|support|encryption|hashing|hash|hashes|validation|requirements?|changes?|recovery|expiry|expiration|table|database|vault|protection|authentication|auth|login|logins|sign|helper|handler|middleware|provider|scope|scopes|header|headers|cookie|cookies|variable|variables|name|names|type|types|error|errors|test|tests|point|part|thing|difference|insight|factory|class|function|method|module|component|hook|server|client|job|scanner|step|pair|ring|press|event|shortcut|binding|value|dashboard)(?![\p{L}])|の|的|页|頁|欄|フィールド|ページ|画面|화면|페이지|필드|재설정)/iu;

export const ORDINARY_AFTER_NAME = /^(?:is|are|was|were|will|would|can|could|should|must|may|might|has|have|had|does|did|do|not|never|still|also|just|gets?|got|goes|comes|stays?|remains?|lives?|needs?|matches|match|fails?|failed|works?|worked|returns?|expires?|includes?|grants?|allows?|lets|contains?|starts?|ends?|looks?|comes|into|onto|over|out|off|up|down|and|or|but|so|if|then|than|that|which|who|because|since|until|when|while|after|before|every|on|in|at|by|for|from|of|to|with|without|as|per|via|under|inside|you|we|i|they|it|he|she|there|here|now|again|below|above|instead|please|once|twice|first|only|too|yet|today|tomorrow|yesterday|pour|dans|avec|sur|et|ou|est|sont|sera|pas|ne|qui|que|para|por|y|o|con|no|se|ya|und|oder|f[üu]r|im|ist|sind|mit|zu|nicht|wird|muss|van|voor|met|niet|wordt|moet|per|e|non|[èé]|com|em|n[ãa]o|nem|w|z|i|na|dla|nie|jest|oraz|albo)$/iu;

export const BEFORE_A_VERB = /^\s+[^\s,;:()"'`]+\s+(?:has|is|was|will|should|does|did|expired|expires|still|no longer)(?!\p{L})/iu;

export const BARE_NOUN = String.raw`(?<!\p{L})(?:keys?|codes?|pin|cl[ée]|schl[üu]ssel|chiave|codice|chave|c[óo]digo|sleutel|klucz|kod|kodunuz|anahtar(?:[ıi]n[ıi]z)?|ключ|код)(?!\p{L})|مفتاح(?:ك|كم)?|رمز(?:ك|كم)?|מפתח|קוד|キー|鍵|コード|钥匙|鑰匙|키|코드`;

export const OWNED = /(?<!\p{L})(?:your|my|our|their|this|that|these|those|dein\p{L}{0,2}|ihr\p{L}{0,2}|votre|ton|ta|tu|su|sua|seu|teu|tua|tuo|jouw|je|uw|tw[óo]j\p{L}{0,2}|wasz\p{L}{0,2}|ваш\p{L}{0,2}|твій|твоя|твоє|senin|sizin)(?!\p{L})|[ıi]n[ıi]z|kodunuz|你的|您的|あなたの|당신의|مفتاحك|رمزك|שלך/iu;

const COPULA = 'is|are|was|were|be|est|sera|es|son|ser[áa]|ist|sind|wird|zijn|wordt|é|são|è|sono|sar[àa]|jest|będzie|є|буде';
export const LINK_WORD = new RegExp(`^(?:${COPULA}|will|would|should|can|may|as|for|serves|works|acts|counts|what|you|use|using|ll|s|one|value|string|word|also|now|then|indeed|actually|basically|only|the|a|an|your|my|our|their|his|her|new|current|temporary|admin|old|default|main|actual|real|secret|private|dein|deine|ihr|ihre|euer|der|die|das|neue|neues|neuer|dann|auch|als|für|votre|ton|ta|le|la|les|un|une|mon|ma|nouveau|nouvelle|comme|pour|tu|su|el|una|mi|nuestro|nueva|nuevo|como|para|o|os|as|um|uma|sua|seu|teu|nova|novo|il|lo|tua|tuo|suo|nuova|nuovo|come|per|je|jouw|uw|het|de|een|voor|nieuwe|jako|twoje|twój|wasze|wasz|nowe|nowy|ваш|ваша|твій|твоя|новий|нова|це|sizin|senin|yeni|geçici)$`, 'iu');
const POINTER = /^(?:this|that|it|here|these|those|ceci|cela|ça|voici|voilà|ce|dies(?:es|er|e)?|es|hier|esto|eso|esta|este|esa|ese|aquí|isto|isso|essa|esse|aqui|iso|questo|questa|quello|quella|ecco|dit|dat|deze|oto|це|ось|цей|ця|bu|şu|işte)$/iu;
const POINTER_BEFORE_COPULA = /^(?:das|het|o|to)$/iu;
const AFTER_SUCH_A_POINTER = new RegExp(`^(?:${COPULA}|twoje|twój|wasze|wasz|sizin|senin)$`, 'iu');
const BETWEEN_WORDS = /^[\s'’*_-]*$/;
const BEFORE_THE_NOUN = /^[\s'’*_("«“-]*$/;

// Whether a pointing word leads up to the end of the text over linking words alone. One pass over whole words: a repeated
// alternation of them backtracked exponentially.
export const pointsAhead = (before: string): boolean => {
    const found = Array.from(before.matchAll(/\p{L}+/gu));
    let next: RegExpExecArray | undefined;
    let end = before.length;
    for (let at = found.length - 1; at >= 0; at -= 1) {
        const [word] = found[at];
        const start = found[at].index;
        const gap = before.slice(start + word.length, end);
        if (!(next ? BETWEEN_WORDS : BEFORE_THE_NOUN).test(gap)) return false;
        if (POINTER.test(word) || (/^c$/i.test(word) && /^['’]/.test(gap))) return true;
        if (next && POINTER_BEFORE_COPULA.test(word) && /^\s+$/.test(gap) && AFTER_SUCH_A_POINTER.test(next[0])) return true;
        if (!LINK_WORD.test(word)) return false;
        next = found[at];
        end = start;
    }
    return false;
};

export const CJK_POINTING = /(?:这|那|這|它|以上|これ|それ|こちら|そちら|이것|그것|이게|그게|이건|그건|이거|그거|여기|هذا|هذه|ذلك|تلك|إنها|إنه|זה|זו|זאת|זוהי|זהו|הנה)(?:\s|-|は|が|も|こそ|の|あなた|新しい|です|便是|是|就|即|你|您|我|新|个|個|的|이|가|은|는|바로|당신의|새|귀하의|هي|هو|היא|הוא|[והב])*$/u;
export const POINTING_AFTER = /^[\s:]*(?:(?:is|est|ist|es|é|è|jest|は|が|就是|是|는|은)\s*)(?:(?:that|this|it|cela|ça|das|eso|esa|isso|essa|quello|quella|dat)(?!\p{L})|これ|それ|这个|那个|這個|那個|이것|그것)/iu;

export const VALUE_CUE = /^(?:use|using|used|enter|entered|type|typed|try|paste|with|chose|choose|chosen|picked|set|to|is|as|utilisez|utilise|tapez|saisissez|avec|est|usa|utiliza|escribe|introduce|con|es|verwende|nutze|benutze|gib|mit|ist|gebruik|typ|met|utilize|digite|com|é|inserisci|digita|è|użyj|wpisz|jako|jest|введіть|використайте|є|إستخدم|استخدم|أدخل|اكتب|הקלד|השתמש|הזן)$/iu;
export const VALUE_CUE_AFTER = /^(?:kullan\p{L}*|yaz[ıi]n\p{L}*|girin\p{L}*)$/iu;

export const STARTER = /^(?:i|we|you|it|use|enter|type|try|paste|set|open|run|click|log|sign|now|then|here|there|please|done|ok|okay|yes|no|sure|keep|note|also|first|next|finally|after|before|when|if|to|for|in|on|at|with|sie|du|ihr|wir|ich|vous|nous|je|tu|il|elle|yo|usted|voc[êe]|eu|io|lei|ik|jij|ty)$/i;

export const ADVERB = /^(?:not|now|still|also|already|always|never|only|no|longer|yet|then|currently|correctly|properly|again|just|being|been|automatically|either|both|likely|probably|actually|really|too|very|even|so|fully|safely|securely|short|long|case|pas|plus|encore|ya|nicht|jetzt|noch|non|n[ãa]o)$/i;

export const AFTER_PREDICATE = /^(?:and|or|but|so|because|since|until|when|if|after|before|every|on|in|at|by|for|from|to|with|without|now|again|here|there|as|than|under|inside|per|which|while|though|anymore|yet|too|yesterday|today|tonight|tomorrow|automatically|twice|once|successfully|immediately|hourly|daily|nightly|pendant|pour|dans|en|para|por|bei|im|für|seit)$/i;

export const PLACE = /^(?:in|on|at|from|inside|under|dans|en|im|bei)$/i;
export const PLACE_NOUN = /^(?:\.?env|file|folder|directory|vault|keychain|settings|environment|variables?|config(?:uration)?|database|dashboard|server|store|manager|history|repository|repo|code|logs?|header|body|url|response|request|cookie|memory|storage|email|inbox|panel|console|output|ci|secrets|fichier|coffre|archivo|datei)(?:\.[a-z]+)?$/i;
export const PROBLEM_NOUN = /^(?:problem|issue|cause|culprit|fix|same|one|reason|bug|point|thing|case)$/i;

// The predicate words that may follow the first one in ideographs or katakana. Those in kana or hangul are part of the
// run after it, and naming them twice made the match backtrack exponentially.
const WIDE_WORDS = '正し|無効|有効|期限|必要|不要|空|保存|設定|暗号化|ハッシュ|変更|間違|安全|正确|正確|错误|錯誤|无效|必填|加密|过期|過期|必需|必须|必須|可选';
export const WIDE_PREDICATE = new RegExp(
    String.raw`^\s*(?:${WIDE_WORDS}|まだ|すでに|もう|필요|만료|올바|잘못|저장|암호화|설정|유효|비어|변경)(?:${WIDE_WORDS}|[\p{Script=Hiragana}\p{Script=Hangul}的了切れ済])*\s*(?:$|[。，、！？,.!?(（])`,
    'u',
);

export const FILLER = /^(?:the|a|an|your|my|our|their|its|new|old|admin|administrator|database|db|root|user|account|server|app|temporary|temp|default|current|generated|master|here|here's|is|are|this|that|following|for|of|and|full|one|time|login|wifi|wi-fi|api|test|production|staging|le|la|les|votre|mon|nouveau|nouvelle|voici|de|du|el|su|tu|nuevo|nueva|aqu[íi]|est[áa]|del|das|der|die|ihr|dein|neue|neues|neuer|hier|ist|il|tuo|nuovo|ecco|o|seu|novo|nova|het|je|nieuwe|twoje|nowe|yeni|ваш|новий|ось)$/iu;

export const REFERS_BACK = /^\s*(?:it|it's|its|that|that's|this|value|here|they|these|(?:the|your|my|our)\s+(?:\p{L}+\s+)?(?:one|value)|el valor|c'est|il est|es|er|sie)(?=[\s:,'’])/iu;
export const GIVES_IT = /^\s*(?:use|enter|type|try|paste|copy|utilisez|utilise|tapez|usa|utiliza|verwende|nutze)(?=\s)/iu;

export const USER_NAMED = /(?<!\p{L})(?:user(?:name)?|login|admin|account|utilisateur|usuario|benutzer)(?!\p{L})/iu;

export const TYPING_CUE = /(?<!\p{L})(?:use|using|enter|entering|type|typing|try|trying|tried|with|utilisez|utilise|avec|tapez|saisissez|usa|utiliza|escribe|con|introduce|verwende|nutze|benutze|mit)(?:\s+(?:the|a|this|that|your|my|our|new|temporary|admin|le|la|el|das))*\s*$/iu;
export const PASSWORD_NAME = /^(?:pass(?:word|wd|phrase|code)s?|pwd|pin|mot\sde\spasse|mdp|contrase[ñn]a|\p{L}*(?:passwort|kennwort)|senha|wachtwoord|has[łl]\p{L}{0,3}|parola.*|[şs]ifre.*|contrasinal)$/iu;

// Lowercase words that say which one is meant, after a name: "the API key associated with your account".
export const MODIFIER = /^(?:associated|linked|assigned|belonging|listed|mentioned|specified|supplied|associée?|liée?|fournie?|indiquée?|asociad[ao]|vinculad[ao]|proporcionad[ao]|indicad[ao]|associat[ao]|collegat[ao]|fornit[ao]|associad[ao]|ligad[ao]|fornecid[ao]|facilitad[ao]|hinterlegt|zugeordnet|verknüpft|angegeben|genannt|bereitgestellt)$/u;

export const ABOUT_PASSWORD = /^(?:fields?|reset|resets|manager|managers|logins?|authentication|auth|protection|page|form|input|box|prompt|policy|policies|rules?|hashing|hash|hashes|checks?|validation|strength|requirements?|changes?|recovery|flow|screen|dialog|generator|length|column|options?|settings?|instead|again|and|or|to|for|of|in|on|is|it|you|i|we|the|a|an|your|my|this|that|when|if|so|but|with|from|by|at|as|was|has|have|are|will|can|should|must|not|works?|worked|first|only|twice|once|now|later|then|here|there|please|too|also|yet|provided|given|above|below|hint|expiry|expiration|rotation|store|storage|vault|database|table|attempts?|support|sign|link|email|encryption|based|less|file|code|you're|before|after|yesterday|today|tonight|tomorrow|already|automatically|successfully|immediately|anymore|anyway)$/i;

export const VALUE_FOLLOWS = /(?<!\p{L})(?:below|underneath|as follows|the following|ci-dessous|suivante?|a continuaci[óo]n|siguiente|unten|folgende[rsn]?|abaixo|hieronder|poniżej|aşağıda)(?!\p{L})|以下|如下|下記|次の/iu;

export const PLAIN_ANSWER = /^(?:done|yes|no|ok|okay|sure|fixed|right|thanks|perfect|great|good|ready|finished|completed?|success|oui|non|voil[àa]|termin[ée]|listo|hecho|s[íi]|fertig|erledigt|ja|nein|fatto|feito|pronto|klaar|gotowe|tamam|готово)$/iu;

export const ABOUT_SECRET = /^\s+(?:change|reset|file|cache|storage|store|service|endpoint|parser|check|handling|logic|refresh|rotation|flow|field|form|screen|manager|policy|validation)(?:\s+(?:now|still|also))?\s*$/i;
export const VERB_FORM = /^\s*(?:(?:now|still|also|not|never|being|been)\s+)*\p{Ll}+(?:ed|en|ing)\b/u;
export const CHANGED_PART = /^\s+(?:storage|store|service|cache|handling|logic|check|parser|endpoint|flow|rotation)\s/i;

export const STAND_IN = /^(?:it|that|this|these|those|which|what|who|here|there|he|she|they|one|problem|issue|bug|next|first|step|thing|cause|culprit|fix|change|error|only|also|now|still|just|not|no|then|so|and|but|or|such|same|mine|yours|how|why|when|where|if|as|well)$/i;

export const TECH_WORD = /^(?:argon2(?:id|i|d)?|sha-?\d+|md5|base(?:32|58|64)|utf-?(?:8|16|32)|oauth2|pbkdf2|[hrep]s(?:256|384|512)|ed25519|x25519|aes-?\d+(?:-gcm|-cbc)?|rsa-?\d+|i18n|a11y|l10n|k8s|s3|ec2|ipv[46]|https?[123]|es\d{4}|v\d+(?:\.\d+)*|2fa|3d|\d+(?:\.\d+)?(?:ms|s|m|h|d|kb|mb|gb|px|x|%)|[\w./\\-]+\.(?:tsx?|jsx?|mjs|json|py|rs|go|md|env|ya?ml|toml|sql|sh|css|html)(?::\d+)*)$/i;
