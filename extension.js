/* Tailscale-Schalter: Symbol neben der Uhr, Menü mit Ein/Aus-Schalter.
 * Schaltet über "tailscale up" / "tailscale down" (Benutzer muss Operator sein:
 * einmalig "sudo tailscale set --operator=$USER").
 * Optional: hängt ein Netzlaufwerk (z. B. smb://server/freigabe/) automatisch ein,
 * sobald Tailscale läuft und das Gerät im Tailnet online ist (Passwort aus dem
 * GNOME-Schlüsselbund), und hängt es vor "tailscale down" wieder aus.
 * Einstellung: ~/.config/tailscale-schalter/einstellungen.json, siehe README. */
const { GObject, St, Gio, GLib, Clutter } = imports.gi;
const Main = imports.ui.main;
const PanelMenu = imports.ui.panelMenu;
const PopupMenu = imports.ui.popupMenu;

const INTERVALL_S = 10;
const ORDNER = GLib.build_filenamev([GLib.get_user_config_dir(), 'tailscale-schalter']);
// Liegt diese Datei vor, ist das automatische Einhängen ausgeschaltet
const AUS_DATEI = GLib.build_filenamev([ORDNER, 'kein-automount']);
const EINST_DATEI = GLib.build_filenamev([ORDNER, 'einstellungen.json']);

// {"geraet": "server", "freigabe": "smb://server/daten/", "name": "Netzlaufwerk"}
// Ohne Datei (oder ohne "freigabe") wird der Netzlaufwerk-Teil ausgeblendet.
function einstellungenLesen() {
    try {
        const [ok, inhalt] = GLib.file_get_contents(EINST_DATEI);
        if (!ok)
            return null;
        const e = JSON.parse(imports.byteArray.toString(inhalt));
        if (!e.freigabe)
            return null;
        let uri = String(e.freigabe);
        if (!uri.endsWith('/'))
            uri += '/';
        const geraet = String(e.geraet || (uri.match(/^\w+:\/\/([^/]+)/) || [])[1] || '');
        return { geraet, uri, name: String(e.name || 'Netzlaufwerk') };
    } catch (e) {
        return null;
    }
}
const LW = einstellungenLesen();
const LW_GERAET = LW ? LW.geraet : '';
const LW_URI = LW ? LW.uri : '';
const LW_NAME = LW ? LW.name : '';

function ausfuehren(argv) {
    // Startet einen Befehl, liefert Promise {ok, stdout, stderr}
    return new Promise(resolve => {
        let proc;
        try {
            proc = Gio.Subprocess.new(argv,
                Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        } catch (e) {
            resolve({ ok: false, stdout: '', stderr: e.message });
            return;
        }
        // stdin wird sofort geschlossen: "gio mount" kann so nie auf eine Eingabe warten
        proc.communicate_utf8_async(null, null, (p, res) => {
            try {
                const [, out, err] = p.communicate_utf8_finish(res);
                resolve({ ok: p.get_successful(), stdout: out || '', stderr: err || '' });
            } catch (e) {
                resolve({ ok: false, stdout: '', stderr: e.message });
            }
        });
    });
}

function lwEingehaengt() {
    if (!LW)
        return false;
    return Gio.VolumeMonitor.get().get_mounts()
        .some(m => m.get_root().get_uri() === LW_URI);
}

const TailscaleKnopf = GObject.registerClass(
class TailscaleKnopf extends PanelMenu.Button {
    _init() {
        super._init(0.5, 'Tailscale-Schalter');
        this._icon = new St.Icon({ icon_name: 'network-vpn-symbolic', style_class: 'system-status-icon' });
        this._text = new St.Label({ text: 'TS', y_align: Clutter.ActorAlign.CENTER });
        const box = new St.BoxLayout({ style_class: 'panel-status-menu-box' });
        box.add_child(this._icon);
        box.add_child(this._text);
        this.add_child(box);

        this._schalter = new PopupMenu.PopupSwitchMenuItem('Tailscale', false);
        this._schalter.connect('toggled', (item, an) => this._schalten(an));
        this.menu.addMenuItem(this._schalter);

        this._info = new PopupMenu.PopupMenuItem('Status wird geladen …', { reactive: false });
        this.menu.addMenuItem(this._info);

        this._lwTrenner = new PopupMenu.PopupSeparatorMenuItem();
        this.menu.addMenuItem(this._lwTrenner);
        this._lwInfo = new PopupMenu.PopupMenuItem(`${LW_NAME}: …`, { reactive: false });
        this.menu.addMenuItem(this._lwInfo);
        this._lwOeffnen = new PopupMenu.PopupMenuItem(`${LW_NAME} öffnen`);
        this._lwOeffnen.connect('activate', () => this._lwOeffnenKlick());
        this.menu.addMenuItem(this._lwOeffnen);
        this._lwAbmelden = new PopupMenu.PopupMenuItem(`${LW_NAME} aushängen`);
        this._lwAbmelden.connect('activate', () => this._lwAushaengen(true));
        this.menu.addMenuItem(this._lwAbmelden);
        this._autoSchalter = new PopupMenu.PopupSwitchMenuItem('Automatisch einhängen',
            !GLib.file_test(AUS_DATEI, GLib.FileTest.EXISTS));
        this._autoSchalter.connect('toggled', (item, an) => this._autoSetzen(an));
        this.menu.addMenuItem(this._autoSchalter);
        if (!LW)
            [this._lwTrenner, this._lwInfo, this._lwOeffnen, this._lwAbmelden, this._autoSchalter]
                .forEach(i => i.hide());

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const neu = new PopupMenu.PopupMenuItem('Status aktualisieren');
        neu.connect('activate', () => this._aktualisieren());
        this.menu.addMenuItem(neu);

        this.menu.connect('open-state-changed', (m, offen) => { if (offen) this._aktualisieren(); });
        this._beschaeftigt = false;
        this._lwErreichbar = false;   // letzter bekannter Zustand: läuft Tailscale + Gerät online?
        this._haengtEin = false;
        this._aktualisieren();
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, INTERVALL_S, () => {
            this._aktualisieren();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _anzeigen(zustand, zeile) {
        // zustand: 'an' | 'aus' | 'fehler'
        this._schalter.setToggleState(zustand === 'an');
        this._icon.opacity = zustand === 'an' ? 255 : 110;
        this._text.opacity = zustand === 'an' ? 255 : 110;
        this._text.text = zustand === 'an' ? 'TS' : (zustand === 'aus' ? 'TS aus' : 'TS ?');
        this._info.label.text = zeile;
    }

    _lwAnzeigen(erreichbar) {
        const drin = lwEingehaengt();
        let t;
        if (this._haengtEin)
            t = `${LW_NAME} wird eingehängt …`;
        else if (drin)
            t = `${LW_NAME}: eingehängt`;
        else if (erreichbar)
            t = `${LW_NAME}: nicht eingehängt`;
        else
            t = `${LW_NAME}: ${LW_GERAET} nicht erreichbar`;
        this._lwInfo.label.text = t;
        this._lwOeffnen.label.text = drin ? `${LW_NAME} öffnen` : `${LW_NAME} einhängen und öffnen`;
        this._lwOeffnen.setSensitive(erreichbar || drin);
        this._lwAbmelden.setSensitive(drin);
    }

    async _aktualisieren() {
        if (this._beschaeftigt)
            return;
        const r = await ausfuehren(['tailscale', 'status', '--json']);
        if (this._zerstoert)
            return;
        let d = null;
        try { d = JSON.parse(r.stdout); } catch (e) { }
        let erreichbar = false;
        if (!d) {
            this._anzeigen('fehler', 'Tailscale-Dienst nicht erreichbar');
        } else if (d.BackendState === 'Running') {
            const ip = (d.Self && d.Self.TailscaleIPs && d.Self.TailscaleIPs[0]) || '';
            const peers = Object.values(d.Peer || {});
            const online = peers.filter(p => p.Online).length;
            this._anzeigen('an', `Verbunden ${ip} · ${online}/${peers.length} Geräte online`);
            const geraet = LW && peers.find(p => p.HostName === LW_GERAET ||
                (p.DNSName || '').startsWith(LW_GERAET + '.'));
            erreichbar = !!(geraet && geraet.Online);
        } else if (d.BackendState === 'NeedsLogin') {
            this._anzeigen('aus', 'Anmeldung nötig (tailscale up im Terminal)');
        } else {
            this._anzeigen('aus', 'Ausgeschaltet');
        }

        // Nur beim Wechsel "Gerät nicht erreichbar" -> "erreichbar" automatisch einhängen.
        // So hängt der Schalter die Platte nicht sofort wieder ein, wenn man sie
        // selbst (z. B. im Dateimanager) ausgehängt hat.
        const neuErreichbar = erreichbar && !this._lwErreichbar;
        this._lwErreichbar = erreichbar;
        if (neuErreichbar && this._autoSchalter.state && !lwEingehaengt())
            this._lwEinhaengen(false);
        this._lwAnzeigen(erreichbar);
    }

    async _lwEinhaengen(meldenWennOk) {
        if (!LW || this._haengtEin)
            return false;
        this._haengtEin = true;
        this._lwAnzeigen(this._lwErreichbar);
        const r = await ausfuehren(['timeout', '40', 'gio', 'mount', LW_URI]);
        this._haengtEin = false;
        if (this._zerstoert)
            return false;
        const ok = r.ok || lwEingehaengt();
        if (!ok) {
            const grund = (r.stderr || r.stdout).trim().split('\n').pop() || 'Zeitüberschreitung';
            Main.notify(LW_NAME, `Einhängen fehlgeschlagen: ${grund}`);
        } else if (meldenWennOk) {
            Main.notify(LW_NAME, 'Eingehängt');
        }
        this._lwAnzeigen(this._lwErreichbar);
        return ok;
    }

    async _lwAushaengen(melden) {
        if (!lwEingehaengt())
            return true;
        const r = await ausfuehren(['timeout', '20', 'gio', 'mount', '-u', LW_URI]);
        if (this._zerstoert)
            return false;
        const ok = !lwEingehaengt();
        if (!ok && melden)
            Main.notify(LW_NAME, 'Aushängen fehlgeschlagen – ist noch eine Datei geöffnet? ' +
                (r.stderr || '').trim().split('\n').pop());
        this._lwAnzeigen(this._lwErreichbar);
        return ok;
    }

    async _lwOeffnenKlick() {
        if (!lwEingehaengt() && !(await this._lwEinhaengen(false)))
            return;
        try {
            Gio.AppInfo.launch_default_for_uri(LW_URI, global.create_app_launch_context(0, -1));
        } catch (e) {
            Main.notify(LW_NAME, `Öffnen fehlgeschlagen: ${e.message}`);
        }
    }

    _autoSetzen(an) {
        try {
            if (an) {
                if (GLib.file_test(AUS_DATEI, GLib.FileTest.EXISTS))
                    Gio.File.new_for_path(AUS_DATEI).delete(null);
                if (this._lwErreichbar && !lwEingehaengt())
                    this._lwEinhaengen(true);
            } else {
                GLib.mkdir_with_parents(GLib.path_get_dirname(AUS_DATEI), 0o700);
                GLib.file_set_contents(AUS_DATEI, '');
            }
        } catch (e) {
            Main.notify('Tailscale-Schalter', `Einstellung nicht gespeichert: ${e.message}`);
        }
    }

    async _schalten(an) {
        this._beschaeftigt = true;
        this._info.label.text = an ? 'Wird eingeschaltet …' : 'Wird ausgeschaltet …';
        // Vor dem Ausschalten das Netzlaufwerk sauber aushängen,
        // sonst hängt der Dateimanager an der toten Verbindung.
        if (!an)
            await this._lwAushaengen(true);
        const r = await ausfuehren(['tailscale', an ? 'up' : 'down']);
        this._beschaeftigt = false;
        if (this._zerstoert)
            return;
        if (!r.ok) {
            let text = (r.stderr || r.stdout).trim().split('\n')[0];
            if (/access denied|operator|permission/i.test(r.stderr))
                text = 'Keine Berechtigung. Einmalig im Terminal: sudo tailscale set --operator=$USER';
            Main.notify('Tailscale', text);
        }
        this._aktualisieren();
    }

    destroy() {
        this._zerstoert = true;
        if (this._timer) {
            GLib.source_remove(this._timer);
            this._timer = 0;
        }
        super.destroy();
    }
});

let knopf = null;

function init() {
}

function enable() {
    knopf = new TailscaleKnopf();
    // Mitte der Leiste, direkt rechts neben der Uhr
    Main.panel.addToStatusArea('tailscale-schalter', knopf, 1, 'center');
}

function disable() {
    if (knopf) {
        knopf.destroy();
        knopf = null;
    }
}
