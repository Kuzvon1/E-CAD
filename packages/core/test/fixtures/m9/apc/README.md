# Fixture „Förderband“ nach AR APC (M9 T9a)

`foerderband.plc-apc.expected.json` ist das erwartete Dateimodell (`PlcApcModel`) für `buildGoldenPlc()`. Es ist
von Hand aus dem Beispielprojekt und der Abbildung in ADR 0057 hergeleitet, nicht aus der Ausgabe des Codes. Es
enthält keine Inhalte aus Dateien des AutomationML e. V., nur die erwarteten Werte unseres Projekts.

| Angabe | Herleitung |
|---|---|
| Geräte | `SPS1` (Steuerung), dann die dezentrale Station `Feld1` |
| Zentralbaugruppe | `-A1`: einzige Baugruppe ohne Kanäle |
| Typkennung | keine Baugruppe hat einen Artikel: `*` |
| Adressbereiche | Länge in Bit: 8 × 1, 8 × 1, 2 × 16, 4 × 1; Start = erstes Byte |
| Symbole | nur Kanäle mit Symbolname; Kommentar = eigener Text (`Folgeband freigeben`), sonst Funktionstext des Feldgeräts (`-B1`, `-S3`, `-P2`, `-B2`) |
| Netz | `Feldbus (Ethernet)` → `Ethernet`; Teilnehmer nach Kennzeichen (`+M1-A5` vor `+S1-A1`) |
| Stationsnamen | entfallen, weil das Protokoll nicht Profinet nennt: Hinweis `nodeNameLost` (2) |
| Hinweise | `typeUnknown` (5), `nodeNameLost` (2), sonst keine |
