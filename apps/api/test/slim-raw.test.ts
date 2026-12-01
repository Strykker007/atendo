import { describe, expect, it } from 'vitest';
import { slimRaw } from '../src/modules/conversations/slim-raw';

describe('slimRaw', () => {
  it('tira a miniatura em qualquer nível e mantém o resto', () => {
    const raw = {
      key: { id: 'X', fromMe: false },
      message: {
        imageMessage: { url: 'u', mediaKey: 'k', jpegThumbnail: 'AAAA', contextInfo: { quotedMessage: { imageMessage: { jpegThumbnail: 'BBBB', caption: 'c' } } } },
        messageContextInfo: { messageSecret: 's' },
        stickerMessage: { fileSha256: 'sha' },
      },
      interactiveReplyId: 'op1',
    };
    expect(slimRaw(raw)).toEqual({
      key: { id: 'X', fromMe: false },
      message: {
        imageMessage: { url: 'u', mediaKey: 'k', contextInfo: { quotedMessage: { imageMessage: { caption: 'c' } } } },
        messageContextInfo: { messageSecret: 's' },
        stickerMessage: { fileSha256: 'sha' },
      },
      interactiveReplyId: 'op1',
    });
  });
  it('null/undefined e listas', () => {
    expect(slimRaw(null)).toBeNull();
    expect(slimRaw(undefined)).toBeUndefined();
    expect(slimRaw([{ jpegThumbnail: 'x', a: 1 }])).toEqual([{ a: 1 }]);
  });
});
