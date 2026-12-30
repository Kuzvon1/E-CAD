---
menu:
features:
---

# Installation

1. Run the installer. It asks no questions and offers no folder choice. No administrator rights are needed; it installs for the current user into `%LOCALAPPDATA%\Programs\ecad-studio` and starts the program afterwards.
2. The program is not digitally signed. For a file downloaded from the internet, Windows may say it protected your PC: choose `More info`, then `Run anyway`. With Smart App Control active, Windows may block it entirely.
3. Save your work and close ECAD Studio before updating: the installer asks to close a running program and then ends it without asking about unsaved changes. To update, run the newer installer. Your projects, settings, macros, plugins and article library are kept.
4. **Update all your computers together.** Version 0.13.0 and older cannot open projects, article libraries and macros saved by this version. This version reads all older files. A project is converted when you first save it, the article library when it is first opened; a backup copy of the old file is kept next to it.
5. To uninstall, use Windows settings, Apps. Your data in `%APPDATA%\ECAD Studio` stays.

There is no tested version for Linux or macOS.
