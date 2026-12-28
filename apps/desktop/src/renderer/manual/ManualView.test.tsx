// @vitest-environment jsdom
/** Sicherheit und Bedienung des Handbuchfensters: Text wird nie als HTML ausgeführt, nichts führt nach außen. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildBook } from './book';
import { ManualApp } from './ManualApp';
import { rememberLanguage } from './language';
import indexHtml from '../index.html?raw';
import manualHtml from '../manual.html?raw';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom kennt kein Rollen.
Element.prototype.scrollIntoView = () => undefined;

const Hostile = [
  '# <img src=x onerror=alert(1)>',
  '<script>alert(1)</script> <iframe src="https://example.invalid"></iframe>',
  '[js](javascript:alert) [js2](javascript:alert(1)) [web](https://example.invalid/a) [file](file:///c:/x)',
  '![a](https://example.invalid/x.png) ![b](data:image/png;base64,AAAA) ![c](../bilder/../../x.png)',
  '![" onerror="alert(1)](../bilder/ok.png)',
  '| <b>x</b> |\n| --- |\n| &lt;script&gt; |',
  '- <a href="https://example.invalid">x</a>',
  '```\n<style>*{display:none}</style>\n```',
].join('\n\n');

let root: Root | null = null;
let host: HTMLElement;

function mount(sources: Record<string, string>): void {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(
      <ManualApp book={buildBook(sources)} images={new Map([['ok', 'assets/ok.png']])} />,
    );
  });
}

function goto(hash: string): void {
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
}

afterEach(() => {
  act(() => root?.unmount());
  host.remove();
  window.localStorage.clear();
  window.location.hash = '';
});

describe('Handbuchfenster', () => {
  it('zeigt rohes HTML als Text und lädt und verlinkt nichts Fremdes', () => {
    mount({ 'x/de/01-a.md': Hostile });
    const article = host.querySelector('article');
    expect(article?.querySelector('script, iframe, style, b, object')).toBeNull();
    expect([...host.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual([
      'assets/ok.png',
    ]);
    for (const element of host.querySelectorAll('*')) {
      for (const name of element.getAttributeNames()) expect(name).not.toMatch(/^on/);
    }
    for (const link of host.querySelectorAll('a')) {
      expect(link.getAttribute('href')).toMatch(/^#/);
    }
    expect(article?.textContent).toContain('<script>alert(1)</script>');
    expect(article?.textContent).toContain('<style>*{display:none}</style>');
  });

  it('wechselt das Kapitel über die Adresse, sucht und folgt der Sprache des Programms', () => {
    mount({
      'x/de/01-einstieg.md': '# Einstieg\n\nText eins.',
      'x/de/02-b.md': '# Zweites\n\n## Kanal\n\nText zwei.',
      'x/en/01-getting-started.md': '# Getting started\n\nHello.',
    });
    const chapter = () => host.querySelector('article')?.dataset['chapter'];
    expect(chapter()).toBe('01-einstieg');
    goto('#02-b#kanal');
    expect(chapter()).toBe('02-b');
    expect(host.querySelector('nav a[href="#02-b#kanal"]')).not.toBeNull();

    const field = host.querySelector<HTMLInputElement>('input[type=search]');
    if (field === null) throw new Error('no search field');
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    act(() => {
      setValue?.set?.call(field, 'eins');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelector('[role=status]')?.textContent).toBe('1 Treffer');
    expect(host.querySelector('article')?.hidden).toBe(true);
    goto('#01-einstieg');
    expect(host.querySelector('article')?.hidden).toBe(false);

    act(() => {
      rememberLanguage('en');
      window.dispatchEvent(new StorageEvent('storage', { key: 'ecad.manual.language' }));
    });
    expect(chapter()).toBe('01-getting-started');
    expect(document.title).toBe('ECAD Studio – Manual');
  });

  it('druckt per Knopf und Strg+P', () => {
    const print = vi.fn();
    window.print = print;
    mount({ 'x/de/01-a.md': '# A' });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid=manual-print]')?.click();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true }));
    });
    expect(print).toHaveBeenCalledTimes(2);
  });

  it('hat dieselbe Sicherheitsregel wie die Hauptseite', () => {
    const csp = (html: string): string | undefined =>
      /Content-Security-Policy"\s+content="([^"]*)"/.exec(html)?.[1];
    expect(csp(manualHtml)).toBeDefined();
    expect(csp(manualHtml)).toBe(csp(indexHtml));
  });
});
