import type { PageFormatId, PageOrientation } from './document';
import type { EcadResult } from './errors';
import type { ImageBytesProvider } from './images';
import type { PageDisplayList } from './render';

/**
 * Pläne drucken (M15). Entscheidung und Versuch: docs/adr/0092-drucken.md.
 *
 * Renderer: Blätter wählen, `planPrint`, Display-Listen in Stücken schicken. Main: Worker baut je Auftrag ein
 * Druckdokument (HTML mit SVG, ohne Skript), ein unsichtbares Fenster mit eigener Sitzung gibt es aus.
 */
export const PrintScaleModes = ['actual', 'fit'] as const;
export type PrintScaleMode = (typeof PrintScaleModes)[number];

export const PrintLimits = {
  maxSheets: 1_000,
  /** Mehr Blätter gleichen Papiers werden auf mehrere Aufträge verteilt (Speicher, Dauer). */
  maxSheetsPerJob: 100,
  maxCopies: 99,
  /** Rand bei `fit`, damit nichts im nicht bedruckbaren Bereich liegt. */
  fitMargin: 500,
  tokenTtlMs: 10 * 60 * 1000,
} as const;

export interface PrintSheet {
  /** Blattgröße in 1/100 mm, nach Ausrichtung. */
  readonly width: number;
  readonly height: number;
}

export interface PrintOptions {
  readonly mode: PrintScaleMode;
  /** Nur bei `fit`: Papier im Drucker. Bei `actual` gilt das Format des Blatts. */
  readonly paper: PageFormatId;
}

export interface PlannedPrintSheet {
  /** Index in der Eingabe. */
  readonly index: number;
  /** 1 bei `actual`; bei `fit` höchstens 1, es wird nie vergrößert. */
  readonly factor: number;
  /** Linke obere Ecke auf dem Papier, 1/100 mm. */
  readonly offsetX: number;
  readonly offsetY: number;
}

/** Ein Auftrag = ein Papierformat und eine Ausrichtung. */
export interface PrintJob {
  readonly paper: PageFormatId;
  readonly orientation: PageOrientation;
  readonly sheets: readonly PlannedPrintSheet[];
}

/** core, rein: aufeinanderfolgende Blätter gleichen Papiers zusammenfassen, Reihenfolge bleibt. */
export type PlanPrint = (
  sheets: readonly PrintSheet[],
  options: PrintOptions,
) => readonly PrintJob[];

/**
 * render, rein: vollständiges HTML eines Auftrags. Je Blatt ein `<section>` mit SVG aus denselben Zeichenbefehlen wie
 * beim PDF, `@page` mit Papiermaß und Rand 0. Kein Skript, keine Adresse außer `font.ttf` und `image/<hash>`.
 */
export type BuildPrintDocument = (
  job: PrintJob,
  /** Gleiche Reihenfolge wie `job.sheets`. */
  pages: readonly PageDisplayList[],
  /** Prüfsummen der vorhandenen Bilder; die übrigen erscheinen als Rahmen mit Kreuz. Ohne Angabe gelten alle. */
  availableImages?: readonly string[],
) => string;

/** io: Maße aus einer Druckdatei (nur Prüfung in Tests und Selbsttest): Seitengrößen und Strecken in 1/100 mm. */
export type MeasurePrintFile = (
  bytes: Uint8Array,
  inflate: (data: Uint8Array, maxOutputLength: number) => Uint8Array,
) => EcadResult<
  readonly {
    readonly width: number;
    readonly height: number;
    readonly lines: readonly {
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
    }[];
  }[]
>;

export interface PrinterChoice {
  readonly name: string;
  readonly displayName: string;
}

export const PrintDuplexModes = ['simplex', 'longEdge', 'shortEdge'] as const;
export type PrintDuplexMode = (typeof PrintDuplexModes)[number];

/** `file`: dieselbe Ausgabe als PDF über den Speichern-Dialog, ohne Drucker. */
export type PrintTarget =
  | {
      readonly type: 'printer';
      readonly printerName: string;
      readonly copies: number;
      readonly color: boolean;
      readonly duplex: PrintDuplexMode;
    }
  | { readonly type: 'file'; readonly suggestedName: string };

/** Abbruch eines laufenden Auftrags; passt zum `AbortSignal` der Laufzeit. */
export interface PrintAbortSignal {
  readonly aborted: boolean;
  addEventListener(type: 'abort', listener: () => void): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

/**
 * Main: einziger Ort, der `webContents.print` aufruft. Tests ersetzen ihn; kein Test schickt etwas an einen Drucker.
 * Beide Wege benutzen dasselbe Dokument, Papiermaß und Rand 0.
 */
export interface PrintBackend {
  printers(): Promise<readonly PrinterChoice[]>;
  print(
    job: PrintJob,
    html: string,
    images: ImageBytesProvider,
    target: Extract<PrintTarget, { type: 'printer' }>,
    signal?: PrintAbortSignal,
  ): Promise<EcadResult<null>>;
  toPdf(
    job: PrintJob,
    html: string,
    images: ImageBytesProvider,
    signal?: PrintAbortSignal,
  ): Promise<EcadResult<Uint8Array>>;
}

export const PrintIpcInvokeChannels = {
  listPrinters: 'print:printers',
  beginPrint: 'print:begin',
  appendPrint: 'print:append',
  finishPrint: 'print:finish',
  cancelPrint: 'print:cancel',
} as const;
export type PrintIpcInvokeChannel =
  (typeof PrintIpcInvokeChannels)[keyof typeof PrintIpcInvokeChannels];

export interface PrintIpcInvokeMap {
  'print:printers': { request: undefined; response: readonly PrinterChoice[] };
  /** `imageHashes`: alle Bilder der Blätter; Main hält ihre Daten bis zum Ende fest. */
  'print:begin': {
    request: {
      readonly jobs: readonly PrintJob[];
      readonly target: PrintTarget;
      readonly imageHashes: readonly string[];
    };
    response: { readonly token: string };
  };
  /** Blätter in der Reihenfolge der Aufträge, höchstens `ExportJobLimits.maxPagesPerAppend`. */
  'print:append': {
    request: { readonly token: string; readonly pages: readonly PageDisplayList[] };
    response: null;
  };
  /** Erst hier geht etwas an den Drucker bzw. in die Datei. */
  'print:finish': {
    request: { readonly token: string };
    /** `brokenImages`: Bilder, an deren Stelle der Rahmen mit Kreuz steht. */
    response: { readonly printedSheets: number; readonly brokenImages?: number };
  };
  'print:cancel': { request: { readonly token: string }; response: null };
}

export type EcadPrintApi = {
  readonly [K in keyof typeof PrintIpcInvokeChannels]: (
    request: PrintIpcInvokeMap[(typeof PrintIpcInvokeChannels)[K]]['request'],
  ) => Promise<EcadResult<PrintIpcInvokeMap[(typeof PrintIpcInvokeChannels)[K]]['response']>>;
};

export interface PrintWorkerTaskMap {
  buildPrintDocument: {
    input: {
      readonly job: PrintJob;
      readonly pages: readonly PageDisplayList[];
      readonly availableImages?: readonly string[];
    };
    output: string;
  };
}
