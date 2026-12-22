import { drawingFiles } from '../lib/drawing';
import { Excalidraw, restore } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { BinaryFiles } from '@excalidraw/excalidraw/types';
import './Drawing.css';
import { useMemo, useState } from 'react';
import { getLang, t } from '../i18n';

export default function Drawing({ json }: { json: string }) {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const dark = theme === 'dark';
  const label = dark ? t('theme.light') : t('theme.dark');
  const scene = useMemo(() => {
    try {
      const raw = JSON.parse(json);
      if (raw?.type !== 'excalidraw' || !Array.isArray(raw.elements)) return null;
      const files = drawingFiles(raw.files);
      return restore({ elements: raw.elements, files: files as BinaryFiles, appState: {
        theme: 'dark',
        viewBackgroundColor: raw.appState?.viewBackgroundColor,
      } }, null, null);
    } catch { return null; }
  }, [json]);
  if (!scene) return <p role="alert">{t('drawing.broken')}</p>;
  return (
    <div className="drawing-view" data-theme={theme}>
    <Excalidraw theme={theme} initialData={{ ...scene, scrollToContent: true }} viewModeEnabled
      langCode={getLang() === 'de' ? 'de-DE' : 'en'} validateEmbeddable={() => false} UIOptions={{ canvasActions: { toggleTheme: false, loadScene: false, saveToActiveFile: false } }} />
    <button type="button" className="drawing-theme" aria-label={label} title={label}
      onClick={() => setTheme(dark ? 'light' : 'dark')}>
      {/* SunIcon / MoonIcon from Excalidraw v0.18.1, components/icons.tsx (MIT). */}
      <svg aria-hidden="true" viewBox="0 0 20 20" width="20" height="20" fill="none"
        stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d={dark
          ? 'M10 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM10 4.167V2.5M14.167 5.833l1.166-1.166M15.833 10H17.5M14.167 14.167l1.166 1.166M10 15.833V17.5M5.833 14.167l-1.166 1.166M5 10H3.333M5.833 5.833 4.667 4.667'
          : 'M10 2.5h.328a6.25 6.25 0 0 0 6.6 10.372A7.5 7.5 0 1 1 10 2.493V2.5Z'} />
      </svg>
    </button>
    </div>
  );
}
