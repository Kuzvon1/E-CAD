/** electron-vite: baut die Datei als eigenes Bündel und liefert ihren Pfad (Worker-Einstieg). */
declare module '*?modulePath' {
  const modulePath: string;
  export default modulePath;
}
