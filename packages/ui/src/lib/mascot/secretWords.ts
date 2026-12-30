// The words the secret scanner reads by, for every interface language. Sources of regular expressions, without flags.

const words = (list: string): string => list.trim().split(/\s*\n\s*/).join('|');

// Names of a secret in scripts written with spaces: matched as whole words.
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

// Names in scripts written without spaces, or with words glued to them: matched inside the text.
const GLUED_NAMES = words(`
    كلمة\\s(?:المرور|السر)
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

// Parts of a variable's name that make it a secret's name, as in DB_PASSWORD or apiKey.
export const SECRET_PART = /(?:password|passwd|passphrase|passcode)s?$|^(?:pwd|secrets?|token|apikey|credentials?)$/;
export const KEY_OWNER = /^(?:api|access|private|secret|client|encryption|signing|ssh|master|auth)$/;
// A function is not a value: useToken, setPassword.
export const VERB_PART = /^(?:use|get|set|is|has|create|fetch|handle|refresh|validate|verify|check|generate|render|parse|on|update|reset|clear|read|load|save)$/;

// A linking verb or particle: what follows it is the value.
export const LINKERS = words(`
    (?<![\\p{L}\\p{N}_])(?:is|are|was|were|be|been|contains?|includes?|starts?\\swith|begins?\\swith|ends?\\s(?:with|in)|equals|quedó|quedou|como|becomes|became|reads|remains|stays|est|sont|[ée]tait|sera|vaut|devient|es|ser[áa]|ser[íi]a|vale|queda|ist|sind|lautet|wird|hei[ßs]t|bleibt|è|sono|sar[àa]|é|são|fica|zijn|wordt|luidt|це|є|буде|був)(?![\\p{L}\\p{N}_])
    ['’]s(?![\\p{L}\\p{N}_])
    (?<!\\p{L})(?:هي|هو|تكون|يكون|ستكون|سيكون|كان(?:ت)?|يصبح|أصبح(?:ت)?|היא|הוא|זה|זו|הינ[הו]|יהיה)(?!\\p{L})
    是|为|為|改成|叫做?|等于|等於|设成|設成
    은(?=\\s)|는(?=\\s)
    (?<=번호|암호|키|토큰|릿|워드)(?:이|가|를|을)(?=\\s)
    は|が
`);

// Linkers that are also ordinary words elsewhere, so they count only beside a name of their own language.
export const POLISH_NAME = /^(?:has[łl]|klucz|sekret|po[śs]wiad|dane|kod)/iu;
export const SPANISH_NAME = /^(?:contrase|clave|secreto|credencial|c[óo]digo)/iu;
export const TURKISH_NAME = /^(?:[şs]ifre|parola(?!\s)|anahtar|gizli|kimlik|do[ğg]rulama)/iu;

// Verbs that give something a new value, which makes "to" a linker.
export const CHANGES = /(?<!\p{L})(?:set|sets|setting|chang\p{L}*|reset|updat\p{L}*|switch\p{L}*|rotat\p{L}*|renam\p{L}*|replac\p{L}*|default\p{L}*|swap\p{L}*|remplac\p{L}*|sustitu\p{L}*|ersetz\p{L}*|substitu\p{L}*|sostitu\p{L}*|mis|d[ée]fini|chang[ée]\p{L}*|cambi\p{L}*|puse|gesetzt|setze|ge[äa]ndert|[äa]ndere|impost\p{L}*|alter\p{L}*|mud\p{L}*|ustawi\p{L}*|zmieni\p{L}*)(?!\p{L})/iu;

export const DETERMINER = /^(?:the|a|an|this|that|these|those|your|my|our|their|his|her|its|one|each|every|any|no|le|la|les|un|une|ce|votre|el|los|una|su|tu|der|die|das|den|dem|ein|eine|il|lo|uma|um|het|de)$/i;

// Said after a linker, these describe the secret and are not it: "the token is expired".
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

// After "to", these start saying what a change was for.
export const PURPOSE = /^(?:make|avoid|keep|get|let|fix|match|prevent|stop|allow|support|improve|reflect|be|use|show|hide|follow|include|handle)$/i;

// Skipped before a predicate: "is not yet set".
export const ADVERB = /^(?:not|now|still|also|already|always|never|only|no|longer|yet|then|currently|correctly|properly|again|just|being|been|automatically|either|both|likely|probably|actually|really|too|very|even|so|fully|safely|securely|short|long|case|pas|plus|encore|ya|nicht|jetzt|noch|non|n[ãa]o)$/i;

// What may follow a predicate and leave it one: "valid for a day", but not "correct horse".
export const AFTER_PREDICATE = /^(?:and|or|but|so|because|since|until|when|if|after|before|every|on|in|at|by|for|from|to|with|without|now|again|here|there|as|than|under|inside|per|which|while|though|anymore|yet|too|yesterday|today|tonight|tomorrow|automatically|twice|once|successfully|immediately|hourly|daily|nightly|pendant|pour|dans|en|para|por|bei|im|für|seit)$/i;

export const PLACE = /^(?:in|on|at|from|inside|under|dans|en|im|bei)$/i;
// "In the vault" says where it is; "in the form x" goes on to say what it is.
export const PLACE_NOUN = /^(?:\.?env|file|folder|directory|vault|keychain|settings|environment|variables?|config(?:uration)?|database|dashboard|server|store|manager|history|repository|repo|code|logs?|header|body|url|response|request|cookie|memory|storage|email|inbox|panel|console|output|ci|secrets|fichier|coffre|archivo|datei)(?:\.[a-z]+)?$/i;
export const PROBLEM_NOUN = /^(?:problem|issue|cause|culprit|fix|same|one|reason|bug|point|thing|case)$/i;

// The same after a linker in Japanese, Chinese and Korean.
export const WIDE_PREDICATE = /^\s*(?:(?:正し|無効|有効|期限|必要|不要|空|保存|設定|暗号化|ハッシュ|変更|間違|安全|まだ|すでに|もう|正确|正確|错误|錯誤|无效|必填|加密|过期|過期|必需|必须|必須|可选|필요|만료|올바|잘못|저장|암호화|설정|유효|비어|변경)[\p{Script=Hiragana}\p{Script=Hangul}的了切れ済]*)+\s*(?:$|[。，、！？,.!?(（])/u;

// Words that may stand with a name on a line of its own, which then announces the value below.
export const FILLER = /^(?:the|a|an|your|my|our|their|its|new|old|admin|administrator|database|db|root|user|account|server|app|temporary|temp|default|current|generated|master|here|here's|is|are|this|that|following|for|of|and|full|one|time|login|wifi|wi-fi|api|test|production|staging|le|la|les|votre|mon|nouveau|nouvelle|voici|de|du|el|su|tu|nuevo|nueva|aqu[íi]|est[áa]|del|das|der|die|ihr|dein|neue|neues|neuer|hier|ist|il|tuo|nuovo|ecco|o|seu|novo|nova|het|je|nieuwe|twoje|nowe|yeni|ваш|новий|ось)$/iu;

// Words that start a sentence about what the sentence before it named.
export const REFERS_BACK = /^\s*(?:it|it's|its|that|that's|this|value|here|they|these|(?:the|your|my|our)\s+(?:\p{L}+\s+)?(?:one|value)|el valor|c'est|il est|es|er|sie)(?=[\s:,'’])/iu;
export const GIVES_IT = /^\s*(?:use|enter|type|try|paste|copy|utilisez|utilise|tapez|usa|utiliza|verwende|nutze)(?=\s)/iu;

// Beside a user name, the word after "password" is that account's.
export const USER_NAMED = /(?<!\p{L})(?:user(?:name)?|login|admin|account|utilisateur|usuario|benutzer)(?!\p{L})[^.!?]*$/iu;

// Before "password", these mean the next word is the one to type.
export const TYPING_CUE = /(?<!\p{L})(?:use|using|enter|entering|type|typing|try|trying|tried|with|utilisez|utilise|avec|tapez|saisissez|usa|utiliza|escribe|con|introduce|verwende|nutze|benutze|mit)(?:\s+(?:the|a|this|that|your|my|our|new|temporary|admin|le|la|el|das|the new))*\s*$/iu;
export const PASSWORD_NAME = /^(?:pass(?:word|wd|phrase|code)s?|pwd|pin|mot\sde\spasse|mdp|contrase[ñn]a|\p{L}*(?:passwort|kennwort)|senha|wachtwoord|has[łl]\p{L}{0,3}|parola.*|[şs]ifre.*|contrasinal)$/iu;

// After "password", these are about passwords and are not one.
export const ABOUT_PASSWORD = /^(?:fields?|reset|resets|manager|managers|logins?|authentication|auth|protection|page|form|input|box|prompt|policy|policies|rules?|hashing|hash|hashes|checks?|validation|strength|requirements?|changes?|recovery|flow|screen|dialog|generator|length|column|options?|settings?|instead|again|and|or|to|for|of|in|on|is|it|you|i|we|the|a|an|your|my|this|that|when|if|so|but|with|from|by|at|as|was|has|have|are|will|can|should|must|not|works?|worked|first|only|twice|once|now|later|then|here|there|please|too|also|yet|provided|given|above|below|hint|expiry|expiration|rotation|store|storage|vault|database|table|attempts?|support|sign|link|email|encryption|based|less|file|code|you're|before|after|yesterday|today|tonight|tomorrow|already|automatically|successfully|immediately|anymore|anyway)$/i;

// Words that say the value is written further on.
export const VALUE_FOLLOWS = /(?<!\p{L})(?:below|underneath|as follows|the following|ci-dessous|suivante?|a continuaci[óo]n|siguiente|unten|folgende[rsn]?|abaixo|hieronder|poniżej|aşağıda)(?!\p{L})|以下|如下|下記|次の/iu;

// A sentence of one word that stands for nothing.
export const PLAIN_ANSWER = /^(?:done|yes|no|ok|okay|sure|fixed|right|thanks|perfect|great|good|ready|finished|completed?|success|oui|non|voil[àa]|termin[ée]|listo|hecho|s[íi]|fertig|erledigt|ja|nein|fatto|feito|pronto|klaar|gotowe|tamam|готово)$/iu;

// "The password file is ignored": the sentence is about the file, when a verb's form follows.
export const ABOUT_SECRET = /^\s+(?:change|reset|file|cache|storage|store|service|endpoint|parser|check|handling|logic|refresh|rotation|flow|field|form|screen|manager|policy|validation)(?:\s+(?:now|still|also))?\s*$/i;
export const VERB_FORM = /^\s*(?:(?:now|still|also|not|never|being|been)\s+)*\p{Ll}+(?:ed|en|ing)\b/u;
// "Switched the token storage to cookies": what is changed is not the secret.
export const CHANGED_PART = /^\s+(?:storage|store|service|cache|handling|logic|check|parser|endpoint|flow|rotation)\s/i;

// Words before "is the password" that do not stand for the password itself.
export const STAND_IN = /^(?:it|that|this|these|those|which|what|who|here|there|he|she|they|one|problem|issue|bug|next|first|step|thing|cause|culprit|fix|change|error|only|also|now|still|just|not|no|then|so|and|but|or|such|same|mine|yours|how|why|when|where|if|as|well)$/i;

// Letters with digits that name a technique, not a value.
export const TECH_WORD = /^(?:argon2(?:id|i|d)?|sha-?\d+|md5|base(?:32|58|64)|utf-?(?:8|16|32)|oauth2|pbkdf2|[hrep]s(?:256|384|512)|ed25519|x25519|aes-?\d+(?:-gcm|-cbc)?|rsa-?\d+|i18n|a11y|l10n|k8s|s3|ec2|ipv[46]|https?[123]|es\d{4}|v\d+(?:\.\d+)*|2fa|3d|\d+(?:\.\d+)?(?:ms|s|m|h|d|kb|mb|gb|px|x|%)|[\w./\\-]+\.(?:tsx?|jsx?|mjs|json|py|rs|go|md|env|ya?ml|toml|sql|sh|css|html)(?::\d+)*)$/i;
