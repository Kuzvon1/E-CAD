# ADR 0080 – Bedienhilfen, feste Tastenkürzel, Handbuch im Programm

Status: angenommen (M12-Planung, 2026-12-28)

## Kontext
Dialoge haben Rollen und Namen, halten aber den Fokus nicht fest und geben ihn nicht zurück. Kontextmenüs und Reiter reagieren nicht auf Pfeiltasten. Einen sichtbaren Fokusrahmen setzt nur eine Regel in `styles.css`. Kürzel stehen verstreut in `menu.ts` und `EditorController`. Ein Menü „Hilfe“ gibt es nicht.

## Entscheidung
**Bedienhilfen.** Maßstab ist WCAG 2.2 Stufe AA für alles außer der Zeichenfläche. Auf der Zeichenfläche geht ohne Maus: Objekte der Reihe nach wählen, verschieben, drehen, löschen, Eigenschaften öffnen; die Statuszeile sagt die Auswahl an. Freies Zeichnen ohne Maus ist nicht Ziel. Zoom der Oberfläche 80 bis 200 %, gespeichert. `prefers-reduced-motion` wird beachtet.

**Tastenkürzel sind fest.** Eine Tabelle (`shortcuts.ts`) speist Menü, Zeichenfläche, Übersicht und Handbuch. Änderbare Kürzel bräuchten Konfliktprüfung, Speicherung und ein Handbuch, das nicht mehr stimmt; gewünscht hat sie niemand. Die Tabelle lässt den Weg offen.

**Handbuch.** Quelle sind Markdown-Dateien in `docs/handbuch/de/`, im Programm ein eigenes Fenster ohne Preload, mit Inhaltsverzeichnis und Suche, F1 öffnet das passende Kapitel. Umgesetzt mit einem eigenen kleinen Leser für die benutzte Teilmenge, ohne neue Abhängigkeit und ohne rohes HTML. Bilder erzeugt ein Skript aus dem Programm selbst.

**Englisch nur als Kurzfassung** (Einstieg, Kürzel, Installation). Der Anwender arbeitet deutsch; ein zweites vollständiges Handbuch verdoppelt die Pflege und veraltet unbemerkt.

**Vollständig** heißt geprüft: Jedes Kapitel nennt im Kopf Menü-IDs und Zeilen aus FEATURES.md. Ein Test verlangt jede Menü-ID, jede fertige Funktion und jedes Kürzel, und dass die Beschriftung im Text vorkommt.

## Folgen
- Neue Menüeinträge ohne Handbuch lassen den Test scheitern.
- Der Test prüft Vorhandensein, nicht Verständlichkeit; die Durchsicht macht der Reviewer, danach der Anwender.
