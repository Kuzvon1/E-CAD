/**
 * Zeigt reinen Text mit Knöpfen (Diagnosevorschau, Lizenzen) in einem eigenen Fenster ohne Preload. Der Text wird
 * als Textknoten gesetzt, nie als HTML; die Knopfwahl kommt als Ergebnis des Skripts zurück, ohne IPC.
 */
import { BrowserWindow } from 'electron';
import { showUnseen } from '../testWindow';

export interface TextWindowRequest {
  readonly title: string;
  readonly intro: string;
  readonly text: string;
  /** Der letzte Knopf hat beim Öffnen den Fokus. */
  readonly buttons: readonly { readonly id: string; readonly label: string }[];
}

export interface TextWindowOptions {
  readonly parent: BrowserWindow | null;
  /** E2E: ohne Fokus zeigen. */
  readonly background: boolean;
}

const Page = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
html,body{height:100%;margin:0}
body{display:flex;flex-direction:column;gap:8px;padding:12px;box-sizing:border-box;font:13px sans-serif}
pre{flex:1;overflow:auto;margin:0;border:1px solid #888;padding:8px;white-space:pre-wrap;user-select:text}
div{display:flex;gap:8px;justify-content:flex-end}
</style>`;

function script(request: TextWindowRequest): string {
  return `new Promise((resolve) => {
    const request = ${JSON.stringify(request)};
    document.title = request.title;
    const intro = document.createElement('p');
    intro.textContent = request.intro;
    const pre = document.createElement('pre');
    pre.tabIndex = 0;
    pre.setAttribute('aria-label', request.title);
    pre.textContent = request.text;
    const row = document.createElement('div');
    for (const { id, label } of request.buttons) {
      const button = document.createElement('button');
      button.textContent = label;
      button.dataset.id = id;
      button.addEventListener('click', () => resolve(id));
      row.append(button);
    }
    addEventListener('keydown', (event) => { if (event.key === 'Escape') resolve(null); });
    document.body.append(intro, pre, row);
    row.lastElementChild.focus();
  })`;
}

/** `null` = geschlossen oder Esc. */
export async function showTextWindow(
  options: TextWindowOptions,
  request: TextWindowRequest,
): Promise<string | null> {
  const win = new BrowserWindow({
    ...(options.parent === null ? {} : { parent: options.parent, modal: true }),
    width: 760,
    height: 600,
    show: false,
    title: request.title,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
    },
  });
  win.removeMenu();
  const closed = new Promise<null>((resolve) => {
    win.once('closed', () => {
      resolve(null);
    });
  });
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(Page)}`);
    if (options.background) showUnseen(win);
    else win.show();
    const chosen = win.webContents.executeJavaScript(script(request)) as Promise<string | null>;
    return await Promise.race([chosen.catch(() => null), closed]);
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}
