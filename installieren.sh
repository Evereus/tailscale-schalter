#!/bin/bash
# Installiert den Tailscale-Schalter für den angemeldeten Benutzer (ohne sudo).
set -euo pipefail
UUID="tailscale-schalter@evereus.github.io"
ZIEL="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"
cd "$(dirname "$0")"
command -v tailscale >/dev/null || echo "Hinweis: tailscale ist nicht installiert."
mkdir -p "$ZIEL"
cp metadata.json extension.js "$ZIEL/"
echo "Kopiert nach $ZIEL"
if gnome-extensions enable "$UUID" 2>/dev/null; then
    echo "Eingeschaltet."
else
    echo "GNOME kennt die Erweiterung erst nach einem Neustart der Shell:"
    echo "  X11: Alt+F2, r, Enter   |   Wayland: ab- und wieder anmelden"
    echo "Danach: gnome-extensions enable $UUID"
fi
if ! tailscale debug prefs 2>/dev/null | grep -q "\"OperatorUser\": \"$USER\""; then
    echo
    echo "Damit der Schalter Tailscale ohne Passwort schalten darf, einmalig:"
    echo "  sudo tailscale set --operator=$USER"
fi
