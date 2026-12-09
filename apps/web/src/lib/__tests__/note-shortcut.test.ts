import { describe, expect, it } from 'vitest';
import { isNoteShortcut } from '../note-shortcut';

const k = (o: Partial<Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey' | 'code'>>) => ({ ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, code: 'KeyN', ...o });

describe('atalho da nota interna', () => {
  it('Ctrl+Alt+N (⌃⌥N no Mac) alterna', () => expect(isNoteShortcut(k({ ctrlKey: true, altKey: true }))).toBe(true));
  it('Option+N sozinho (til do Mac: "não") não dispara', () => expect(isNoteShortcut(k({ altKey: true }))).toBe(false));
  it('Ctrl+Shift+N (janela anônima) não dispara', () => expect(isNoteShortcut(k({ ctrlKey: true, shiftKey: true }))).toBe(false));
  it('outra tecla não dispara', () => expect(isNoteShortcut(k({ ctrlKey: true, altKey: true, code: 'KeyM' }))).toBe(false));
});
