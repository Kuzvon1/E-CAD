/*
 * Hülle im Web Worker (ADR 0068, 0069). Davor setzt Main `const ECAD_SANDBOX = {...}`. Die Hülle nimmt sich ihre
 * Funktionen, bevor der Fremdcode lädt. Sie ist KEINE Sicherheitsgrenze: Rechte und Grenzen prüft Main.
 */
(() => {
  'use strict';
  const config = ECAD_SANDBOX;
  const post = self.postMessage.bind(self);
  const load = self.importScripts.bind(self);
  const setTimeout = self.setTimeout.bind(self);
  const listen = self.addEventListener.bind(self);
  const stringify = JSON.stringify;
  const parse = JSON.parse;
  const freeze = Object.freeze;

  const codeUrl = 'ecad-plugin://host/main.js';
  const commands = new Map();
  const pending = new Map();
  const waiting = [];
  let nextId = 1;
  let logLines = 0;
  let scriptMain = null;
  let loadError = null;
  let running = false;

  const send = (message) => {
    post(stringify(message));
  };

  const errorText = (error) => {
    const isError = error !== null && typeof error === 'object';
    const text = isError ? `${error.name}: ${error.message}` : String(error);
    const at =
      isError && typeof error.stack === 'string' ? /main\.js:(\d+):\d+/.exec(error.stack) : null;
    const line = at ? Number(at[1]) : isError && error.ecadLine ? error.ecadLine : 0;
    return (line > 0 ? `${text} (line ${line})` : text).slice(0, config.errorMaxLength);
  };

  const log = (text) => {
    if (logLines >= config.maxLogLines) return;
    logLines += 1;
    send({ type: 'log', text: String(text).slice(0, config.logMaxLength) });
  };

  // Höchstens `maxPendingRequests` gleichzeitig; der Rest wartet hier, sonst bricht Main ab.
  const flush = () => {
    while (waiting.length > 0 && pending.size < config.maxPendingRequests) {
      const next = waiting.shift();
      const id = nextId++;
      pending.set(id, next);
      try {
        send({ type: 'request', id, method: next.method, params: next.params });
      } catch (error) {
        pending.delete(id);
        next.reject(error);
      }
    }
  };

  // Die Zeile des Aufrufs steht nur jetzt im Stapel, nicht mehr beim Eintreffen der Antwort.
  const callerLine = () => Number(/main\.js:(\d+):\d+/.exec(new Error().stack)?.[1] ?? 0);

  const request = (method, params) => {
    const line = callerLine();
    return new Promise((resolve, reject) => {
      waiting.push({ method, params: params ?? null, line, resolve, reject });
      flush();
    });
  };

  const api = freeze({
    apiVersion: config.apiVersion,
    language: config.language,
    commands: freeze({
      register(id, run) {
        if (typeof id !== 'string' || typeof run !== 'function') {
          throw new TypeError('commands.register(id, run)');
        }
        commands.set(id, run);
      },
    }),
    project: freeze({ get: () => request('project.get') }),
    document: freeze({
      query: (kind, options) => request('document.query', { ...options, kind }),
      selection: () => request('document.selection'),
      edit: (label, operations, options) =>
        request('document.edit', { ...options, label, operations }),
    }),
    macros: freeze({ list: () => request('macros.list') }),
    ui: freeze({
      showMessage: (text) => request('ui.showMessage', { text }),
      showTable: (table) => request('ui.showTable', { table }),
      askForm: (title, fields) => request('ui.askForm', { title, fields }),
    }),
    log,
  });

  /*
   * Schnittstellen, die kein Plugin braucht, aber Grafik- oder Gerätezugriff geben (ADR 0068, Nachtrag). Wirksam,
   * weil die CSP des Workers keinen weiteren Worker zulässt, in dem sie wieder da wären.
   */
  const remove = (target, name) => {
    for (let owner = target; owner !== null; owner = Object.getPrototypeOf(owner)) {
      // Liefert `false` statt zu werfen, wenn etwas nicht löschbar ist (die Prüfliste merkt das).
      Reflect.deleteProperty(owner, name);
    }
  };
  for (const name of [
    'OffscreenCanvas',
    'VideoEncoder',
    'VideoDecoder',
    'AudioEncoder',
    'AudioDecoder',
    'ImageDecoder',
    'VideoFrame',
    'createImageBitmap',
  ]) {
    remove(self, name);
  }
  for (const name of ['gpu', 'usb', 'serial', 'hid']) remove(self.navigator, name);

  Object.defineProperty(self, 'ecad', { value: api, enumerable: true });
  // Main verpackt Skripte in diesen Aufruf, damit `await` auf oberster Ebene geht.
  Object.defineProperty(self, '__ecadScript', {
    value: (main) => {
      scriptMain = main;
    },
  });

  listen('unhandledrejection', (event) => {
    event.preventDefault();
    log(errorText(event.reason));
  });

  /*
   * Ein Übersetzungsfehler kommt aus `importScripts` ohne Zeile; die nennt nur das Fehlerereignis eines nicht
   * gefangenen Ladens. Das zweite Laden führt nichts aus, weil der Code gar nicht übersetzt werden kann.
   */
  const syntaxLine = () =>
    new Promise((resolve) => {
      listen(
        'error',
        (event) => {
          event.preventDefault();
          resolve(event.lineno);
        },
        { once: true },
      );
      setTimeout(() => load(codeUrl));
      setTimeout(() => resolve(0), 500);
    });

  const loadCode = async () => {
    try {
      load(codeUrl);
    } catch (error) {
      if (error?.name === 'SyntaxError' && !String(error.stack).includes('main.js:')) {
        error.ecadLine = await syntaxLine();
      }
      throw error;
    }
  };

  const run = async (message) => {
    let error = null;
    try {
      if (running) throw new Error('a command is already running');
      running = true;
      logLines = 0;
      try {
        if (config.mode === 'script') {
          await loadCode();
          if (scriptMain === null) throw new Error('script did not load');
          await scriptMain();
        } else {
          if (loadError !== null) throw new Error(loadError);
          const command = commands.get(message.commandId);
          if (command === undefined)
            throw new Error(`command not registered: ${message.commandId}`);
          await command();
        }
      } finally {
        running = false;
      }
    } catch (cause) {
      error = errorText(cause);
    }
    send({ type: 'runDone', runId: message.runId, error });
  };

  listen('message', (event) => {
    if (typeof event.data !== 'string') return;
    const message = parse(event.data);
    if (message.type === 'run') {
      void run(message);
    } else if (message.type === 'response') {
      const entry = pending.get(message.id);
      if (entry === undefined) return;
      pending.delete(message.id);
      if (message.result.ok) {
        entry.resolve(message.result.value);
      } else {
        const error = new Error(message.result.message);
        error.name = message.result.name;
        error.ecadLine = entry.line;
        entry.reject(error);
      }
      flush();
    }
  });

  const start = async () => {
    if (config.mode === 'plugin') {
      try {
        await loadCode();
      } catch (error) {
        loadError = errorText(error);
        log(loadError);
      }
    }
    send({ type: 'ready', commands: [...commands.keys()].slice(0, config.maxCommands) });
  };
  void start();
})();
