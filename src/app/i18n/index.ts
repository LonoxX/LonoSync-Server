import { createElement, Fragment, useSyncExternalStore, type ReactNode } from 'react';
import en from './en';
import de from './de';

export type MessageKey = keyof typeof en;
export type Messages = Record<MessageKey, string>;
export type Lang = 'en' | 'de';
export const LANGS: readonly Lang[] = ['en', 'de'];

const MESSAGES: Record<Lang, Messages> = { en, de };
const STORAGE_KEY = 'lonosync.lang';

export function detectLang(stored: string | null | undefined, languages: readonly string[] | undefined): Lang {
  if (stored && (LANGS as readonly string[]).includes(stored)) return stored as Lang;
  for (const l of languages ?? []) {
    const base = l.toLowerCase().split('-')[0];
    if ((LANGS as readonly string[]).includes(base)) return base as Lang;
  }
  return 'en';
}

function readStored(): string | null {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

function browserLanguages(): readonly string[] | undefined {
  const nav = globalThis.navigator;
  if (!nav) return undefined;
  return nav.languages?.length ? nav.languages : nav.language ? [nav.language] : undefined;
}

let current: Lang = detectLang(readStored(), browserLanguages());
const listeners = new Set<() => void>();

function applyDocument(): void {
  if (typeof document !== 'undefined') document.documentElement.lang = current;
}
applyDocument();

export function getLang(): Lang {
  return current;
}

export function storedLang(): Lang | null {
  const s = readStored();
  return s && (LANGS as readonly string[]).includes(s) ? (s as Lang) : null;
}

// null follows the browser language again.
export function setLang(lang: Lang | null): void {
  try {
    if (lang) globalThis.localStorage?.setItem(STORAGE_KEY, lang);
    else globalThis.localStorage?.removeItem(STORAGE_KEY);
  } catch {
  }
  const next = lang ?? detectLang(null, browserLanguages());
  if (next === current) return;
  current = next;
  applyDocument();
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLang(): Lang {
  return useSyncExternalStore(subscribe, getLang, getLang);
}

export function locale(): string {
  const regional = browserLanguages()?.find((l) => l.toLowerCase().split('-')[0] === current);
  try {
    if (regional) return Intl.getCanonicalLocales(regional)[0];
  } catch {
  }
  return current === 'de' ? 'de-DE' : 'en-US';
}

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  const text = MESSAGES[current][key] ?? en[key];
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (Object.hasOwn(vars, name) ? String(vars[name]) : match));
}

export function tn(key: MessageKey, plural: MessageKey, count: number, vars?: Record<string, string | number>): string {
  return t(count === 1 ? key : plural, { count: count.toLocaleString(locale()), ...vars });
}

export function tx(key: MessageKey, vars: Record<string, ReactNode>): ReactNode {
  const parts = t(key).split(/\{(\w+)\}/g);
  return createElement(Fragment, null, ...parts.map((p, i) => (i % 2 === 0 ? p : Object.hasOwn(vars, p) ? vars[p] : `{${p}}`)));
}
