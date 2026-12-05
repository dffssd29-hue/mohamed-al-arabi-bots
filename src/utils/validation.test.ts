import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidEmail,
  normalizeEmail,
  validatePasswordStrength,
  sanitizeInternationalPhone,
  sanitizeRelativeWorkspacePath,
  parseSafeTermuxCommand,
  parseTermuxScript,
  formatPriceLabel,
  OTP_EXPIRY_MINUTES,
  OTP_EXPIRY_MS,
  OTP_MAX_ATTEMPTS,
  computeOtpExpiryDate,
  evaluateOtpRecordState,
  sanitizeBotCommands,
  matchBotCommandReply,
  getBotStatusLabel,
  getTicketStatusLabel,
} from './validation';

test('email normalization and validation', () => {
  assert.equal(normalizeEmail('  User@Example.COM '), 'user@example.com');
  assert.equal(isValidEmail('mohamed@elaraby.dev'), true);
  assert.equal(isValidEmail('invalid-email'), false);
  assert.equal(isValidEmail('user@domain'), false);
});

test('password strength validation', () => {
  assert.equal(validatePasswordStrength('1234567').valid, false);
  assert.equal(validatePasswordStrength('abcdefgh').valid, false);
  assert.equal(validatePasswordStrength('ElAraby2026').valid, true);
});

test('international WhatsApp phone sanitization', () => {
  assert.deepEqual(sanitizeInternationalPhone('+20 103-455-8764'), {
    valid: true,
    digits: '201034558764',
  });
  assert.equal(sanitizeInternationalPhone('01034558764').valid, false);
  assert.equal(sanitizeInternationalPhone('12345').valid, false);
});

test('workspace path sanitization blocks traversal', () => {
  assert.deepEqual(sanitizeRelativeWorkspacePath('/src/bot.js'), {
    valid: true,
    normalized: 'src/bot.js',
  });
  assert.equal(sanitizeRelativeWorkspacePath('../etc/passwd').valid, false);
  assert.equal(sanitizeRelativeWorkspacePath('src/../../secret').valid, false);
});

test('Termux sandbox command parser enforces allowlist and confinement', () => {
  assert.equal(parseSafeTermuxCommand('ls -la').allowed, true);
  assert.equal(parseSafeTermuxCommand('node index.js').allowed, true);
  assert.equal(parseSafeTermuxCommand('rm -rf /').allowed, false);
  assert.equal(parseSafeTermuxCommand('node -e "process.exit()"').allowed, false);
  assert.equal(parseSafeTermuxCommand('cat ../../.env').allowed, false);
  assert.equal(parseSafeTermuxCommand('cat > ../../server.ts').allowed, false);
  assert.equal(parseSafeTermuxCommand('cat > whatsapp.js').allowed, true);
  assert.equal(parseSafeTermuxCommand('cat > whatsapp.js').redirectTarget, 'whatsapp.js');
  assert.equal(parseSafeTermuxCommand('cd src').allowed, true);
  assert.equal(parseSafeTermuxCommand('cd /etc').allowed, false);
  assert.equal(parseTermuxScript('ls && whoami').allowed, false);
  assert.equal(parseTermuxScript('mkdir bots && cd bots && touch whatsapp.js').allowed, true);
  assert.equal(parseTermuxScript("cat << 'EOF' > whatsapp.js\nconsole.log('ok');\nEOF").allowed, true);
  assert.equal(
    parseTermuxScript("cat << 'EOF' > whatsapp.js\nconsole.log('ok');\nEOF").commands[0]?.writeContent,
    "console.log('ok');\n"
  );
  assert.equal(parseTermuxScript('echo "hello" > test.txt').commands[0]?.writeContent, 'hello\n');
});

test('price formatter handles free and paid projects', () => {
  assert.equal(formatPriceLabel(false, 0, 'EGP'), 'مجاني');
  assert.match(formatPriceLabel(true, 450, 'EGP'), /ج\.م/);
});

test('OTP code enforces 10-minute expiry, single-use, and max attempts', () => {
  assert.equal(OTP_EXPIRY_MINUTES, 10);
  const startMs = Date.UTC(2026, 0, 1, 12, 0, 0);
  const expiresAt = computeOtpExpiryDate(startMs);
  assert.equal(new Date(expiresAt).getTime() - startMs, OTP_EXPIRY_MS);

  // Valid at 9m 59s
  assert.equal(
    evaluateOtpRecordState({ used_at: null, expires_at: expiresAt, attempts: 0 }, startMs + 9 * 60 * 1000 + 59 * 1000)
      .valid,
    true
  );

  // Expired at 10m 00s+
  const expiredRes = evaluateOtpRecordState(
    { used_at: null, expires_at: expiresAt, attempts: 0 },
    startMs + 10 * 60 * 1000
  );
  assert.equal(expiredRes.valid, false);
  assert.equal(expiredRes.reason, 'expired');

  // Single-use blocked once used_at is set
  const reusedRes = evaluateOtpRecordState(
    { used_at: '2026-01-01 12:01:00', expires_at: expiresAt, attempts: 0 },
    startMs + 60 * 1000
  );
  assert.equal(reusedRes.valid, false);
  assert.equal(reusedRes.reason, 'used');

  // Attempts exceeded blocked
  const attemptsRes = evaluateOtpRecordState(
    { used_at: null, expires_at: expiresAt, attempts: OTP_MAX_ATTEMPTS },
    startMs + 60 * 1000
  );
  assert.equal(attemptsRes.valid, false);
  assert.equal(attemptsRes.reason, 'attempts_exceeded');
});

test('bot command sanitization, matching, and 7-state status labels work properly', () => {
  const cleaned = sanitizeBotCommands([
    { trigger: '  !Ping ', response: 'مرحباً من {bot_name}', enabled: true },
    { trigger: '!ping', response: 'duplicate ignored', enabled: true },
    { trigger: '!off', response: 'disabled', enabled: false },
    { trigger: '', response: 'empty trigger ignored', enabled: true },
  ]);
  assert.equal(cleaned.length, 2);
  assert.equal(matchBotCommandReply('!ping', cleaned, 'ElAraby Bot'), 'مرحباً من ElAraby Bot');
  assert.equal(matchBotCommandReply('!off', cleaned, 'ElAraby Bot'), null);

  assert.equal(getBotStatusLabel('disconnected').label, 'غير متصل');
  assert.equal(getBotStatusLabel('generating_code').label, 'جاري إنشاء كود الربط');
  assert.equal(getBotStatusLabel('awaiting_pairing').label, 'في انتظار الربط');
  assert.equal(getBotStatusLabel('awaiting_qr').label, 'في انتظار الربط');
  assert.equal(getBotStatusLabel('connected').label, 'متصل بنجاح');
  assert.equal(getBotStatusLabel('reconnecting').label, 'جاري إعادة الاتصال');
  assert.equal(getBotStatusLabel('error').label, 'حدث خطأ');
  assert.equal(getBotStatusLabel('stopped').label, 'متوقف');

  assert.equal(parseSafeTermuxCommand('python3 main.py').allowed, true);
  assert.equal(parseSafeTermuxCommand('python bot.py').allowed, true);
  assert.equal(parseSafeTermuxCommand('python3 -c "import os; print(os.environ)"').allowed, false);
  assert.equal(parseSafeTermuxCommand('rm temp.txt').allowed, true);
  assert.equal(parseSafeTermuxCommand('rm ../db.sqlite').allowed, false);

  assert.equal(getTicketStatusLabel('new'), 'جديدة');
  assert.equal(getTicketStatusLabel('in_review'), 'قيد المراجعة');
  assert.equal(getTicketStatusLabel('replied'), 'تم الرد');
  assert.equal(getTicketStatusLabel('closed'), 'مغلقة');
});
