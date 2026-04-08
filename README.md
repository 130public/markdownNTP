# Lucid

Lucid is a Chrome Extension that replaces your New Tab page with a notepad. It
also tells you what day it is. It uses your location to determine whether it
should have a dark background or a light one, based on daylight hours.

## WorkIQ Integration

The WorkIQ tab queries your Microsoft 365 data (emails, meetings, Teams messages)
via the local WorkIQ CLI using Chrome/Edge Native Messaging.

### Setup

1. **Install WorkIQ CLI**: `npm install -g @microsoft/workiq`
2. **Accept EULA**: `workiq accept-eula`
3. **Authenticate**: Run `workiq ask` once from a terminal to complete Entra login
4. **Get your extension ID**: Go to `edge://extensions` (or `chrome://extensions`),
   find Lucid, and copy the extension ID
5. **Configure the bridge**: Edit `%USERPROFILE%\workiq-bridge\com.workiq.bridge.json`
   and replace `REPLACE_WITH_YOUR_EXTENSION_ID` with the actual ID
6. **Register the bridge**: Run `%USERPROFILE%\workiq-bridge\install.ps1` from PowerShell
