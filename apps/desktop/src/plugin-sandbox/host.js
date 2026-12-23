/*
 * Startseite der Sandbox: verbindet den Web Worker mit dem Preload. Hier läuft nie Plugin-Code (ADR 0068).
 */
(() => {
  'use strict';
  const bridge = window.ecadSandbox;
  const worker = new Worker('ecad-plugin://host/worker.js');
  worker.onmessage = (event) => {
    let data = event.data;
    if (typeof data !== 'string') {
      // Nur die Hülle sendet Zeichenketten; alles andere soll Main als Verstoß sehen.
      try {
        data = JSON.stringify(data) ?? '';
      } catch {
        data = '';
      }
    }
    bridge.send(data);
  };
  worker.onerror = (event) => {
    event.preventDefault();
    bridge.send(JSON.stringify({ type: 'log', text: String(event.message) }));
  };
  bridge.onMessage((message) => {
    worker.postMessage(message);
  });
})();
