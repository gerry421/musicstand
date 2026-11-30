# MusicStand

A sheet-music reader you host yourself. It runs in Safari on the iPad and in Chrome
on a Chromebook (or any browser), and installs to the Home Screen like an app.
Nothing goes through the App Store.

**What it does**
- Shows PDFs sharply at any zoom: pages are drawn at the screen's full pixel density,
  and the next pages are prepared in advance so page turns are instant.
- Scans music with the camera. It finds the page edges, straightens the photo, whitens
  the paper, and saves the result as a PDF. You can also add pages from Photos.
- Imports PDF, photos (JPG/PNG/HEIC), MusicXML (`.musicxml`, `.xml`, `.mxl`) and MIDI.
  MIDI is converted to notation as an approximation (see the limits below).
- Lets you mark up the music with an Apple Pencil (pressure-sensitive), a finger, or a
  mouse: pen, highlighter, eraser, text, and tap-to-place symbols (dynamics, hairpins,
  fingerings 0–5, up/down bow, breath, fermata, accent, caesura, circle, box, rit.,
  a tempo, "watch" glasses, arrow). Undo/redo. Saving is automatic.
- Turns pages with a Bluetooth foot pedal (with a "Set up my pedal" learn button), with
  taps on the left/right third of the music, with swipes, or with the big edge buttons.
  Settings › Turning pages chooses taps, swipes, both, or neither.
- Edits pages: add pages (camera, Photos, or another PDF), rotate a page, move a page,
  delete a page. Markings follow their page.
- View options: one or two pages, fit page or fit width, **trim white margins**
  (makes the music bigger), night mode, and zoom (buttons, pinch, Ctrl+scroll).
- Exports a PDF with your markings built in, or a clean copy.
- **Folders.** Organise music into folders inside folders (Orchestra › Winter concert).
  Import or scan while inside a folder and the music lands there. "Move to folder" works
  on any piece. Search looks in every folder.
- **Programs.** A program is a running order for a concert or lesson: page ranges from
  different pieces, in the order you'll play them (e.g. Meditation pp. 1–3, then Czardas
  p. 2). Tap **Play** and the pages flow one after another with the pedal or taps. The
  side rail shows which piece and page you're on, and a banner names each new piece as
  you reach it. Markings belong to the piece, so a mark made during a program also shows
  when the piece is opened on its own, and the reverse. Add pages from the program
  screen, or from inside any piece with More › "Add page to a program". Export a whole
  program as one PDF, which works as a concert binder.
- **Accounts:** each person gets their own library and markings, kept on your server
  and synced to every device they sign in on. An admin adds people. "Send a copy to…"
  gives a piece (with or without your markings) to someone else's library.
- **Works offline.** Music already on a device opens with no internet, and changes sync
  when it's back online. Markings from two devices merge, so nothing is lost.
- **Thumb-friendly.** Every control sits in a rail at the left or right edge.

## Where the music is kept

The sign-in screen offers three choices:

1. **Google Drive** (recommended). Each person taps *Continue with Google Drive* and
   signs in with their own Google account. Nothing needs sharing or setting up. MusicStand
   makes a `MusicStand` folder in their Drive:
   - `MusicStand/Music/` holds the pieces as normal PDFs, named after the piece, so they
     can be opened anywhere.
   - `MusicStand/App data/` holds small files for markings, folders and programs.

   It asks only for Google's `drive.file` permission, so it can see the files it made
   and nothing else. Everything also stays on each device, so music opens offline.
   Google's sign-in for web apps lasts about an hour. After that, the Sync button reads
   **Reconnect**, and one tap fixes it. Music that started "on this device only" can be
   copied into Drive the first time someone connects.
2. **This device only.** No account; the music lives in that browser.
3. **A MusicStand server** (below), for a family or studio that wants its own server,
   with "Send a copy to…" between people.

### One-time Google setup (for whoever hosts the app)
Google only lets registered web apps use Drive. This is free and takes about 10 minutes:
1. Go to https://console.cloud.google.com, create a project (e.g. "MusicStand") and
   enable the **Google Drive API** for it.
2. **Google Auth Platform › Branding:** app name "MusicStand", your email, home page
   (the app's address) and privacy policy (`privacy.html` in this app). Don't upload a
   logo, because a logo triggers Google's review.
   **Data access:** add the scope `.../auth/drive.file`.
   **Audience:** External, then **Publish app**. `drive.file` is non-sensitive, so
   there's no review process.
3. **Clients › Create client › Web application**:
   - Authorised JavaScript origins: `https://gerry421.github.io`
   - Authorised redirect URIs: `https://gerry421.github.io/musicstand/`
4. Put the client ID into `public/js/config.js` (`GOOGLE_CLIENT_ID`) and push.

(This copy is registered in the Google Cloud project "My First Project"
(serious-physics-471517-h1) on gerry.gianutsos@gmail.com, client "MusicStand web app".)

Anyone else can use this same copy with their own Google account. Someone hosting their
own copy repeats these steps with their own address.

## Use it right away: GitHub Pages

**https://www.flippinlost.com** (GitHub Pages with a custom domain; the old
gerry421.github.io/musicstand address forwards there)

Every push to `main` publishes the `public/` folder there
(`.github/workflows/pages.yml`). Pages only serves files, so this copy:
- works fully on its own. Tap **Use on this device** and your music and markings are
  stored in that browser, offline included;
- can also sign in to your own MusicStand server for accounts and sync. Enter the
  server's address under "Server address". The server must allow the app's address:
  `ALLOW_ORIGIN=https://www.flippinlost.com,https://flippinlost.com` (comma-separated;
  already set in `docker-compose.yml`).

The family server runs at **https://sync.flippinlost.com** on g-serv (for accounts that
can't use Google sign-in, such as school Google accounts).

## Run the server on the droplet (g-serv)

HTTPS is required for offline mode and the Home Screen install, so put it behind nginx
with a certificate.

```bash
# on the droplet
cd /var/www && git clone <this folder> musicstand     # or scp/rsync the folder
cd /var/www/musicstand
mkdir -p data
docker compose up -d --build                          # listens on 127.0.0.1:8090

# g-serv uses Apache:
cp deploy/apache-musicstand.conf /etc/apache2/sites-available/musicstand.conf
a2ensite musicstand && systemctl reload apache2
certbot --apache -d sync.flippinlost.com

# (or with nginx: deploy/nginx-musicstand.conf, then certbot --nginx -d <name>)
```

To update the server later: `cd /var/www/musicstand && git pull && docker compose up -d --build`.

Without Docker: install Node 18 or newer, then use `deploy/musicstand.service`. The
server uses only Node's built-in modules, so there's no `npm install` on the server.

Open the site. The first visit asks you to create the first account, which becomes the
administrator. Add everyone else in **Settings › People**.

**Back up `data/`** (or `/var/lib/musicstand`). It holds every person's PDFs and markings
as plain files: `data/u/<person>/<piece>/blob-src` is the PDF itself.

## Install on the iPad
1. Open the site in **Safari**.
2. Tap Share › **Add to Home Screen**.
3. Launch it from the Home Screen icon. It runs full-screen, and the music stays stored
   on the device.

Pair the foot pedal in iPad Settings › Bluetooth. Then in MusicStand open
Settings › **Set up my pedal** and press the pedal's two switches. Most pedals (AirTurn,
PageFlip, Donner, etc.) already work, because they send arrow or Page Up/Down keys. Use
the pedal's keyboard mode, not its "app" or MIDI mode.

## Install on a Chromebook
Open the site in Chrome. Click the install icon in the address bar (or ⋮ › Cast, save
and share › Install page as app). Sign in with your own account. A pedal works the same
way as on the iPad.

## Limits
- **Scans stay images.** A scanned page becomes a PDF picture of the music, not notes
  the app can play. Turning scans into notes would need Audiveris (as in PlayAlong);
  there's a natural place to add it later.
- **MIDI is approximate.** MIDI files have no notation information. Notes are snapped to
  16ths, so triplets and swing come out clumsy. Piano parts are split at middle C.
  Drum tracks are skipped.
- **No Pencil double-tap.** Apple doesn't give web apps the Pencil double-tap gesture.
  Use the Eraser button instead.
- **Sign-in is simple.** Names and passwords are stored with scrypt hashing. Keep it
  behind HTTPS. Sign-in tokens last a year, or until "Sign out".

## Files
- `public/`: the web app (plain JavaScript modules, no build step). `public/vendor/`
  holds pdf.js, pdf-lib, OpenSheetMusicDisplay and @tonejs/midi.
- `server/server.js`: accounts, sync, and serving the app.
- `deploy/`: nginx and systemd examples.
- `tools/update-vendor.sh`: refreshes the bundled libraries.

After changing anything in `public/`, bump `VERSION` in `public/sw.js` so installed
copies pick up the update the next time they open.
