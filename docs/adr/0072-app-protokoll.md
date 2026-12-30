# ADR 0072 – Oberfläche über `app://` statt `file://`

Status: angenommen (M12-Planung, 2026-12-28)

## Kontext
Die Oberfläche lädt über `file://`. Electron rät davon ab: Solche Seiten haben Sonderrechte, die Herkunft ist `null`, und die Content-Security-Policy geht nur als Meta-Angabe, in der `frame-ancestors` nicht wirkt (offener Punkt aus M0). Die Fuse `grantFileProtocolExtraPrivileges` lässt sich erst abschalten, wenn nichts mehr über `file://` lädt.

## Entscheidung
- Eigenes Schema `app`, Adresse `app://ecad/`. Main bedient es nur in der Standardsitzung und nur mit `GET`.
- Ausgeliefert wird eine beim Start gelesene **Liste der Dateien** unter `out/renderer`. Es wird kein Pfad aus der Anfrage zusammengesetzt; was nicht in der Liste steht, ergibt 404.
- CSP und `X-Content-Type-Options` als HTTP-Kopf, wortgleich zur bisherigen Regel, dazu `frame-ancestors 'none'`. Die Meta-Angabe bleibt.
- `isTrustedRendererUrl` vergleicht mit `app://ecad/index.html`; `file:` fällt aus der Liste erlaubter Adressen. Das Handbuchfenster (`app://ecad/manual.html`) ist kein zulässiger Absender für IPC.
- `registerSchemesAsPrivileged` darf nur **einmal** aufgerufen werden, der zweite Aufruf ersetzt den ersten. `app` und `ecad-plugin` werden deshalb gemeinsam angemeldet.
- Der Dev-Server bleibt wie er ist.

## Folgen
- Neue Herkunft: Inhalte von `localStorage` aus Entwicklungsständen (Skriptentwürfe) sind nicht mehr sichtbar. Installierte Fassungen gibt es noch nicht.
- Die Prüfliste `m11-sandbox` läuft danach erneut.

Hinweis (M15): Die Drucksitzung hat ein eigenes `app:`-Schema mit drei festen Pfaden; die Dateiliste der Oberfläche bleibt unverändert (ADR 0092).
