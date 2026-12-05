import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOfflineBotStatus,
  isStarterPlaceholderScript,
  mapBotIpcEventToSessionUpdate,
  normalizeBotPairingCode,
  parseBotStdoutLine,
  resolvePublishedBotEntry,
} from './botRuntime';

test('detects unmodified DevPortal starter templates vs real bot files', () => {
  assert.equal(
    isStarterPlaceholderScript('index.js', "// MyBot\nconsole.log('تم تشغيل MyBot بنجاح.');\n"),
    true
  );
  assert.equal(
    isStarterPlaceholderScript('main.py', '# MyBot\nprint("تم تشغيل MyBot بنجاح عبر Python 3")\n'),
    true
  );
  assert.equal(
    isStarterPlaceholderScript(
      'whatsapp.js',
      "const makeWASocket = require('@whiskeysockets/baileys').default;\nconsole.log('bot');\n"
    ),
    false
  );
  assert.equal(isStarterPlaceholderScript('index.js', '   \n  '), true);
});

test('resolves custom bot entry files over unmodified starter index.js', () => {
  const entry = resolvePublishedBotEntry(
    [
      { path: 'package.json', content: '{"main":"index.js"}' },
      { path: 'index.js', content: "// TestBot\nconsole.log('تم تشغيل TestBot بنجاح.');\n" },
      { path: 'whatsapp.js', content: "const makeWASocket = require('@whiskeysockets/baileys');\n" },
    ],
    'index.js'
  );
  assert.equal(entry, 'whatsapp.js');

  const editedMain = resolvePublishedBotEntry(
    [
      { path: 'index.js', content: "import makeWASocket from '@whiskeysockets/baileys';\nmakeWASocket({});\n" },
      { path: 'whatsapp.js', content: "console.log('helper');\n" },
    ],
    'index.js'
  );
  assert.equal(editedMain, 'index.js');

  const fallbackStarter = resolvePublishedBotEntry(
    [{ path: 'index.js', content: "// Starter\nconsole.log('تم تشغيل Starter بنجاح.');\n" }],
    'index.js'
  );
  assert.equal(fallbackStarter, 'index.js');
});

test('normalizes pairing codes and parses structured stdout markers', () => {
  assert.equal(normalizeBotPairingCode('abcd1234'), 'ABCD-1234');
  assert.equal(normalizeBotPairingCode('xy99-8877'), 'XY99-8877');

  assert.deepEqual(parseBotStdoutLine('PAIRING_CODE:ab12cd34'), {
    type: 'pairing_code',
    code: 'ab12cd34',
  });
  assert.deepEqual(parseBotStdoutLine('\u001b[32mPAIRING_CODE: 9988-7766\u001b[0m'), {
    type: 'pairing_code',
    code: '9988-7766',
  });
  assert.deepEqual(parseBotStdoutLine('QR_CODE: 2@sample-qr-payload'), {
    type: 'qr',
    qr: '2@sample-qr-payload',
    explicit: true,
  });
  assert.deepEqual(parseBotStdoutLine('STATUS: active'), {
    type: 'status',
    status: 'active',
  });
  assert.deepEqual(parseBotStdoutLine('STATUS: logged_out'), {
    type: 'status',
    status: 'logged_out',
  });
  assert.deepEqual(parseBotStdoutLine('__WA_EVENT__:{"type":"status","status":"connected"}'), {
    type: 'status',
    status: 'connected',
    message: undefined,
    pairingCode: undefined,
    qr: undefined,
  });
  assert.equal(parseBotStdoutLine('normal log output'), null);
});

test('maps bot IPC events strictly without generating codes on platform side', () => {
  const pairingPatch = mapBotIpcEventToSessionUpdate(
    { type: 'pairing_code', code: '12345678' },
    'pairing'
  );
  assert.equal(pairingPatch?.status, 'awaiting_pairing');
  assert.equal(pairingPatch?.pairingCode, '1234-5678');

  // Pre-pairing implicit QR must be ignored while linkMethod === 'pairing'
  assert.equal(
    mapBotIpcEventToSessionUpdate({ type: 'qr', qr: 'raw-qr-string' }, 'pairing'),
    null
  );

  // Explicit QR or qr mode maps to awaiting_qr
  const qrPatch = mapBotIpcEventToSessionUpdate({ type: 'qr', qr: 'raw-qr-string' }, 'qr');
  assert.equal(qrPatch?.status, 'awaiting_qr');
  assert.equal(qrPatch?.rawQr, 'raw-qr-string');

  const connectedPatch = mapBotIpcEventToSessionUpdate(
    { type: 'status', status: 'active' },
    'pairing'
  );
  assert.equal(connectedPatch?.status, 'connected');
  assert.equal(connectedPatch?.pairingCode, '');
  assert.equal(connectedPatch?.qrDataUrl, '');

  const offline = buildOfflineBotStatus();
  assert.equal(offline.status, 'disconnected');
  assert.equal(offline.pairingCode, '');
  assert.equal(offline.qrDataUrl, '');
  assert.equal(offline.statusMessage, 'البوت غير متصل');
});

test('assigns distinct Linux UID and hostname per user and session and preserves emitted codes on clean exit', async () => {
  const { computeContainerUid, computeContainerHostname, shouldPreserveAwaitingCodeOnExit } = await import(
    './botRuntime'
  );
  const u1 = computeContainerUid(1);
  const u2 = computeContainerUid(2);
  assert.notEqual(u1, u2);
  assert.ok(u1 > 100000 && u2 > 100000);
  assert.equal(computeContainerHostname(1, 5), 'bot-u1-s5');
  assert.equal(computeContainerHostname(2, 5), 'bot-u2-s5');
  assert.equal(shouldPreserveAwaitingCodeOnExit('awaiting_pairing', 0, false), true);
  assert.equal(shouldPreserveAwaitingCodeOnExit('awaiting_qr', 0, false), true);
  assert.equal(shouldPreserveAwaitingCodeOnExit('awaiting_pairing', 1, false), false);
  assert.equal(shouldPreserveAwaitingCodeOnExit('awaiting_pairing', 0, true), false);
  assert.equal(shouldPreserveAwaitingCodeOnExit('generating_code', 0, false), false);
});

test('maps pairing/code mode to METHOD=code and isolates session keys per user and project', async () => {
  const {
    normalizeRequestedLinkMethod,
    toSandboxMethodMode,
    buildIsolatedSessionKey,
  } = await import('./botRuntime');

  assert.equal(normalizeRequestedLinkMethod('code'), 'pairing');
  assert.equal(normalizeRequestedLinkMethod('pairing'), 'pairing');
  assert.equal(normalizeRequestedLinkMethod('qr'), 'qr');
  assert.equal(normalizeRequestedLinkMethod(undefined, 'qr'), 'qr');

  assert.equal(toSandboxMethodMode('pairing'), 'code');
  assert.equal(toSandboxMethodMode('qr'), 'qr');

  assert.equal(buildIsolatedSessionKey(3, 11), '3_11');
  assert.equal(buildIsolatedSessionKey(4, 11), '4_11');
  assert.notEqual(buildIsolatedSessionKey(3, 11), buildIsolatedSessionKey(4, 11));
});


