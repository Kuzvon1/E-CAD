// Vite/Vitest liefert mit `?raw` den Dateiinhalt als Text (für die Prüfung der kanonischen Byte-Form).
declare module '*.json?raw' {
  const text: string;
  export default text;
}
