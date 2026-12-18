# Tailscale-Schalter

GNOME-Shell-Erweiterung: ein Symbol **„TS“ neben der Uhr**, darüber lässt sich
[Tailscale](https://tailscale.com) ein- und ausschalten.

- Schalter „Tailscale“ → `tailscale up` / `tailscale down`
- Statuszeile mit eigener Tailscale-IP und Zahl der Geräte online (alle 10 s aktualisiert)
- **Optional:** ein Netzlaufwerk (SMB/SFTP …) wird automatisch eingehängt, sobald Tailscale läuft und
  das Gerät im Tailnet online ist, und vor dem Ausschalten sauber ausgehängt. Dazu Menüpunkte
  „öffnen“, „aushängen“ und ein Schalter „Automatisch einhängen“.

## Voraussetzungen

- GNOME Shell 40–44 (getestet mit GNOME 40 unter X11; ab GNOME 45 läuft diese Fassung nicht)
- Tailscale installiert und einmal angemeldet (`sudo tailscale up`)
- Der eigene Benutzer ist Tailscale-Operator, sonst darf der Schalter nicht schalten:
  ```
  sudo tailscale set --operator=$USER
  ```

## Installation

```
git clone https://github.com/Evereus/tailscale-schalter.git
cd tailscale-schalter
./installieren.sh
```

Neue Erweiterungen erkennt GNOME erst nach einem Neustart der Shell (X11: `Alt+F2`, `r`, Enter;
Wayland: ab- und anmelden). Danach `gnome-extensions enable tailscale-schalter@evereus.github.io`.

## Netzlaufwerk einrichten (optional)

Datei `~/.config/tailscale-schalter/einstellungen.json` anlegen
(Vorlage: `einstellungen.beispiel.json`):

```json
{
  "geraet": "server",
  "freigabe": "smb://server/daten/",
  "name": "Netzlaufwerk"
}
```

- `geraet`: Name des Geräts im Tailnet (wie in `tailscale status`)
- `freigabe`: Adresse, die `gio mount` versteht
- `name`: Anzeigename im Menü

Das Laufwerk einmal im Dateimanager öffnen und das Passwort mit „Für immer merken“ im Schlüsselbund
speichern, dann klappt das automatische Einhängen ohne Nachfrage. Nach Änderungen an der Datei die
Shell neu starten. Ohne diese Datei bleibt der Netzlaufwerk-Teil ausgeblendet.

## Entfernen

```
gnome-extensions disable tailscale-schalter@evereus.github.io
rm -r ~/.local/share/gnome-shell/extensions/tailscale-schalter@evereus.github.io ~/.config/tailscale-schalter
```

## Hinweis

Kein offizielles Produkt von Tailscale Inc.

## Lizenz

MIT, siehe [LICENSE](LICENSE).
