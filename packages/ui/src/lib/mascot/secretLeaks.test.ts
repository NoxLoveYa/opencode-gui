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
];

test('ordinary talk about passwords, tokens and keys loses no word', () => {
    const lost = ORDINARY.filter((sentence) => scanWhole(sentence).map(showHidden).join(' ') !== sentence);
    expect(lost).toEqual([]);
});

// A pattern that starts over at every mark of a long run takes half a minute on these.
test('a long run of one mark is read in time linear in its length', () => {
    const run = 64 * 1024;
    const hostile = [`http://${'.'.repeat(run)}a`, `password a${'.'.repeat(run)}a`, `see http://a${')'.repeat(run)}`, `password ${'|'.repeat(run)}`];
    const started = performance.now();
    for (const text of hostile) scanWhole(text);
    expect(performance.now() - started).toBeLessThan(5000);
});
