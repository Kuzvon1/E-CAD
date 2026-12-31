---
menu:
features:
---
# Getting started

This is a short version. The full manual is in German.

On the first start, a short tour shows the parts of the window. `Help › Tour of the Program` shows it again. `Help › Tutorial (German)` opens a complete example project in ten parts, in German only.

ECAD Studio draws circuit diagrams and derives device tags, cross references, parts lists and terminal plans from them.

1. Choose `File › New` (`Ctrl+N`).
2. Choose `Insert › Potential connector …` and place `24V` and `0V`.
3. Switch on `Connect automatically` in the toolbar (or `View › Connect Automatically`). It is off by default.
4. Open the `Symbols` tab, search for a symbol, double-click it and click on the sheet. A symbol placed exactly in line with a free pin is wired to it; different potentials are never connected.
5. Press `L` and draw the remaining wires, for example a branch.
6. Drag a text, such as the contact mirror below a coil, to move it on its own. Moving steps are 0.5 mm, `Alt` moves freely.
7. Run `Tools › Check project` (`F8`).
8. Choose `Reports › Create standard reports`, then export the project as PDF.

## Inserting a complete device

An article can know its functions: coil, main contacts, normally open (NO) and normally closed (NC) contacts with their terminal names.

1. Choose `Tools › Article library …` and `New article …`. Enter manufacturer and order number.
2. Under `Functions`, choose the template `Contactor, 3-pole, 1 NO and 1 NC` and click `Insert template`. Compare the names with your device, then save.
3. Choose `Insert › Device …`, select the article and click `Insert`. Click on the sheet once for each symbol: coil, main contacts, NO, NC. The status bar names the next one. `Esc` leaves the rest for later.
4. To add an auxiliary contact block, click a line of the coil to select it, choose `Tools › Assign articles …` and assign the block. The contacts of both articles count together.
5. Open the `Devices` tab and click the arrow in front of the device. Drag a contact marked `free` onto the sheet.

`Tools › Suggest article …` finds articles for a drawn device, `Tools › Swap article …` replaces one. **Only contacts and terminals are compared.** The program does not check current, voltage, power or short-circuit strength.

In an import table, a `Functions` column holds the same data in short notation, for example `ContactorCoil A1/A2; Main 1/2 3/4 5/6; NO 13/14; NC 21/22`. An empty cell keeps existing functions, `-` means the article has no electrical function.

## Printing, PDF, images

- `File › Print …` (`Ctrl+P`) prints the drawings, by default at actual size. The dialog names the paper to load. Without a printer the output goes to a PDF file.
- **Check the scale once per printer:** draw two lines of 100 mm, print at actual size and measure with a ruler. If they are wrong, check the paper and switch off scaling in the printer driver, or print the PDF file at 100 %.
- In exported PDF files cross references, the table of contents and path columns in lists are clickable, as long as the target page is in the same file.
- `Insert › Image …` places a PNG or JPEG image. CMYK and SVG are not accepted. DXF files contain no images.

## Company logo, tabs, libraries, macros

- Logo: `Templates …` in the toolbar, select `Standard`, `Copy and edit`, then the tool `Image`. Next to the copy, click `Assign to all pages …` and keep `Also use as default for new pages and reports` checked, then click `Assign`. It is one undo step.
- Tabs: middle-click a page in the tree or `Ctrl`+click it. `Ctrl+Tab` switches, `Ctrl+F4` closes a tab.
- `Tools › Symbol libraries …` keeps your own libraries permanently. In the symbol editor, `Save to library …` adds a symbol.
- `Insert › Macro …` offers `Edit drawing` and `Edit details …`. Editing a macro never changes your project.

## Offline

The program works offline and does not send data anywhere.
