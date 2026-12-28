/**
 * Vorschläge für Dateinamen (M12 T4): Windows lehnt Gerätenamen (`CON`, `NUL`, `COM1` …, auch mit Endung) und
 * Punkte oder Leerzeichen am Ende ab. Dafür gibt es einen Ersatznamen.
 */
const Reserved = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;

/** Gültiger Dateiname (ohne Verzeichnis); `fallback`, wenn nichts übrig bleibt. */
export function safeFileName(raw: string, fallback: string): string {
  const cleaned = raw
    // eslint-disable-next-line no-control-regex -- Steuerzeichen sind in Dateinamen ungültig
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .trim()
    .replace(/[. ]+$/, '');
  if (cleaned === '') return fallback;
  const stem = cleaned.split('.', 1)[0] ?? '';
  return Reserved.test(stem.trimEnd()) ? `_${cleaned}` : cleaned;
}

/** Vorschlag für einen Speichern-Dialog: Verzeichnis bleibt, nur der Name wird bereinigt. */
export function safeSuggestedPath(suggested: string): string {
  const cut = Math.max(suggested.lastIndexOf('/'), suggested.lastIndexOf('\\'));
  const directory = suggested.slice(0, cut + 1);
  return `${directory}${safeFileName(suggested.slice(cut + 1), 'export')}`;
}
