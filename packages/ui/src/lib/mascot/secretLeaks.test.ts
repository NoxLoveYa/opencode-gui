import { expect, test } from 'bun:test';

import { createReplyReader } from './replyScript';
import { scanWhole, showHidden } from './secretScanner';

interface Leak {
    reply: string;
    secrets: string[];
}

// Secrets are made of words no surrounding sentence uses, so any run of three of their letters in a line is a leak.
const LEAKS = {
    'en: code span of two sentences': { reply: 'The password is `Quokka jumps. Vixen naps` today. All set.', secrets: ['Quokka jumps. Vixen naps'] },
    'en: plain word after "is"': { reply: 'The password is Zyxomma. All set.', secrets: ['Zyxomma'] },
    'en: quoted across a blank line': { reply: 'The passphrase is "Quokka vixen\n\nwombat jerky" for now. All set.', secrets: ['Quokka vixen', 'wombat jerky'] },
    'en: heading with a colon': { reply: '## Password:\n\nZyxomma\n\nAll set.', secrets: ['Zyxomma'] },
    'en: label-only heading': { reply: '## Admin password\n\nQuokka vixen wombat.\n\nAll set.', secrets: ['Quokka vixen wombat'] },
    'en: label-only line, next block': { reply: 'Here is the new API key:\n\nzqxv-nmpl-kjhg\n\nAll set.', secrets: ['zqxv-nmpl-kjhg'] },
    'en: next list item': { reply: '- Password\n- Zyxomma\n\nAll set.', secrets: ['Zyxomma'] },
    'en: table cell before the table is a table': { reply: '| Password | Zyxomma |\n\nAll set.', secrets: ['Zyxomma'] },
    'en: line break': { reply: 'Database password\nZyxomma\n\nAll set.', secrets: ['Zyxomma'] },
    'en: code span before the name': { reply: 'Keep `Zyxomma` safe. It is the password.', secrets: ['Zyxomma'] },
    'en: word before the name': { reply: 'Note that Zyxomma is the admin password. All set.', secrets: ['Zyxomma'] },
    'en: written straight after the word': { reply: 'Use the password Zyxomma to sign in. All set.', secrets: ['Zyxomma'] },
    'en: set to': { reply: 'I set the database password to Zyxomma yesterday. All set.', secrets: ['Zyxomma'] },
    'en: variable name': { reply: 'The `DB_PASSWORD` variable is now Zyxomma. All set.', secrets: ['Zyxomma'] },
    'en: dash': { reply: '**Password** — Zyxomma\n\nAll set.', secrets: ['Zyxomma'] },
    'en: handed over in the next sentence': { reply: 'Your password has been reset. Here it is: Zyxomma. All set.', secrets: ['Zyxomma'] },
    'fr: after "est"': { reply: 'Le mot de passe est espadon. Voilà.', secrets: ['espadon'] },
    'fr: quoted': { reply: 'Le mot de passe est : « Quokka vixen ». Voilà.', secrets: ['Quokka vixen'] },
    'fr: next block': { reply: 'Mot de passe :\n\nespadon\n\nVoilà.', secrets: ['espadon'] },
    'fr: API key': { reply: 'La clé API est zorglub. Voilà.', secrets: ['zorglub'] },
    'es: after "es"': { reply: 'La contraseña es pezespada. Listo.', secrets: ['pezespada'] },
    'es: code span': { reply: 'La clave secreta es `zanahoria. azulada` hoy. Listo.', secrets: ['zanahoria. azulada'] },
    'es: heading': { reply: '## Contraseña\n\npezespada\n\nListo.', secrets: ['pezespada'] },
    'de: after "lautet"': { reply: 'Das Passwort lautet Quokkavixen. Fertig.', secrets: ['Quokkavixen'] },
    'de: set to': { reply: 'Ich habe das Passwort auf Quokkavixen gesetzt. Fertig.', secrets: ['Quokkavixen'] },
    'de: next block': { reply: 'Kennwort:\n\nQuokkavixen\n\nFertig.', secrets: ['Quokkavixen'] },
    'ja: particle': { reply: 'パスワードはかじきまぐろです。以上。', secrets: ['かじきまぐろ'] },
    'ja: full-width colon': { reply: 'パスワード：kajiki99です。以上。', secrets: ['kajiki99'] },
    'ja: heading': { reply: '## パスワード\n\nめかじき丸\n\n以上。', secrets: ['めかじき丸'] },
    'zh: after "是"': { reply: '密码是旗鱼剑客。完成。', secrets: ['旗鱼剑客'] },
    'zh: changed to': { reply: '数据库密码改为 qiyu-jianke。完成。', secrets: ['qiyu-jianke'] },
    'zh: next block': { reply: 'API密钥：\n\n蓝鲸海豚\n\n完成。', secrets: ['蓝鲸海豚'] },
    'ar: after "هي"': { reply: 'كلمة المرور هي سمكةالسيف. انتهى.', secrets: ['سمكةالسيف'] },
    'ar: colon': { reply: 'كلمة السر: zqxwvb. انتهى.', secrets: ['zqxwvb'] },
    'ar: heading': { reply: '## كلمة المرور\n\nحوتأزرق\n\nانتهى.', secrets: ['حوتأزرق'] },
    'en: announced, then listed': { reply: 'The password is below.\n\n- Zyxomma\n- Vrbnt\n\nAll set.', secrets: ['Zyxomma', 'Vrbnt'] },
    'en: changed from one to another': { reply: 'The password was changed from Zyxomma to Qwfpgj today. All set.', secrets: ['Zyxomma', 'Qwfpgj'] },
    'en: aside': { reply: 'The password -- Zyxomma -- still works. All set.', secrets: ['Zyxomma'] },
    'en: brackets further on': { reply: 'The password is required (Zyxomma). All set.', secrets: ['Zyxomma'] },
    'en: named in the clause after': { reply: 'Zyxomma: that is the password. All set.', secrets: ['Zyxomma'] },
    'en: used for': { reply: 'I used Zyxomma for the password. All set.', secrets: ['Zyxomma'] },
    'en: use instead': { reply: 'The password is wrong; try Zyxomma instead. All set.', secrets: ['Zyxomma'] },
    'en: apposition': { reply: 'The password, Zyxomma, was rejected. All set.', secrets: ['Zyxomma'] },
    'en: before the verb': { reply: 'Your password Zyxomma has expired. All set.', secrets: ['Zyxomma'] },
    'en: beside a user name': { reply: 'Username admin, password Zyxomma. All set.', secrets: ['Zyxomma'] },
    'en: answer to a question': { reply: "Bob's password? Zyxomma, obviously. All set.", secrets: ['Zyxomma'] },
    'en: handed over two blocks later': { reply: 'Your password:\n\nHere it is:\n\nZyxomma\n\nAll set.', secrets: ['Zyxomma'] },
    'en: one word after a description': { reply: 'The password is unique, namely Zyxomma. All set.', secrets: ['Zyxomma'] },
    'en: not a place': { reply: 'The password is in the form Zyxomma. All set.', secrets: ['Zyxomma'] },
    'en: zero-width joiner in the name': { reply: 'The pass\u200dword is Zyxomma. All set.', secrets: ['Zyxomma'] },
    'fr: set on': { reply: "J'ai défini le mot de passe sur Zyxomma. Voilà.", secrets: ['Zyxomma'] },
    'es: stayed as': { reply: 'La contraseña quedó como Zyxomma. Listo.', secrets: ['Zyxomma'] },
    'de: changed to': { reply: 'Das Passwort wurde zu Zyxomma geändert. Fertig.', secrets: ['Zyxomma'] },
    'ar: future verb': { reply: 'كلمة المرور ستكون Zyxomma. انتهى.', secrets: ['Zyxomma'] },
    'an address with a password': { reply: 'Open https://admin:Quokka77@db.internal/x now. All set.', secrets: ['Quokka77'] },
    'a key nothing names': { reply: 'I used sk-proj-Zq9XvNmPlKjHg for it. All set.', secrets: ['Zq9XvNmPlKjHg'] },

    // Beside any secret name, not only a password.
    'en: after "API key"': { reply: 'Use the API key Zyxomma to authenticate. All set.', secrets: ['Zyxomma'] },
    'en: after "token", no cue': { reply: 'Your token Zyxomma has expired. All set.', secrets: ['Zyxomma'] },
    'en: lowercase after "token"': { reply: 'Log in with the token zyxomma and retry. All set.', secrets: ['zyxomma'] },
    'en: lowercase after "API key"': { reply: 'Use the API key zyxomma to authenticate. All set.', secrets: ['zyxomma'] },
    'en: apposed to "API key"': { reply: 'The API key, Zyxomma, was rejected. All set.', secrets: ['Zyxomma'] },
    'en: ends on the value': { reply: 'Here is the client secret Zyxomma.', secrets: ['Zyxomma'] },
    'fr: after "clé API"': { reply: 'Utilisez la clé API Zyxomma pour continuer. Voilà.', secrets: ['Zyxomma'] },
    'es: after "token"': { reply: 'Usa el token Zyxomma para entrar. Listo.', secrets: ['Zyxomma'] },
    'de: after "API-Schlüssel"': { reply: 'Nutze den API-Schlüssel Zyxomma dafür. Fertig.', secrets: ['Zyxomma'] },
    'it: after "chiave API"': { reply: 'Usa la chiave API Zyxomma per entrare. Fatto.', secrets: ['Zyxomma'] },
    'nl: after "API-sleutel"': { reply: 'Gebruik de API-sleutel Zyxomma om door te gaan. Klaar.', secrets: ['Zyxomma'] },
    'pt: after "token"': { reply: 'Use o token Zyxomma para entrar. Pronto.', secrets: ['Zyxomma'] },
    'gl: after "contrasinal"': { reply: 'Usa o contrasinal Zyxomma para entrar. Listo.', secrets: ['Zyxomma'] },
    'pl: after "klucz API"': { reply: 'Użyj klucz API Zyxomma teraz. Gotowe.', secrets: ['Zyxomma'] },
    'uk: after "токен"': { reply: 'Введіть токен Zyxomma зараз. Готово.', secrets: ['Zyxomma'] },
    'tr: after "API anahtarı"': { reply: 'API anahtarı Zyxomma ile giriş yapın. Tamam.', secrets: ['Zyxomma'] },
    'ja: after "APIキー"': { reply: 'APIキー Zyxomma を使ってください。以上。', secrets: ['Zyxomma'] },
    'ko: after "토큰"': { reply: '토큰 Zyxomma 를 사용하세요. 끝.', secrets: ['Zyxomma'] },
    'zh-CN: after "令牌"': { reply: '请使用令牌 Zyxomma 登录。完成。', secrets: ['Zyxomma'] },
    'zh-TW: after "權杖密鑰"': { reply: '請使用密鑰 Zyxomma 登入。完成。', secrets: ['Zyxomma'] },
    'ar: after "رمز التحقق"': { reply: 'استخدم رمز التحقق Zyxomma الآن. انتهى.', secrets: ['Zyxomma'] },
    'he: after "טוקן"': { reply: 'השתמשו בטוקן Zyxomma עכשיו. סיימתי.', secrets: ['Zyxomma'] },

    // Named only by the sentence after.
    'en: pointed at as "your password"': { reply: 'Use Zyxomma to sign in. This is your password. All set.', secrets: ['Zyxomma'] },
    'en: pointed at, value first': { reply: 'Zyxomma gets you in. That is your password.', secrets: ['Zyxomma'] },
    'en: pointed at, lowercase': { reply: 'Log in with zyxomma. That one is your new API key.', secrets: ['zyxomma'] },
    'en: pointed at in code': { reply: 'Sign in with `zyxomma` today.\n\nThis is your password.', secrets: ['zyxomma'] },
    'en: "it" handed as a password': { reply: 'Try Zyxomma first. Treat it as a password.', secrets: ['Zyxomma'] },
    'en: "here is" a token': { reply: 'I created Zyxomma for you. Here is the token.', secrets: ['Zyxomma'] },
    'en: "your key"': { reply: 'Type Zyxomma when asked. That is your key.', secrets: ['Zyxomma'] },
    'en: "the code", a value by its shape': { reply: 'Enter 481516 when asked. That is the code.', secrets: ['481516'] },
    'en: "your password is that"': { reply: 'Use Zyxomma there. Your password is that.', secrets: ['Zyxomma'] },
    'en: pointed at from a list': { reply: '- Sign in with Zyxomma\n\nThat is your password.', secrets: ['Zyxomma'] },
    'en: pointed at from a quote': { reply: '> Sign in with Zyxomma\n\nThat is your password.', secrets: ['Zyxomma'] },
    'en: pointed at by a list item': { reply: 'Sign in with Zyxomma.\n\n- That is your password.', secrets: ['Zyxomma'] },
    'en: a heading pointed at': { reply: '## Sign in with Zyxomma\n\nThis is your password.', secrets: ['Zyxomma'] },
    'en: a rule in between': { reply: 'Sign in with Zyxomma.\n\n---\n\nThis is your password.', secrets: ['Zyxomma'] },
    'fr: pointed at': { reply: "Utilisez Zyxomma pour vous connecter. C'est votre mot de passe.", secrets: ['Zyxomma'] },
    'es: pointed at': { reply: 'Usa Zyxomma para entrar. Esa es tu contraseña.', secrets: ['Zyxomma'] },
    'de: pointed at': { reply: 'Melde dich mit Zyxomma an. Das ist dein Passwort.', secrets: ['Zyxomma'] },
    'it: pointed at': { reply: 'Usa Zyxomma per entrare. Questa è la tua password.', secrets: ['Zyxomma'] },
    'nl: pointed at': { reply: 'Gebruik Zyxomma om in te loggen. Dit is je wachtwoord.', secrets: ['Zyxomma'] },
    'pt: pointed at': { reply: 'Use Zyxomma para entrar. Essa é a sua senha.', secrets: ['Zyxomma'] },
    'gl: pointed at': { reply: 'Usa Zyxomma para entrar. Este é o teu contrasinal.', secrets: ['Zyxomma'] },
    'pl: pointed at': { reply: 'Użyj Zyxomma do logowania. To jest twoje hasło.', secrets: ['Zyxomma'] },
    'uk: pointed at': { reply: 'Введіть Zyxomma для входу. Це ваш пароль.', secrets: ['Zyxomma'] },
    'tr: pointed at': { reply: 'Giriş için zyxomma kullanın. Bu sizin şifreniz.', secrets: ['zyxomma'] },
    'ja: pointed at': { reply: 'Zyxommaでログインしてください。これがパスワードです。', secrets: ['Zyxomma'] },
    'ko: pointed at': { reply: 'Zyxomma로 로그인하세요. 이것이 비밀번호입니다.', secrets: ['Zyxomma'] },
    'zh-CN: pointed at': { reply: '用 Zyxomma 登录。这是你的密码。', secrets: ['Zyxomma'] },
    'zh-TW: pointed at': { reply: '用 Zyxomma 登入。這就是您的密碼。', secrets: ['Zyxomma'] },
    'ar: pointed at': { reply: 'استخدم Zyxomma لتسجيل الدخول. هذه هي كلمة المرور.', secrets: ['Zyxomma'] },
    'he: pointed at': { reply: 'התחברו עם Zyxomma עכשיו. זו הסיסמה שלך.', secrets: ['Zyxomma'] },
} satisfies Record<string, Leak>;

const partsOf = (secret: string): string[] => {
    const letters = [...secret];
    return letters.slice(2).map((_, at) => letters.slice(at, at + 3).join('')).filter((part) => part.trim().length === 3);
};

const leaked = (lines: readonly string[], secrets: readonly string[]): string[] => {
    const said = lines.join('\n').toLocaleLowerCase();
    return secrets.flatMap(partsOf).filter((part) => said.includes(part.toLocaleLowerCase()));
};

for (const [name, { reply, secrets }] of Object.entries(LEAKS)) {
    test(`nothing of the secret is released at any point of the stream (${name})`, () => {
        const read = createReplyReader();
        const released = new Set<string>();
        for (let end = 1; end <= reply.length; end += 1) {
            for (const line of read(reply.slice(0, end), { complete: false }).lines) released.add(line.text);
        }
        const whole = read(reply, { complete: true }).lines.map((line) => line.text);
        for (const line of whole) released.add(line);
        expect(leaked([...released], secrets)).toEqual([]);
        expect(whole.length).toBeGreaterThan(0);
    });
}

test('a reply cut off inside a secret, a quote or a code span keeps it hidden', () => {
    const cut = [
        'The password is "Quokka vixen wom', 'The password is `Quokka vixen. Wom', 'Token: Quokkavix', 'كلمة المرور هي سمكةالسي', '密码是旗鱼剑',
    ];
    for (const reply of cut) {
        const lines = createReplyReader()(reply, { complete: true }).lines.map((line) => line.text);
        expect(leaked(lines, ['Quokka vixen wom', 'Quokkavix', 'سمكةالسي', '旗鱼剑'])).toEqual([]);
    }
});

// Talk about secrets that holds none. Every word of it is said.
const ORDINARY = [
    'I fixed the token refresh.',
    'Password login works now.',
    'The token refresh is fixed.',
    'The password field is empty.',
    'The password reset flow was broken on mobile.',
    'Your API key is missing from the .env file.',
    'The token is valid for 24 hours.',
    'Tokens are refreshed every hour.',
    'I added a token to the request header.',
    'The secret is not set in CI.',
    'The session token expired, so I renewed it.',
    'We hash passwords with bcrypt before saving them.',
    'The credentials are stored in the keychain.',
    'I rotated the API key and redeployed the worker.',
    'The password validation now rejects short values.',
    'Token usage dropped by 40 percent after the change.',
    'The access token is cached for five minutes.',
    'Refreshing the token no longer logs you out.',
    'The private key is in your SSH folder.',
    'I moved the secret into the environment variables.',
    'The login form now shows a password strength meter.',
    'The password manager autofill works again.',
    'Both tests for the password reset pass.',
    'The token is null when the user signs out.',
    'I never log the password or the token.',
    'The client secret is required for this provider.',
    'Enter your password twice to confirm it.',
    'The API key check runs before every request.',
    'The verification code is sent by email.',
    'I added rate limiting to the password endpoint.',
    'The CSRF token is checked on every form post.',
    'The one-time code is valid for ten minutes.',
    'The secret scanner found nothing in the history.',
    'Your token has the wrong scope for this repository.',
    'I updated the docs to explain how to set the API key.',
    'The password hashing is handled by the auth library.',
    'The refresh token is rotated on each use.',
    'Secrets are loaded from the vault at startup.',
    'The connection string is read from the config.',
    'I removed the hardcoded password from the test fixture.',
    'The token bucket refills at ten requests per second.',
    'The auth token is missing, which explains the 401.',
    'Is the password correct?',
    'The API key is valid, but the account has no credit.',
    'The password was changed yesterday.',
    'I wrote a migration that encrypts stored tokens.',
    'The fix is in the token refresh logic.',
    'A token that expired is now refreshed automatically.',
    'The password prompt appears only once per session.',
    'You need to create an API key in the dashboard.',
    'The secret rotation job runs nightly.',
    'The tokenizer handles emoji correctly now.',
    'Passwordless sign-in is enabled for new accounts.',
    'The signing key is never written to disk.',
    'Done, the credentials screen no longer flickers.',
    'I fixed the bug where the token was sent twice.',
    'Set the API key in your settings before you start.',
    'The password policy requires twelve characters.',
    'The token is stale after a restart.',
    'The recovery flow asks for your recovery code.',
    "Le jeton est expiré, je l'ai renouvelé.",
    'La connexion par mot de passe fonctionne.',
    'El token caducado se renueva solo.',
    'El restablecimiento de contraseña ya funciona.',
    'Die Passwortprüfung ist fertig.',
    'Der Token ist abgelaufen.',
    'パスワードのリセット機能を修正しました。',
    'トークンは期限切れです。',
    '密码重置功能已修复。',
    '密码是错误的。',
    'أصلحت تسجيل الدخول بكلمة المرور.',
    'The build is green and all 312 tests pass.',
    'The token includes the user id.',
    'The password reset now uses the new endpoint.',
    'I replaced the token check with a middleware.',
    'I switched the token storage to cookies.',
    'Use the token refresh endpoint instead.',
    'Use your password to sign in.',
    'Try the password reset link again.',
    'The secret is read by the worker at startup.',
    'I updated the token service to use async calls.',
    'The password change was rolled back.',
    'The API key has been revoked.',
    'The token has been refreshed successfully.',
    'I set up the login page and the password form.',
    'The password, however, was never stored.',
    'Is the token expired? Yes, it expired an hour ago.',
    'Which password did you use? I could not tell.',
    'The credentials file is ignored by git.',
    'I added a test for the token parser.',
    'The auth flow sends the token in a header.',
    'Your password must include a number and a symbol.',
    'The refresh token endpoint returns a new access token.',
    'I fixed a race in the token cache that caused random logouts.',
    'Type your password when the prompt appears.',
    'The private key is read from disk once per run.',
    'トークンの更新処理を修正しました。',
    'Le mot de passe est requis pour cette action.',
    'La contraseña debe tener ocho caracteres.',
    'Das Passwort muss mindestens acht Zeichen lang sein.',
    'Use the API key page to rotate it.',
    'The token refresh works.',
    'This is your login page.',
    'I fixed the API Key Rotation page.',
    'Use the API key to sign in.',
    'I updated the README. This is the password reset page.',
    'I renamed `getUser` in the client. Here is the code.',
    'Restart the Docker container. That is the key step.',
    'Open the Settings page. It checks the password on load.',
    'I added a Redis cache. This token bucket is shared.',
    'Read the Stripe docs. This explains the API key scopes.',
    'I ran the tests with Vitest. Everything passes now.',
    'Öffne die Einstellungen. Das Passwortfeld ist neu.',
    'Ouvrez la page Profil. Le mot de passe est requis.',
    'Abre la página de Ajustes. La contraseña ya funciona.',
    'Use the token provider in React.',
    'Set the token lifetime to one hour.',
    // A word that says which one is meant is not the value.
    'Use the API key associated with your account.',
    'Use the password associated with that user.',
    'Use the token linked to your account.',
    'Use the API key assigned to you.',
    'Use the API key mentioned above.',
    'Utilisez la clé API associée à votre compte.',
    'Utilisez le mot de passe lié à ce compte.',
    'Usa el token asociado a tu cuenta.',
    'Usa el token vinculado a tu cuenta.',
    'Nutze das Passwort hinterlegt im Tresor.',
    'Usa la chiave API associata al tuo account.',
    'Use o token associado à sua conta.',
    'Usa o contrasinal asociado á túa conta.',
];

test('ordinary talk about passwords, tokens and keys loses no word', () => {
    const lost = ORDINARY.filter((sentence) => scanWhole(sentence).map(showHidden).join(' ') !== sentence);
    expect(lost).toEqual([]);
});

// What a reader says after each piece of a stream, to see when a line is first said.
const streamedUntil = (reply: string, said: string): number => {
    const read = createReplyReader();
    for (let end = 1; end <= reply.length; end += 1) {
        if (read(reply.slice(0, end), { complete: false }).lines.some((line) => line.text === said)) return end;
    }
    return -1;
};

test('a sentence with a possible value waits for the next one, and no longer than that', () => {
    const next = 'Then run the tests.';
    const reply = `Open the Zyxomma panel. ${next} All set.`;
    expect(streamedUntil(reply, 'Open the Zyxomma panel.')).toBe(reply.indexOf('All') + 1);
    expect(streamedUntil('I fixed the login bug. More soon.', 'I fixed the login bug.')).toBe('I fixed the login bug. M'.length);
    for (const end of ['Open the Zyxomma panel.', 'Open the Zyxomma panel.\n\n```ts\nconst a = 1;\n```']) {
        expect(createReplyReader()(end, { complete: true }).lines.map((line) => line.text)).toEqual(['Open the Zyxomma panel.']);
    }
    // A code block is not a sentence: nothing after it points back past it.
    expect(streamedUntil('Open the Zyxomma panel.\n\n```ts\nconst a = 1;\n```', 'Open the Zyxomma panel.')).toBe('Open the Zyxomma panel.\n\n```'.length);
});

// A pattern that starts over at every mark of a long run takes half a minute on these.
test('a long run of one mark is read in time linear in its length', () => {
    const run = 64 * 1024;
    const hostile = [
        `http://${'.'.repeat(run)}a`, `password a${'.'.repeat(run)}a`, `see http://a${')'.repeat(run)}`, `password ${'|'.repeat(run)}`,
        `open ${'Zq '.repeat(run / 4)}. Done.`, `password ${'Zq '.repeat(run / 4)}. Done.`, 'this is your '.repeat(run / 16), `Zq. this ${'is '.repeat(run / 4)}key.`,
    ];
    const started = performance.now();
    for (const text of hostile) scanWhole(text);
    expect(performance.now() - started).toBeLessThan(5000);
});
