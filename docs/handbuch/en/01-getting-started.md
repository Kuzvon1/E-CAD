---
menu:
features:
---
# Getting started

This is a short version. The full manual is in German.

ECAD Studio draws circuit diagrams and derives device tags, cross references, parts lists and terminal plans from them.

1. Choose `File › New` (`Ctrl+N`).
2. Choose `Insert › Potential connector …` and place `24V` and `0V`.
3. Switch on `Connect automatically` in the toolbar (or `View › Connect Automatically`). It is off by default.
4. Open the `Symbols` tab, search for a symbol, double-click it and click on the sheet. A symbol placed exactly in line with a free pin is wired to it; different potentials are never connected.
5. Press `L` and draw the remaining wires, for example a branch.
6. Drag a text, such as the contact mirror below a coil, to move it on its own. Moving steps are 0.5 mm, `Alt` moves freely.
7. Run `Tools › Check project` (`F8`).
8. Choose `Reports › Create standard reports`, then export the project as PDF.

The program works offline and does not send data anywhere.
