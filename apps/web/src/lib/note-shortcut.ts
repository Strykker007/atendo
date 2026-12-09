/**
 * Atalho da nota interna: Ctrl+Option+N no Mac, Ctrl+Alt+N no resto (docs/08-frontend.md).
 * Era Alt+N, mas no Mac Option+N é a tecla do til (ã, õ) — atrapalhava escrever "não".
 * Com o Ctrl junto não sai caractere, e não é atalho do navegador (Ctrl+Shift+N abre a anônima).
 * `code`, não `key`: independe do layout do teclado.
 */
export function isNoteShortcut(e: Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey' | 'code'>) {
  return e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey && e.code === 'KeyN';
}

/** Rótulo para títulos e dicas: "⌃⌥N" no Mac, "Ctrl+Alt+N" no resto. */
export function noteShortcutLabel() {
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  return mac ? '⌃⌥N' : 'Ctrl+Alt+N';
}
