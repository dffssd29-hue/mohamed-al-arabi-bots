import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStickyModifiersToInput, encodeTermuxExtraKey } from './termuxKeys';

test('encodes standard Termux extra keys to ANSI/VT100 sequences', () => {
  assert.equal(encodeTermuxExtraKey('ESC'), '\x1b');
  assert.equal(encodeTermuxExtraKey('TAB'), '\t');
  assert.equal(encodeTermuxExtraKey('UP'), '\x1b[A');
  assert.equal(encodeTermuxExtraKey('DOWN'), '\x1b[B');
  assert.equal(encodeTermuxExtraKey('RIGHT'), '\x1b[C');
  assert.equal(encodeTermuxExtraKey('LEFT'), '\x1b[D');
  assert.equal(encodeTermuxExtraKey('HOME'), '\x1b[H');
  assert.equal(encodeTermuxExtraKey('END'), '\x1b[F');
  assert.equal(encodeTermuxExtraKey('PGUP'), '\x1b[5~');
  assert.equal(encodeTermuxExtraKey('PGDN'), '\x1b[6~');
  assert.equal(encodeTermuxExtraKey('CTRL_C'), '\x03');
  assert.equal(encodeTermuxExtraKey('CTRL_D'), '\x04');
  assert.equal(encodeTermuxExtraKey('CTRL_L'), '\x0c');
});

test('sticky CTRL and ALT modifiers transform single character inputs', () => {
  assert.deepEqual(
    applyStickyModifiersToInput('c', { ctrl: true, alt: false }),
    { payload: '\x03', consumed: true }
  );
  assert.deepEqual(
    applyStickyModifiersToInput('d', { ctrl: true, alt: false }),
    { payload: '\x04', consumed: true }
  );
  assert.deepEqual(
    applyStickyModifiersToInput('l', { ctrl: true, alt: false }),
    { payload: '\x0c', consumed: true }
  );
  assert.deepEqual(
    applyStickyModifiersToInput('b', { ctrl: false, alt: true }),
    { payload: '\x1bb', consumed: true }
  );
  assert.deepEqual(
    applyStickyModifiersToInput('ls -la', { ctrl: true, alt: false }),
    { payload: 'ls -la', consumed: false }
  );
});
