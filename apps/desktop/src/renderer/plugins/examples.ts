/**
 * Mitgelieferte Beispielskripte. Der Code ist das, was der Anwender im Skriptfenster sieht; er darf nur die
 * öffentliche Schnittstelle benutzen (pluginApi.ts).
 */
import type { PluginPermission } from '@ecad/core/contracts';

export interface ScriptExample {
  /** i18n `scripts.examples.<key>.name` und `.hint`. */
  readonly key: 'deviceList' | 'motorTexts' | 'motorFeeders';
  /** Rechte, die das Beispiel braucht. */
  readonly needs: readonly PluginPermission[];
  readonly code: string;
}

const deviceList = `// Listet alle Betriebsmittel. Ein Klick auf eine Zeile springt zur Zeichnung.
// Dieses Skript liest nur, es ändert nichts.
const de = ecad.language === 'de';

const geraete = await ecad.document.query('device');

await ecad.ui.showTable({
  title: de ? 'Betriebsmittel' : 'Devices',
  columns: de ? ['Kennzeichen', 'Funktionstext'] : ['Designation', 'Function text'],
  rows: geraete.records.map((g) => ({
    cells: [g.designation, g.description],
    targetId: g.id,
  })),
});
ecad.log((de ? 'Anzahl: ' : 'Count: ') + geraete.total);
`;

const motorTexts = `// Trägt bei allen Motoren ohne Funktionstext den Text „Antrieb -M1“ ein.
// Dieses Skript ändert das Projekt. Ein „Rückgängig“ nimmt alles zurück.
const de = ecad.language === 'de';
const wort = de ? 'Antrieb' : 'Drive';

const geraete = await ecad.document.query('device');
const motoren = geraete.records.filter((g) => g.functionKind === 'motor' && g.description === '');

if (motoren.length === 0) {
  await ecad.ui.showMessage(de ? 'Kein Motor ohne Funktionstext.' : 'No motor without function text.');
} else {
  await ecad.document.edit(
    de ? 'Motortexte eintragen' : 'Add motor texts',
    motoren.map((m) => ({
      type: 'updateDevice',
      id: m.id,
      description: wort + ' -' + m.productCode,
    })),
    { expectedRevision: geraete.revision },
  );
  ecad.log((de ? 'Geänderte Motoren: ' : 'Motors changed: ') + motoren.length);
}
`;

const motorFeeders = `// Fügt mehrere Motorabgänge auf einmal ein: je Eintrag ein Makro aus Ihrer Makrobibliothek.
// Dieses Skript ändert das Projekt. Ein „Rückgängig“ nimmt alles zurück.
const de = ecad.language === 'de';

const makros = await ecad.macros.list();
// Eine Auswahlliste fasst höchstens 200 Einträge: bei Seiten die letzten, bei Makros die ersten.
const seiten = (await ecad.document.query('page')).records.filter((s) => s.kind === 'schematic').slice(-200);

if (makros.length === 0 || seiten.length === 0) {
  await ecad.ui.showMessage(
    de
      ? 'Dafür braucht es ein Makro (Bearbeiten > Als Makro speichern) und eine Schaltplanseite.'
      : 'This needs a macro (Edit > Save as macro) and a schematic page.',
  );
} else {
  const makroNamen = makros.slice(0, 200).map((m, i) => i + 1 + ': ' + m.name);
  const seitenNamen = seiten.map((s) => s.designation + ' ' + s.title);
  const eingabe = await ecad.ui.askForm(de ? 'Motorabgänge aus einer Liste' : 'Motor feeders from a list', [
    { key: 'makro', label: de ? 'Makro' : 'Macro', type: 'choice', choices: makroNamen, defaultValue: makroNamen[0] },
    { key: 'seite', label: de ? 'Nach dieser Seite' : 'After this page', type: 'choice', choices: seitenNamen, defaultValue: seitenNamen[seitenNamen.length - 1] },
    { key: 'liste', label: de ? 'Wertesätze, durch Semikolon getrennt' : 'Value sets, separated by semicolons', type: 'text', defaultValue: makros[0].valueSets.slice(0, 2).join('; ') },
    { key: 'anzahl', label: de ? 'Anzahl, falls die Liste leer ist' : 'Count if the list is empty', type: 'number', defaultValue: '2' },
    { key: 'abstand', label: de ? 'Abstand der Abgänge in mm' : 'Spacing in mm', type: 'number', defaultValue: '200' },
  ]);

  if (eingabe !== null) {
    const makro = makros[makroNamen.indexOf(eingabe.makro)];
    const nach = seiten[seitenNamen.indexOf(eingabe.seite)];
    let liste = eingabe.liste.split(';').map((w) => w.trim()).filter((w) => w !== '');
    if (liste.length === 0) liste = Array(Math.max(1, Math.min(20, Math.round(Number(eingabe.anzahl)) || 1))).fill('');
    const abstand = Math.max(10, Number(eingabe.abstand) || 200) * 100;
    const jeSeite = Math.max(1, Math.floor(36000 / abstand));

    const schritte = [];
    // Zuerst die neuen Seiten; jede bekommt die nächste freie Nummer hinter der gewählten.
    const anzahlSeiten = Math.ceil(liste.length / jeSeite);
    for (let s = 1; s <= anzahlSeiten; s++) {
      schritte.push({ type: 'createPage', ref: 'seite' + s, afterPageId: nach.id, title: makro.name });
    }
    liste.forEach((wertesatz, i) => {
      schritte.push({
        type: 'insertMacro',
        macroId: makro.id,
        pageId: '$seite' + (Math.floor(i / jeSeite) + 1),
        position: { x: 3000 + (i % jeSeite) * abstand, y: 3000 },
        ...(wertesatz === '' ? {} : { valueSet: wertesatz }),
      });
    });
    await ecad.document.edit(de ? 'Motorabgänge einfügen' : 'Insert motor feeders', schritte);
    ecad.log((de ? 'Eingefügte Abgänge: ' : 'Feeders inserted: ') + liste.length);
  }
}
`;

export const ScriptExamples: readonly ScriptExample[] = [
  { key: 'deviceList', needs: ['document:read'], code: deviceList },
  { key: 'motorTexts', needs: ['document:read', 'document:write'], code: motorTexts },
  { key: 'motorFeeders', needs: ['document:read', 'document:write'], code: motorFeeders },
];
