# ADR 0062 – Rollen als Schutz vor Versehen

Status: **zurückgestellt** (2026-12-23), zusammen mit ADR 0061: Ohne mehrere Bearbeiter haben Rollen keinen Zweck. Die Freigabesperre aus ADR 0060 ist davon unabhängig und wird umgesetzt.

## Kontext
ROADMAP nennt Rechteverwaltung. Das Projekt ist eine lokale SQLite-Datei, das Programm quelloffen, eine Anmeldung gibt es nicht. Wer die Datei hat, kann alles darin ändern, auch jede Rolle.

## Entscheidung
- **Rollen sind ein Schutz gegen Versehen, keine Sicherheitsgrenze.** Leitung, Bearbeitung, Prüfung, nur Ansehen; je Projekt eine Liste aus Name und Rolle, ab Werk aus.
- Der **Name** steht in den Programmeinstellungen und ist eine Selbstauskunft. Vergleich ohne Groß-/Kleinschreibung; unbekannte Namen bekommen die Vorgaberolle.
- **Keine Passwörter**, auch keine gehashten: Sie würden einen Schutz vortäuschen und nichts verhindern.
- **„Trotzdem bearbeiten“** hebt die Rolle nach Rückfrage bis zum Schließen des Projekts auf. So sperrt sich niemand aus.
- Fester Satz im Fenster „Rollen“: „Die Rollen verhindern versehentliche Änderungen. Wer die Datei hat, kann sie trotzdem ändern. Für echten Zugriffsschutz die Rechte des Ordners oder Netzlaufwerks verwenden.“ Nirgends stehen „sicher“, „Zugriffsschutz“ oder „Berechtigung“ als Eigenschaft der Rollen. Ein Test prüft die Texte de und en.
- Durchgesetzt wird im Renderer über `checkEditAllowed` (core). Main prüft wie bisher nur die Gültigkeit der Daten; eine zweite Prüfung dort wäre keine zusätzliche Sicherheit.

## Folgen
- Name und Datum an einer Freigabe sind eine Angabe, kein Nachweis. Wer eine Unterschrift braucht, unterschreibt das PDF.
- Echte Rechte brauchen einen Server und wären ein neues ADR.
