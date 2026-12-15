// Erzeugt das Standard-Icon-Set (Haus mit Herz auf dem Verlauf der Vorgabefarbe) aus public/icons/source.svg,
// dazu die einfarbigen Zeichen für Push-Meldungen (je Kategorie eines, plus das Abzeichen für die Statusleiste).
// Einmalig beim Einrichten oder nach einer Änderung der Vorlagen:  node scripts/generate-icons.js
//
// Wer in den Einstellungen ein eigenes App-Icon hochlädt, überschreibt nur, was die App AUSLIEFERT — diese
// Dateien bleiben die Vorgabe und der Rückfall.
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const SVG_PATH = path.join(__dirname, '..', 'public', 'icons', 'source.svg');
const MASKABLE_PATH = path.join(__dirname, '..', 'public', 'icons', 'source-maskable.svg');
const OUT_DIR = path.join(__dirname, '..', 'public', 'icons');
const SIZES = [16, 32, 72, 96, 128, 144, 152, 180, 192, 256, 384, 512];

// Zeichen der Push-Kategorien (push.js → KATEGORIEN): schwarze Umrisse auf durchsichtigem Grund, 24er-Raster.
// Das System färbt sie selbst ein; Farbe und Verlauf gingen dabei verloren.
const ZEICHEN = {
  'cat-bulletin': '<path d="M14.500 2.500 21.500 9.500 19.800 11.200 18.600 10.800 15 14.400 15.600 18.400 13.900 20.100 9.600 15.800 4 21.400 2.600 20 8.200 14.400 3.900 10.100 5.600 8.400 9.600 9 13.200 5.400 12.800 4.200z"/>',
  'cat-nachrichten': '<path d="M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10l-5 4.500V17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/>',
  'cat-termine': '<path fill-rule="evenodd" d="M7 2h2v2h6V2h2v2h2a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2V2zm-2 8v9h14v-9H5zm2 2h4v4H7v-4z"/>',
  'cat-absences': '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6V3z"/>',
  'cat-abholen': '<path fill-rule="evenodd" d="M6.200 5h11.600a2 2 0 0 1 1.900 1.400L21.500 12a2 2 0 0 1 .500 1.300V19a1 1 0 0 1-1 1h-1.500a1 1 0 0 1-1-1v-1h-13v1a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-5.700A2 2 0 0 1 2.500 12l1.800-5.600A2 2 0 0 1 6.200 5zm.300 2L5 11.500h14L17.500 7h-11zM6 13.500a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3zm12 0a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3z"/>',
  'cat-vorrat': '<path fill-rule="evenodd" d="M8 7V6a4 4 0 0 1 8 0v1h3a1 1 0 0 1 1 1.100l-1 12a1 1 0 0 1-1 .900H6a1 1 0 0 1-1-.900l-1-12A1 1 0 0 1 5 7h3zm2 0h4V6a2 2 0 0 0-4 0v1z"/>',
  'cat-tagesnotiz': '<path fill-rule="evenodd" d="M6 2h11a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm2 5v2h8V7H8zm0 4v2h8v-2H8zm0 4v2h5v-2H8z"/>',
  'cat-notes': '<path d="M16.800 2.600a2 2 0 0 1 2.800 0l1.800 1.800a2 2 0 0 1 0 2.800L8.500 20.100 3 21l.900-5.500L16.800 2.600z"/>',
};
// Abzeichen für die Statusleiste (Android): weißer Umriss, das Haus der App
const ABZEICHEN = '<path fill="#fff" fill-rule="evenodd" d="M12 2.500 1.500 12h3v9a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-9h3L12 2.500zm0 16.500c-3.200-2.200-4.600-3.700-4.600-5.400a2.450 2.450 0 0 1 4.600-1.200 2.450 2.450 0 0 1 4.600 1.200c0 1.700-1.400 3.200-4.600 5.400z"/>';
const zeichenSvg = (inhalt) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-3 -3 30 30" width="192" height="192">${inhalt}</svg>`);

async function run() {
  const svg = fs.readFileSync(SVG_PATH);
  // Randlos (ohne eigene runde Ecken): iOS rundet selbst ab und füllt durchsichtige Ecken schwarz
  const randlos = Buffer.from(svg.toString().replace(' rx="16"', ''));

  for (const size of SIZES) {
    await sharp(svg).resize(size, size).png().toFile(path.join(OUT_DIR, `icon-${size}x${size}.png`));
  }
  // Spezielle PWA-Datei-Namen (bestehende Bezeichner beibehalten)
  await sharp(svg).resize(192, 192).png().toFile(path.join(OUT_DIR, 'android-chrome-192x192.png'));
  await sharp(svg).resize(512, 512).png().toFile(path.join(OUT_DIR, 'android-chrome-512x512.png'));
  await sharp(randlos).resize(180, 180).flatten({ background: '#0a5a66' }).png().toFile(path.join(OUT_DIR, 'apple-touch-icon.png'));
  await sharp(randlos).resize(144, 144).png().toFile(path.join(OUT_DIR, 'mstile-144x144.png'));
  await sharp(svg).resize(16, 16).png().toFile(path.join(OUT_DIR, 'favicon-16x16.png'));
  await sharp(svg).resize(32, 32).png().toFile(path.join(OUT_DIR, 'favicon-32x32.png'));

  // Maskable-Variante: eigene Vorlage mit Verlauf bis zum Rand, Motiv in der sicheren Mitte
  await sharp(fs.readFileSync(MASKABLE_PATH)).resize(512, 512).png().toFile(path.join(OUT_DIR, 'maskable-icon-512x512.png'));

  // favicon.ico (Browser akzeptieren PNG unter .ico)
  await sharp(svg).resize(48, 48).png().toFile(path.join(OUT_DIR, 'favicon.ico'));

  for (const [name, inhalt] of Object.entries(ZEICHEN)) {
    await sharp(zeichenSvg(inhalt)).resize(192, 192).png().toFile(path.join(OUT_DIR, name + '.png'));
  }
  await sharp(zeichenSvg(ABZEICHEN)).resize(96, 96).png().toFile(path.join(OUT_DIR, 'badge-96x96.png'));

  console.log('Standard-Icons erzeugt in ' + OUT_DIR);
}

run().catch(e => { console.error(e); process.exit(1); });
