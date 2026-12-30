import {
  ConnectionDirections,
  FunctionKinds,
  RepresentationKinds,
  SymbolLimits,
  SymbolTextSlotKeyPattern,
  SymbolTextSources,
  type SymbolDefinition,
  type SymbolLibraryFile,
} from '@ecad/core';

/**
 * Eigene Strukturprüfung der Bibliothek (Vorläufer des core-Validators `validateSymbolLibraryFile`,
 * der mit T1a kommt). Liefert eine Liste von Befunden (leer = in Ordnung); prüft nur gegen die
 * Contract-Typen und -Limits, nicht gegen rohes JSON.
 */
export function checkSymbolDefinition(def: SymbolDefinition, connectionGrid: number): string[] {
  const p: string[] = [];
  const at = `${def.key}:`;
  const int = (v: unknown, what: string): void => {
    if (typeof v !== 'number' || !Number.isSafeInteger(v))
      p.push(`${at} ${what} ist keine Ganzzahl`);
    else if (Math.abs(v) > SymbolLimits.maxExtent && !what.startsWith('Winkel'))
      p.push(`${at} ${what} außerhalb ±maxExtent`);
  };
  const pt = (v: { x: number; y: number }, what: string): void => {
    int(v.x, `${what}.x`);
    int(v.y, `${what}.y`);
  };
  if (
    !new RegExp(SymbolLimits.keyPattern).test(def.key) ||
    def.key.length > SymbolLimits.keyMaxLength
  )
    p.push(`${at} Schlüssel ungültig`);
  if (!Number.isSafeInteger(def.revision) || def.revision < 1) p.push(`${at} revision < 1`);
  if (def.name.de.trim() === '' || def.name.en.trim() === '') p.push(`${at} Name de/en leer`);
  if (
    def.name.de.length > SymbolLimits.nameMaxLength ||
    def.name.en.length > SymbolLimits.nameMaxLength
  )
    p.push(`${at} Name zu lang`);
  if (
    def.description.de.length > SymbolLimits.descriptionMaxLength ||
    def.description.en.length > SymbolLimits.descriptionMaxLength
  )
    p.push(`${at} Beschreibung zu lang`);
  if (!FunctionKinds.includes(def.functionKind)) p.push(`${at} unbekannte Funktion`);
  if (!RepresentationKinds.includes(def.representation)) p.push(`${at} unbekannte Darstellungsart`);
  if (def.graphics.length < 1) p.push(`${at} keine Grafik`);
  if (def.graphics.length > SymbolLimits.maxGraphics) p.push(`${at} zu viele Grafiken`);
  if (def.connections.length > SymbolLimits.maxConnections) p.push(`${at} zu viele Anschlüsse`);
  if (def.textSlots.length > SymbolLimits.maxTextSlots) p.push(`${at} zu viele Textplatzhalter`);
  if (def.keywords.length > SymbolLimits.maxKeywords) p.push(`${at} zu viele Stichwörter`);
  for (const k of def.keywords)
    if (k === '' || k.length > SymbolLimits.keywordMaxLength)
      p.push(`${at} Stichwort ungültig: ${k}`);

  const strokeOk = (s: { width: number | null }, what: string): void => {
    if (
      s.width !== null &&
      (s.width < SymbolLimits.minLineWidth || s.width > SymbolLimits.maxLineWidth)
    )
      p.push(`${at} ${what}: Linienbreite außerhalb der Grenzen`);
  };
  def.graphics.forEach((g, i) => {
    const w = `Grafik ${i} (${g.kind})`;
    switch (g.kind) {
      case 'line':
        pt(g.start, w);
        pt(g.end, w);
        strokeOk(g.stroke, w);
        break;
      case 'polyline':
        if (g.points.length < 2 || g.points.length > SymbolLimits.maxPolylinePoints)
          p.push(`${at} ${w}: Punktzahl ungültig`);
        g.points.forEach((q) => {
          pt(q, w);
        });
        if (g.filled && !g.closed) p.push(`${at} ${w}: gefüllt, aber nicht geschlossen`);
        strokeOk(g.stroke, w);
        break;
      case 'rectangle':
        pt(g.origin, w);
        int(g.width, `${w} width`);
        int(g.height, `${w} height`);
        if (g.width <= 0 || g.height <= 0) p.push(`${at} ${w}: Größe <= 0`);
        strokeOk(g.stroke, w);
        break;
      case 'circle':
      case 'arc':
        pt(g.center, w);
        int(g.radius, `${w} radius`);
        if (g.radius <= 0) p.push(`${at} ${w}: Radius <= 0`);
        if (g.kind === 'arc') {
          int(g.startAngle, `Winkel start ${w}`);
          int(g.sweepAngle, `Winkel sweep ${w}`);
          if (g.sweepAngle === 0) p.push(`${at} ${w}: Öffnungswinkel 0`);
        }
        strokeOk(g.stroke, w);
        break;
      case 'text':
        pt(g.position, w);
        if (g.content === '' || g.content.length > SymbolLimits.textMaxLength)
          p.push(`${at} ${w}: Text ungültig`);
        if (g.height < SymbolLimits.minTextHeight || g.height > SymbolLimits.maxTextHeight)
          p.push(`${at} ${w}: Texthöhe außerhalb der Grenzen`);
        break;
    }
  });

  const ids = new Set<string>();
  for (const c of def.connections) {
    if (!new RegExp(SymbolLimits.connectionIdPattern).test(c.id))
      p.push(`${at} Anschluss-ID ungültig: ${c.id}`);
    if (ids.has(c.id)) p.push(`${at} Anschluss-ID doppelt: ${c.id}`);
    ids.add(c.id);
    if (c.defaultName.length > SymbolLimits.connectionNameMaxLength)
      p.push(`${at} Anschlussname zu lang`);
    pt(c.position, `Anschluss ${c.id}`);
    if (c.position.x % connectionGrid !== 0 || c.position.y % connectionGrid !== 0)
      p.push(`${at} Anschluss ${c.id} nicht auf dem Raster ${connectionGrid}`);
    if (!ConnectionDirections.includes(c.direction)) p.push(`${at} Anschlussrichtung ungültig`);
  }
  // ADR 0019: Brücken (Gruppen >= 2, jede ID höchstens einmal) und Durchgänge (Paare verschiedener IDs).
  if (def.bridgedConnections !== undefined) {
    const used = new Set<string>();
    for (const g of def.bridgedConnections) {
      if (g.length < 2) p.push(`${at} Brücke mit weniger als 2 Anschlüssen`);
      for (const id of g) {
        if (!ids.has(id)) p.push(`${at} Brücke: unbekannter Anschluss ${id}`);
        if (used.has(id)) p.push(`${at} Brücke: Anschluss ${id} mehrfach`);
        used.add(id);
      }
    }
  }
  for (const [a, b] of def.potentialPaths ?? []) {
    if (!ids.has(a) || !ids.has(b)) p.push(`${at} Durchgang: unbekannter Anschluss ${a}/${b}`);
    if (a === b) p.push(`${at} Durchgang: Quelle = Ziel ${a}`);
  }
  // ADR 0090: Kontaktart je Durchgang nur mit ausdrücklichen Durchgängen gleicher Zahl.
  if (
    def.pathContactKinds !== undefined &&
    def.pathContactKinds.length !== def.potentialPaths?.length
  )
    p.push(`${at} Kontaktart je Durchgang passt nicht zu den Durchgängen`);
  const keys = new Set<string>();
  for (const s of def.textSlots) {
    if (!new RegExp(SymbolTextSlotKeyPattern).test(s.key))
      p.push(`${at} Slot-Schlüssel ungültig: ${s.key}`);
    if (keys.has(s.key)) p.push(`${at} Slot-Schlüssel doppelt: ${s.key}`);
    keys.add(s.key);
    pt(s.position, `Slot ${s.key}`);
    if (
      !(SymbolTextSources as readonly string[]).includes(s.source) &&
      !/^device\.property\.[a-zA-Z][a-zA-Z0-9_]*$/.test(s.source) &&
      !/^plc\.(address|tagName|comment)\.[1-9][0-9]*$/.test(s.source)
    )
      p.push(`${at} Slot ${s.key}: Quelle ungültig`);
    if (s.height < SymbolLimits.minTextHeight || s.height > SymbolLimits.maxTextHeight)
      p.push(`${at} Slot ${s.key}: Texthöhe außerhalb der Grenzen`);
  }
  return p;
}

/** Prüft die ganze Bibliothek: Kopfdaten, Kategorien, eindeutige Schlüssel und jedes Symbol. */
export function checkSymbolLibrary(file: SymbolLibraryFile): string[] {
  const p: string[] = [];
  if (!new RegExp(SymbolLimits.libraryIdPattern).test(file.libraryId)) p.push('libraryId ungültig');
  if (!new RegExp(SymbolLimits.versionPattern).test(file.version)) p.push('version ungültig');
  if (file.license.trim() === '') p.push('license leer');
  if (!Number.isSafeInteger(file.connectionGrid) || file.connectionGrid <= 0)
    p.push('connectionGrid ungültig');
  if (file.name.de.trim() === '' || file.name.en.trim() === '') p.push('Bibliotheksname leer');
  if (file.symbols.length > SymbolLimits.maxSymbolsPerLibrary) p.push('zu viele Symbole');
  const catIds = new Set<string>();
  for (const c of file.categories) {
    if (!new RegExp(SymbolLimits.categoryIdPattern).test(c.id))
      p.push(`Kategorie-ID ungültig: ${c.id}`);
    if (catIds.has(c.id)) p.push(`Kategorie doppelt: ${c.id}`);
    catIds.add(c.id);
    if (c.name.de.trim() === '' || c.name.en.trim() === '') p.push(`Kategoriename leer: ${c.id}`);
  }
  for (const c of file.categories)
    if (c.parentId !== null && !catIds.has(c.parentId)) p.push(`Elternkategorie fehlt: ${c.id}`);
  const keys = new Set<string>();
  for (const s of file.symbols) {
    if (keys.has(s.key)) p.push(`Symbolschlüssel doppelt: ${s.key}`);
    keys.add(s.key);
    if (!catIds.has(s.categoryId)) p.push(`${s.key}: Kategorie ${s.categoryId} fehlt`);
    p.push(...checkSymbolDefinition(s, file.connectionGrid));
  }
  return p;
}
