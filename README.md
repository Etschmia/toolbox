# tools.martuni.de — Toolbox

Kleine Browser-Werkzeuge, gebaut nach demselben Muster wie
[notes.martuni.de](https://notes.martuni.de) (Vanilla JS/CSS ohne Build,
dependency-freier Node-Server, Caddy davor, Depot Design System).

## Werkzeuge

| Pfad | Was | Server nötig? |
|---|---|---|
| `/qr` | **QR erstellen** aus Text/URL, Bitcoin-URI (BIP-21) oder WLAN-Zugang. Export: PNG in die Zwischenablage, PNG-/SVG-Download. | nein — läuft komplett lokal |
| `/scan` | **QR scannen** per Kamera (Frontkamera gespiegelt, Kamerawahl, Taschenlampe wenn vorhanden), aus Datei, per Einfügen (Strg/⌘ V) oder Drag & Drop. Erkennt Link, otpauth (2FA → Passwort-App), WLAN, Bitcoin/Lightning, mailto/tel/sms, geo, vCard/MECARD (→ .vcf), vEvent (→ .ics), sonstige App-Schemata; `javascript:`/`data:` werden nie verlinkt. Decoder: nativer `BarcodeDetector`, sonst `lib/jsQR.js`. | nein — läuft komplett lokal |
| `/secret` | Geheimnis (Passwort, Text) als selbstvernichtender Link. **Ende-zu-Ende verschlüsselt** (AES-256-GCM im Browser); der Schlüssel steht im URL-Fragment `#…`, das der Browser nie an den Server schickt. Modi: *sofort nach erstem Lesen* oder *N Stunden nach erstem Lesen*; ungeöffnet 7 Tage. Optional zusätzliche Passphrase (PBKDF2, 300k Runden). | ja — speichert nur Chiffrat |
| `/short` | Kurzlinks `tools.martuni.de/<code>`. **Anlegen nur mit Schlüssel** (`TOOLS_KEY` in `.env`), damit der Dienst nicht als Spam-/Phishing-Weiche missbraucht wird. Auflösen ist offen; Aufrufzähler per `/api/short/<code>`. | ja |
| `/textile` | **Textile ⇄ Markdown**: Redmine-Textile ↔ GitHub-Markdown (GFM). Einfügen, Datei öffnen oder hineinziehen; Richtung wird erkannt (Dateiendung, sonst Inhalt) und lässt sich von Hand umschalten. Was sich nicht sauber übertragen lässt (Hoch-/Tiefstellung, Stile, Ausrichtung, Zellverbund …), wird mit Zeilennummer gemeldet; für Textile → Markdown lässt sich stattdessen HTML erzeugen. Redmine-Verweise (`#123`, `[[Wiki]]`, `{{toc}}`, `commit:…`) bleiben unverändert. Vorschau der Markdown-Seite. | nein — läuft komplett lokal |

| `/image` | **Bild bereinigen**: EXIF/Metadaten entfernen (Canvas-Neuzeichnung), verkleinern, Format PNG/JPEG/WebP. | nein — läuft komplett lokal |
| `/dns` | **DNS & SSL**: A/AAAA/MX/TXT/SPF/DMARC/CNAME/NS und TLS-Zertifikat (Laufzeit, Aussteller, SAN) eines öffentlichen Hostnamens. Private/interne Ziele werden abgelehnt (kein SSRF). | ja — Abfrage über den Server |
| `/json` | **JSON & Kodierung**: JSON formatieren/minifizieren/validieren, JWT nur dekodieren (keine Signaturprüfung), Base64 und URL kodieren. | nein — läuft komplett lokal |
| `/time` | **Zeit**: Unix-Zeitstempel ⇄ Datum, Zeitzonen-Umrechnung (Intl), Cron-Ausdruck erklären mit nächsten Ausführungen. | nein — läuft komplett lokal |
| `/pass` | **Passwort erzeugen**: Zeichen-Passwort oder Merk-Satz (eingebettete Wortliste), Entropie in Bit. Nichts wird gespeichert. | nein — läuft komplett lokal |
| `/diff` | **Textvergleich**: zeilenweiser Diff zweier Texte oder Dateien. | nein — läuft komplett lokal |
| `/hash` | **Hash berechnen**: SHA-256/SHA-512 von Text oder Datei (WebCrypto), Vergleich mit erwartetem Wert. Kein MD5/SHA-1. | nein — läuft komplett lokal |
| `/card` | **Kontaktkarte**: vCard (.vcf) + QR-Code erzeugen. | nein — läuft komplett lokal |
| `/ics` | **Kalendereintrag**: .ics-Datei + QR-Code erzeugen, auch ganztägig. | nein — läuft komplett lokal |
| `/fen` | **Schach-FEN**: Stellung als Brett anzeigen und validieren, Beispiele, Brett drehen. Keine Engine. | nein — läuft komplett lokal |
| `/hook` | **Webhook-Test**: temporäre Adresse `/h/<id>` nimmt Anfragen entgegen und zeigt Methode/Header/Body (Zugangsdaten maskiert). **Anlegen nur mit Schlüssel**, 24 Stunden gültig, letzte 50 Anfragen, Ansicht nur mit eigenem Schlüssel. | ja |

| `/ip` | **Eigene IP** als Text. `curl tools.martuni.de` / `wget -qO- tools.martuni.de` (alles ohne `Mozilla/` im User-Agent) bekommt auf `/` ebenfalls nur die IP. `ipv4.`/`ipv6.tools.martuni.de` erzwingen die Adressfamilie. | ja |

Statuszeile (Footer jeder Seite): IPv4, IPv6 und Browserkennung. Die jeweils andere Adressfamilie
fragt der Browser über `ipv4.tools.martuni.de` (DNS: nur A) bzw. `ipv6.tools.martuni.de` (nur AAAA)
an `/api/ip` ab; fehlt eine, steht dort „–“.

Link-Formate: Geheimnisse `/s/<12 Zeichen>#<key>`, Kurzlinks `/<3–32 Zeichen>`, Webhook-Bins `/h/<12 Zeichen>` (Ansichtsschlüssel nur im Browser).

## Sicherheit / Datenfluss (Geheimnis)

1. Browser erzeugt 32 Zufallsbytes (→ Fragment), verschlüsselt mit AES-GCM,
   `POST /api/secret { ct, iv, mode, hours, pass }`.
2. Server legt `data/<id>.json` (0600) ab. Kein Klartext, kein Schlüssel.
3. Empfänger öffnet `/s/<id>#key` → Bestätigungsseite (Link-Previews von
   Messengern lösen das Öffnen also **nicht** aus) → `POST /api/secret/<id>/open`
   liefert das Chiffrat; bei `once` wird die Datei dabei gelöscht, bei `hours`
   startet die Frist. Entschlüsselung im Browser.
4. Caddy-Log enthält nur `/s/<id>` (nie das Fragment); `Referrer-Policy: no-referrer`.

## Sprachen

Die Oberfläche gibt es auf Deutsch, Englisch, Armenisch und Russisch — Umschalter in der
Menüleiste neben dem Theme-Knopf. Voreinstellung: zuletzt gewählte Sprache (`localStorage`),
sonst Browser-Sprache, sonst Deutsch. Alle Texte liegen in `public/i18n.js`; statische Texte
in den HTML-Seiten werden über `data-i18n`-Attribute befüllt, dynamische über `t()`/`tn()`.
Server-Fehler tragen einen `code`, den der Browser übersetzt (`error` bleibt als Fallback).

## Technik

- `server.js` — Node ≥ 20 ohne Abhängigkeiten, Port 8341. API + Kurzlink-Redirects,
  lokal auch statischer Server. Rate-Limit fürs Anlegen (60/h pro IP), Aufräumen alle 15 min.
- `public/` — Seiten `index`, `qr`, `scan`, `secret`, `open` (`/s/*`), `short`, `textile`, `image`, `dns`, `json`, `time`, `pass`, `diff`, `hash`, `card`, `ics`, `fen`, `hook`; `toolbox-lib.js` (reine Logik: Cron, Diff, Passwort, FEN, vCard/ICS, Kodierung — auch in Node testbar);
  `common.js` (Topbar/Theme/Toast/Clipboard), `i18n.js` (Übersetzungen), `crypto.js`, `lib/qrcode.js`
  (Kazuhiko Arase, MIT), `lib/jsQR.js` (Cosmo Wolfe, Apache-2.0; nur geladen,
  wenn der Browser keinen `BarcodeDetector` hat, z. B. Firefox).
- `public/markup.js` — Textile ⇄ Markdown-Konverter (Browser und Node). Textile wird mit eigenem
  Parser gelesen, Markdown mit dem Lexer von `lib/marked.umd.js` (marked 18, MIT); die Vorschau
  rendert mit marked + `lib/purify.min.js` (DOMPurify 3, Apache-2.0/MPL-2.0). Tests: `node --test`.
- `design/` — Kopie der Depot-Tokens (Quelle: `notes/design`).
- `.env` — `TOOLS_KEY=…` (nicht im Repo; wird von der systemd-Unit geladen).

## Entwicklung

```sh
TOOLS_KEY=test node server.js     # http://127.0.0.1:8341
```

## Betrieb

```sh
sudo cp deploy/tools-app.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now tools-app
sudo cp deploy/tools.caddy /etc/caddy/sites/ && sudo systemctl reload caddy
sudo systemctl status tools-app
```
