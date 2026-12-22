import LZString from 'lz-string';
import { DisplayError } from './errors';
import { t } from '../i18n';

export function drawingJSON(source: string, title: string, format?: string): string | null {
  const front = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source);
  const drawing = format === 'excalidraw' || /\.excalidraw(?:\.md)?$/i.test(title) ||
    Boolean(front && /^excalidraw-plugin:/m.test(front[1]));
  if (!drawing) return null;
  if (source.trimStart().startsWith('{')) return source;
  const block = /^#{1,2} Drawing[ \t]*\r?\n\s*```(compressed-json|json)[ \t]*\r?\n([\s\S]*?)^```/m.exec(source);
  if (!block) throw new DisplayError(t('drawing.missing'));
  return block[1] === 'json' ? block[2] : LZString.decompressFromBase64(block[2].replace(/\s/g, ''));
}

export function drawingFiles(files: unknown) {
  return Object.fromEntries(Object.entries(files ?? {}).filter(([, file]) => {
    const url = (file as { dataURL?: unknown })?.dataURL;
    return typeof url === 'string' && /^data:image\/(png|jpeg|gif|webp|avif|bmp);base64,/i.test(url);
  }));
}
