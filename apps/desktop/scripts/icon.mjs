/**
 * Erzeugt aus `build/icon.svg` die Dateien `build/icon.ico` und `build/icon.png` (beide eingecheckt).
 * Aufruf nach einer Änderung am Symbol: `pnpm exec electron scripts/icon.mjs` (kein sichtbares Fenster).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { app, BrowserWindow } from 'electron';

const IcoSizes = [16, 24, 32, 48, 64, 128, 256];
const PngSize = 512;
const file = (name) => new URL(`../build/${name}`, import.meta.url);

/** ICO mit PNG-Einträgen (seit Windows Vista zulässig). */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, index) => {
    const at = 6 + 16 * index;
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.png)]);
}

// Kein `await` auf oberster Ebene: Electron meldet `ready` erst, wenn das Modul ausgewertet ist.
async function main() {
  await app.whenReady();
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,<meta charset="utf-8">');
  const svg = `data:image/svg+xml;base64,${readFileSync(file('icon.svg')).toString('base64')}`;
  const render = async (size) => {
    const url = await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = ${size};
      canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size});
      resolve(canvas.toDataURL('image/png'));
    };
    image.onerror = reject;
    image.src = ${JSON.stringify(svg)};
  })`);
    return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  };
  const images = [];
  for (const size of IcoSizes) images.push({ size, png: await render(size) });
  writeFileSync(file('icon.ico'), ico(images));
  writeFileSync(file('icon.png'), await render(PngSize));
  app.exit(0);
}

main().catch((cause) => {
  process.stderr.write(`${String(cause)}\n`);
  app.exit(1);
});
