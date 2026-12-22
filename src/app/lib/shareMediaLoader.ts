import { getPublicNoteShareMedia } from '../api';
import { decryptShareMediaPart } from '../crypto';
import { mediaElement, safeMediaMime, type ShareMediaEntry } from './shareMedia';
import { t } from '../i18n';

const MEDIA_CONCURRENCY = 3;

export function fillMediaSlots(
  root: HTMLElement,
  token: string,
  key: string,
  entryFor: (slot: HTMLElement) => ShareMediaEntry | undefined,
): () => void {
  const slots = Array.from(root.querySelectorAll<HTMLElement>('span.lonosync-media'));
  const controller = new AbortController();
  let cancelled = false;
  const urls: string[] = [];
  const cache = new Map<string, Promise<string>>();

  const load = (entry: ShareMediaEntry): Promise<string> => {
    const identity = JSON.stringify([entry.mime, entry.parts]);
    let p = cache.get(identity);
    if (!p) {
      p = (async () => {
        const parts: Uint8Array[] = [];
        for (const id of entry.parts) parts.push(await decryptShareMediaPart(await getPublicNoteShareMedia(token, id, controller.signal), key, id));
        if (cancelled) throw new Error();
        const url = URL.createObjectURL(new Blob(parts as BlobPart[], { type: safeMediaMime(entry.mime) }));
        urls.push(url);
        return url;
      })();
      cache.set(identity, p);
    }
    return p;
  };

  const fill = async (slot: HTMLElement) => {
    const entry = entryFor(slot);
    if (!Array.isArray(entry?.parts)) return;
    slot.textContent = t('media.loading', { name: entry.name });
    slot.classList.add('lonosync-media-pending');
    try {
      const url = await load(entry);
      if (cancelled) return;
      const page = slot.dataset.page;
      const src = safeMediaMime(entry.mime) === 'application/pdf' && page && /^[1-9]\d{0,5}$/.test(page) ? url + '#page=' + page : url;
      slot.replaceChildren(mediaElement(document, entry, src, slot.dataset.size ?? ''));
      slot.classList.remove('lonosync-media-pending');
    } catch {
      if (cancelled) return;
      slot.textContent = t('media.failed', { name: entry.name });
      slot.setAttribute('role', 'alert');
      slot.classList.replace('lonosync-media-pending', 'lonosync-media-error');
    }
  };

  if (slots.length > 0) {
    void (async () => {
      const queue = [...slots];
      await Promise.all(
        Array.from({ length: Math.min(MEDIA_CONCURRENCY, queue.length) }, async () => {
          for (let slot = queue.shift(); slot && !cancelled; slot = queue.shift()) await fill(slot);
        }),
      );
    })();
  }

  return () => {
    cancelled = true;
    controller.abort();
    urls.forEach((u) => URL.revokeObjectURL(u));
  };
}
