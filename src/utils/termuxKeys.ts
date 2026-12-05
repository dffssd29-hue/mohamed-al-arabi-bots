export type TermuxExtraKeyId =
  | 'ESC'
  | 'SLASH'
  | 'MINUS'
  | 'HOME'
  | 'UP'
  | 'END'
  | 'PGUP'
  | 'TAB'
  | 'CTRL'
  | 'ALT'
  | 'LEFT'
  | 'DOWN'
  | 'RIGHT'
  | 'PGDN'
  | 'PIPE'
  | 'TILDE'
  | 'CTRL_C'
  | 'CTRL_D'
  | 'CTRL_L';

export interface TermuxModifiers {
  ctrl: boolean;
  alt: boolean;
}

export function encodeTermuxExtraKey(
  keyId: TermuxExtraKeyId,
  modifiers: TermuxModifiers = { ctrl: false, alt: false }
): string {
  const prefixAlt = (seq: string) => (modifiers.alt ? `\x1b${seq}` : seq);

  switch (keyId) {
    case 'ESC':
      return '\x1b';
    case 'TAB':
      return '\t';
    case 'SLASH':
      return modifiers.ctrl ? '\x1f' : prefixAlt('/');
    case 'MINUS':
      return prefixAlt('-');
    case 'PIPE':
      return prefixAlt('|');
    case 'TILDE':
      return prefixAlt('~');
    case 'HOME':
      return '\x1b[H';
    case 'END':
      return '\x1b[F';
    case 'PGUP':
      return '\x1b[5~';
    case 'PGDN':
      return '\x1b[6~';
    case 'UP':
      return modifiers.ctrl ? '\x1b[1;5A' : modifiers.alt ? '\x1b[1;3A' : '\x1b[A';
    case 'DOWN':
      return modifiers.ctrl ? '\x1b[1;5B' : modifiers.alt ? '\x1b[1;3B' : '\x1b[B';
    case 'RIGHT':
      return modifiers.ctrl ? '\x1b[1;5C' : modifiers.alt ? '\x1b[1;3C' : '\x1b[C';
    case 'LEFT':
      return modifiers.ctrl ? '\x1b[1;5D' : modifiers.alt ? '\x1b[1;3D' : '\x1b[D';
    case 'CTRL_C':
      return '\x03';
    case 'CTRL_D':
      return '\x04';
    case 'CTRL_L':
      return '\x0c';
    case 'CTRL':
    case 'ALT':
    default:
      return '';
  }
}

export function applyStickyModifiersToInput(
  data: string,
  modifiers: TermuxModifiers
): { payload: string; consumed: boolean } {
  if (!modifiers.ctrl && !modifiers.alt) {
    return { payload: data, consumed: false };
  }
  if (!data) {
    return { payload: '', consumed: false };
  }

  // Only transform single printable keypresses when sticky CTRL/ALT is armed
  if (data.length === 1) {
    let ch = data;
    const code = ch.charCodeAt(0);
    if (modifiers.ctrl) {
      if ((code >= 97 && code <= 122) || (code >= 65 && code <= 90)) {
        ch = String.fromCharCode(ch.toUpperCase().charCodeAt(0) & 0x1f);
      } else if (ch === '@' || ch === ' ') {
        ch = '\x00';
      } else if (ch === '[' || ch === '\\' || ch === ']' || ch === '^' || ch === '_') {
        ch = String.fromCharCode(code & 0x1f);
      }
    }
    if (modifiers.alt) {
      ch = `\x1b${ch}`;
    }
    return { payload: ch, consumed: true };
  }

  return { payload: data, consumed: false };
}
