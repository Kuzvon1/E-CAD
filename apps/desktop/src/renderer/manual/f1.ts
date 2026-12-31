/**
 * F1 je Fenster (M12 T7): Kapitel des obersten Dialogs bzw. des Bereichs mit dem Fokus, sonst das
 * Inhaltsverzeichnis. Themen folgen `ManualTopicPattern` (nur a–z, 0–9, `-`).
 */

/** Kennung (`data-testid`) des Fensters bzw. Bereichs → Thema. */
export const ManualTopics: Readonly<Record<string, string>> = {
  'project-dialog': '02-projekt-struktur-seiten#projekteigenschaften',
  'structure-dialog': '02-projekt-struktur-seiten',
  'page-dialog': '02-projekt-struktur-seiten#seiten',
  'templates-dialog': '02-projekt-struktur-seiten#schriftfeld',
  'search-panel': '03-zeichnen#suchen-und-ersetzen',
  'symbol-editor': '04-symbole-betriebsmittel#symbol-editor',
  'device-insert-dialog': '04-symbole-betriebsmittel#vom-artikel-auf-das-blatt',
  'designation-dialog': '04-symbole-betriebsmittel#kennzeichen',
  'potential-choice-dialog': '05-leitungen-potenziale#potenziale',
  'potential-manager': '05-leitungen-potenziale#potenziale',
  'continuation-dialog': '05-leitungen-potenziale#unterbrechungsstellen',
  'numbering-dialog': '05-leitungen-potenziale',
  'strip-window': '07-klemmen-stecker-kabel',
  'terminal-types-dialog': '07-klemmen-stecker-kabel',
  'cable-window': '07-klemmen-stecker-kabel',
  'cable-types-dialog': '07-klemmen-stecker-kabel',
  'place-terminal-dialog': '07-klemmen-stecker-kabel',
  'cable-definition-dialog': '07-klemmen-stecker-kabel',
  'assign-cores-dialog': '07-klemmen-stecker-kabel',
  'adopt-terminals-dialog': '07-klemmen-stecker-kabel',
  'article-library-window': '08-artikel-stueckliste#artikelstamm',
  'article-edit-dialog': '08-artikel-stueckliste#funktionen-eines-artikels',
  'apply-template-dialog': '08-artikel-stueckliste#vorlage-auf-auswahl',
  'article-import-wizard': '08-artikel-stueckliste#import',
  'assign-article-dialog': '08-artikel-stueckliste#zuordnen',
  'article-match-dialog': '08-artikel-stueckliste#vorschlagen-und-tauschen',
  'project-articles-window': '08-artikel-stueckliste#projektartikel',
  'report-window': '09-berichte',
  'report-definitions': '09-berichte',
  'report-template-editor': '09-berichte#vorlagen',
  'plc-window': '10-sps-bus',
  'plc-symbol-dialog': '10-sps-bus',
  'plc-new-module': '10-sps-bus#hardware-anlegen',
  'plc-export': '10-sps-bus#austausch',
  'plc-import': '10-sps-bus#austausch',
  'cabinet-window': '11-schaltschrank',
  'cabinet-new-dialog': '11-schaltschrank#schrank-anlegen',
  'cabinet-layout-dialog': '11-schaltschrank',
  'cabinet-article-dialog': '11-schaltschrank',
  'export-pages': '12-import-export#exportieren',
  'print-dialog': '12-import-export#drucken',
  'print-progress': '12-import-export#drucken',
  'template-editor': '02-projekt-struktur-seiten#schriftfeld-bearbeiten',
  'library-manager': '04-symbole-betriebsmittel#bibliotheken',
  'library-replace': '04-symbole-betriebsmittel#bibliotheken',
  'library-remove-confirm': '04-symbole-betriebsmittel#bibliotheken',
  'save-to-library': '04-symbole-betriebsmittel#ein-symbol-in-die-eigene-bibliothek-speichern',
  'macro-details': '16-makros',
  'macro-draft': '16-makros#zeichnung-eines-makros-bearbeiten',
  'macro-workshop': '16-makros#zeichnung-eines-makros-bearbeiten',
  'dxf-import': '12-import-export#importieren',
  'labels-import': '12-import-export#importieren',
  'rule-check-panel': '13-pruefung',
  'rule-settings': '13-pruefung',
  'custom-rule-dialog': '13-pruefung',
  'exception-dialog': '13-pruefung',
  'revision-window': '14-revisionen',
  'revision-start': '14-revisionen',
  'revision-prompt': '14-revisionen',
  'release-dialog': '14-revisionen',
  'translation-window': '15-uebersetzungen',
  'translation-import': '15-uebersetzungen',
  'output-language-dialog': '15-uebersetzungen',
  'macro-create': '16-makros#speichern',
  'macro-library': '16-makros#einfügen',
  'plugins-window': '18-erweiterungen-skripte#plugins',
  'scripts-window': '18-erweiterungen-skripte#skripte',
  'shortcuts-dialog': '19-einstellungen-kuerzel#alle-kürzel',
};

const asciiTopic = /^[a-z0-9-]+(?:#[a-z0-9-]+)?$/;

/** Anker mit Umlauten passen nicht ins Thema: dann nur das Kapitel. */
function allowed(topic: string): string {
  return asciiTopic.test(topic) ? topic : (topic.split('#')[0] ?? topic);
}

const topicOf = (element: Element): string | null => {
  const id = element.getAttribute('data-testid');
  const topic = id === null ? undefined : ManualTopics[id];
  return topic === undefined ? null : allowed(topic);
};

export function manualTopic(document: Document): string | null {
  const dialog = [...document.querySelectorAll('[role="dialog"]')].at(-1);
  // Im Dialog zählt nur er; sonst der nächste bekannte Bereich um den Fokus.
  if (dialog !== undefined) return topicOf(dialog);
  for (let el = document.activeElement; el !== null; el = el.parentElement) {
    const topic = topicOf(el);
    if (topic !== null) return topic;
  }
  return null;
}

/** Fängt F1 vor dem Menü ab (sonst öffnet dessen Kürzel das Inhaltsverzeichnis). */
export function installManualKey(open: (topic: string | null) => void): () => void {
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== 'F1' || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) open(manualTopic(document));
  };
  window.addEventListener('keydown', onKey, true);
  return () => {
    window.removeEventListener('keydown', onKey, true);
  };
}
