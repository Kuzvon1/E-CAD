// Beispiel-Plugin „Funktionstexte“ für ECAD Studio.
// Übersetzt wird diese Datei nach main.js (siehe ANLEITUNG.md). Plugins sind klassische Skripte ohne Importe.

const german = ecad.language === 'de';
const say = (de: string, en: string): string => (german ? de : en);

/** Betriebsmittel, die gezeichnet sind und noch keinen Funktionstext haben. */
async function withoutText(): Promise<PluginQueryResult<PluginDevice>> {
  const all = await ecad.document.query('device');
  const records = all.records.filter((d) => d.description === '' && d.pageIds.length > 0);
  return { revision: all.revision, total: records.length, records };
}

const nothingToDo = (): Promise<void> =>
  ecad.ui.showMessage(
    say(
      'Alle gezeichneten Betriebsmittel haben einen Funktionstext.',
      'All drawn devices have a function text.',
    ),
  );

ecad.commands.register('list', async () => {
  const found = await withoutText();
  if (found.total === 0) return nothingToDo();
  const pages = await ecad.document.query('page');
  const pageNames = new Map(pages.records.map((p) => [p.id, `${p.designation} ${p.title}`]));
  await ecad.ui.showTable({
    title: say('Betriebsmittel ohne Funktionstext', 'Devices without function text'),
    columns: [say('Kennzeichen', 'Designation'), say('Seite', 'Page')],
    rows: found.records.map((d) => ({
      cells: [d.designation, pageNames.get(d.pageIds[0] ?? '') ?? ''],
      targetId: d.id,
    })),
  });
});

ecad.commands.register('fill', async () => {
  const found = await withoutText();
  if (found.total === 0) return nothingToDo();
  const answer = await ecad.ui.askForm(
    say(
      '{bmk} wird durch das Kennzeichen ersetzt, {seite} durch den Seitentitel.',
      '{bmk} is replaced by the designation, {seite} by the page title.',
    ),
    [
      {
        key: 'pattern',
        label: say('Muster', 'Pattern'),
        type: 'text',
        defaultValue: say('Antrieb {bmk}', 'Drive {bmk}'),
      },
      {
        key: 'motorsOnly',
        label: say('Nur Motoren', 'Motors only'),
        type: 'checkbox',
        defaultValue: 'true',
      },
    ],
  );
  if (answer === null) return;
  const pattern = (answer['pattern'] ?? '').trim();
  const chosen = found.records.filter(
    (d) => answer['motorsOnly'] !== 'true' || d.functionKind === 'motor',
  );
  if (pattern === '' || chosen.length === 0) {
    return ecad.ui.showMessage(say('Es gibt nichts einzutragen.', 'There is nothing to fill in.'));
  }
  const pages = await ecad.document.query('page');
  const titles = new Map(pages.records.map((p) => [p.id, p.title]));
  await ecad.document.edit(
    say('Funktionstexte eintragen', 'Add function texts'),
    chosen.map((d) => ({
      type: 'updateDevice' as const,
      id: d.id,
      description: pattern
        .split('{bmk}')
        .join(`-${d.productCode}`)
        .split('{seite}')
        .join(titles.get(d.pageIds[0] ?? '') ?? '')
        .slice(0, 200),
    })),
    { expectedRevision: found.revision },
  );
  ecad.log(say(`Eingetragen: ${chosen.length}`, `Filled in: ${chosen.length}`));
});
