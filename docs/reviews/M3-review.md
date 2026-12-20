# Review M3 – Leitungen und Potenziale

Stand: 2026-12-20, Diff `2dc1318..main` (nach Merge T1a–T9). Reviewer-Agent, nur lesend.

## Ergebnis
Freigabe unter Bedingungen: H1 beheben, fps-Kriterium (M5) dokumentieren und mit lockerem Wächter absichern. Empfohlen noch in M3: M1–M3.

## H – vor Abschluss
- **H1** Benchmark-Tests (connectivity, rules/check, routing) reißen unter paralleler Last (z. B. inkrementelle Netzberechnung 10,4–12,4 ms gegen 10 ms, allein 4,6 ms). → qa-tester (T10).

## M – sollte behoben werden
- **M1** Nummerierung: Potenzialname kann mit nicht ersetzter Handnummer eines anderen Netzes kollidieren (`numbering.ts`). → core-engine.
- **M2** `meter.a` gibt kein Potenzial weiter. → symbol-librarian.
- **M3** Netz mit direktem N/PE/PEN/0 V und weitergegebenem L/DC+ wird nur als Hinweis gemeldet (eigentlich Kurzschluss bei geschlossenem Kontakt). → standards-expert.
- **M4** Schwere-Override hebt die PE/0-V-Herabstufung auf. → standards-expert.
- **M5** Abnahme „> 30 fps“ nicht mehr geschützt; Bildabstand bei 2000 Symbolen + 3000 Leitungen Median ≈ 41 ms. Als vorläufige Abnahme vertretbar, muss aber in ADR 0007/STATUS stehen und einen lockeren Wächter bekommen.
- **M6** Ganzer React-Baum rendert bei jedem Zoom-Frame/Mausbewegung neu (`App.tsx`, `EditorController#touchStatus`).
- **M7** LOD-Zeichnung kaum gebündelt (≈ 20 000 Canvas-Operationen je Bild, `painter.ts`).
- **M8** Desktop dupliziert Segment-Verschiebe-Geometrie aus core (`wireEdit.ts`), Vorschau weicht vom Ergebnis ab.
- **M9** Vorschau-Routing je Mausbewegung nicht vom Budget gedeckt; Mitführen beim Verschieben großer Auswahlen ≈ 0,5–0,7 s (Leitungssegmente je Zustand/Seite cachen).
- **M10** Warnungen der Ladetoleranz (ADR 0023) erreichen die Oberfläche nicht (Contract-Feld `warnings` fehlt).

## N – Hinweise (Auszug)
- Normprüfung in Ordnung: Doppelstockklemme je Spalte, Spartransformator ohne Brücke, Wechsler gerichtet, Herabstufung beim Kurzschluss nicht zu breit, Farbkürzel IEC 60757.
- Offene Normfragen: geerdete Seite eines Steuertransformators mit Typ N, FE mit PE, `DCMinus` pauschal als 0 V.
- ADR 0019 („Klemmen → eine Gruppe“) durch Brückung je Spalte überholt.
- Doppelte Hilfslogik in core (`wirePoints`/`viewWirePoints`, Mitte des längsten Segments, Fang auf Leitung, Anschlussname `'' → '#id'`).
- Bedienung: Strg+Z beim Zeichnen bricht ab und macht zusätzlich den letzten Befehl rückgängig; kein Schritt zurück zum letzten Zwischenpunkt.
- Sicherheit `netlist:export`, Persistenz (Migration 4, Fremdschlüssel), Mitführen der Leitungen, Lizenzen (keine neuen Abhängigkeiten) und i18n-Parität: in Ordnung.
