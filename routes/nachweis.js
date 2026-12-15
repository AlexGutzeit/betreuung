// Stundennachweis: Bring- und Abholzeiten eines Kindes für einen Monat — als Übersicht und als PDF zum
// Unterschreiben (für das Jugendamt, die Abrechnung mit den Eltern oder die eigenen Unterlagen).
//
// Gerechnet wird aus der Anwesenheit (routes/tag.js): Stunden = abgeholt − gebracht. Ein Tag ohne
// Abholzeit zählt NICHT mit und ist als „unvollständig" gekennzeichnet — lieber eine sichtbare Lücke als
// eine geratene Zahl auf einem Papier, das jemand unterschreibt.
//
// Das Team sieht jedes Kind, Eltern den Nachweis ihrer Kinder.
const express = require('express');
const PDFDocument = require('pdfkit');
const path = require('path');
const fs = require('fs');
const { getDb } = require('../database/init');
const { authenticate } = require('../middleware/auth');
const rechte = require('../rechte');
const b = require('../betreuung');
const feiertage = require('../feiertage');
const { berlinHeute, berlinJetzt } = require('../zeit');

const router = express.Router();
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

/** „7:30" aus Minuten */
const dauerText = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;

/** Der Nachweis eines Kindes für einen Monat ('JJJJ-MM'). */
function nachweis(db, kind, monat) {
  const [jahr, mon] = monat.split('-').map(Number);
  const von = `${monat}-01`;
  const bis = `${monat}-${String(new Date(Date.UTC(jahr, mon, 0)).getUTCDate()).padStart(2, '0')}`;
  const anwesend = new Map(db.prepare('SELECT * FROM anwesenheit WHERE kind_id = ? AND datum >= ? AND datum <= ?').all(kind.id, von, bis).map(a => [a.datum, a]));
  const abwesend = b.abwesenheitenIm(db, von, bis, [kind.id]);
  const frei = new Map(feiertage.feiertageZwischen(von, bis, feiertage.landAus(db)).map(f => [f.datum, f.name]));
  const zu = b.schliesstage(db, von, bis);
  const heute = berlinHeute();

  const tage = [];
  const summe = { minuten: 0, gebucht_minuten: 0, anwesend: 0, krank: 0, urlaub: 0, sonstiges: 0, unvollstaendig: 0 };
  for (const datum of b.tageZwischen(von, bis)) {
    const a = anwesend.get(datum);
    const wt = b.wochentag(datum);
    const betreut = rechte.inBetreuung(kind, datum);
    // Wochenende und Tage außerhalb der Betreuungszeit nur zeigen, wenn dort trotzdem etwas eingetragen ist
    if ((wt > 5 || !betreut) && !a) continue;
    const w = abwesend.find(x => x.von <= datum && x.bis >= datum);
    const feiertag = frei.get(datum), geschlossen = zu.get(datum);
    const gebucht = (feiertag || geschlossen || !betreut) ? null : b.gebuchtAm(kind, datum);
    const zeile = { datum, wt: b.WT_KURZ[wt - 1], gebucht: Array.isArray(gebucht) ? gebucht : null, gebracht: a ? a.gebracht : null, abgeholt: a ? a.abgeholt : null, minuten: 0, vermerk: '' };
    if (Array.isArray(gebucht)) summe.gebucht_minuten += b.minutenZwischen(gebucht[0], gebucht[1]);
    if (a && a.gebracht && a.abgeholt) {
      zeile.minuten = b.minutenZwischen(a.gebracht, a.abgeholt);
      summe.minuten += zeile.minuten; summe.anwesend++;
    } else if (a && a.gebracht && datum < heute) {
      zeile.vermerk = 'Abholzeit fehlt'; summe.unvollstaendig++;
    }
    if (!zeile.vermerk) {
      if (feiertag) zeile.vermerk = feiertag;
      else if (geschlossen) zeile.vermerk = `geschlossen: ${geschlossen}`;
      else if (w && !(a && a.gebracht)) { zeile.vermerk = b.ABWESENHEIT_TITEL[w.art]; if (gebucht) summe[w.art]++; }
    }
    tage.push(zeile);
  }
  return { kind: { id: kind.id, name: b.kindName(kind), geburtsdatum: kind.geburtsdatum || null }, monat, titel: `${MONATE[mon - 1]} ${jahr}`, von, bis, tage, summe };
}

function anfrage(req, res) {
  const db = getDb();
  let kind = rechte.kindFuer(db, req.user, req.query.kind_id, 'tagesnotiz');
  if (!kind) { res.status(404).json({ error: 'Kind nicht gefunden' }); return null; }
  // „geboren am" steht im Kopf des Nachweises — für eine Bezugsperson nur, wenn die Eltern den Geburtstag freigegeben haben
  if (!rechte.siehtGeburtstag(db, req.user, kind)) kind = { ...kind, geburtsdatum: null };
  const monat = String(req.query.monat || berlinHeute().slice(0, 7));
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monat)) { res.status(400).json({ error: 'Monat: erwartet JJJJ-MM.' }); return null; }
  return { db, kind, monat };
}

router.get('/', authenticate, (req, res) => {
  const a = anfrage(req, res); if (!a) return;
  res.json(nachweis(a.db, a.kind, a.monat));
});

router.get('/pdf', authenticate, (req, res) => {
  const a = anfrage(req, res); if (!a) return;
  const n = nachweis(a.db, a.kind, a.monat);
  const s = (k) => b.einstellung(a.db, k, '');
  const datumDe = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `Stundennachweis ${n.kind.name} ${n.titel}` } });
  const name = `Stundennachweis_${n.kind.name.replace(/[^\p{L}\p{N}]+/gu, '_')}_${n.monat}.pdf`;
  const ascii = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[^\x20-\x7e]/g, '-');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  doc.pipe(res);

  // Kopf: Einrichtung links, Logo rechts
  const breite = doc.page.width - 80;
  doc.font('Helvetica-Bold').fontSize(14).fillColor('#111').text(s('company_name') || 'Kindertagespflege', 40, 40, { width: breite - 120 });
  const anschrift = [s('company_street'), [s('company_zip'), s('company_city')].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
  if (anschrift) doc.font('Helvetica').fontSize(9).fillColor('#555').text(anschrift, 40, doc.y + 2, { width: breite - 120 });
  const logo = s('company_logo') ? path.join(__dirname, '..', s('company_logo')) : null;
  if (logo && fs.existsSync(logo)) { try { doc.image(logo, doc.page.width - 140, 32, { fit: [100, 46], align: 'right' }); } catch (_) { /* unlesbares Bild: ohne Logo */ } }

  doc.font('Helvetica-Bold').fontSize(16).fillColor('#111').text('Stundennachweis', 40, 96);
  doc.font('Helvetica').fontSize(11).text(n.titel, 40, 116);
  doc.fontSize(10).text(`Kind: ${n.kind.name}${n.kind.geburtsdatum ? '   ·   geboren am ' + datumDe(n.kind.geburtsdatum) : ''}`, 40, 134);

  // Tabelle
  const spalten = [['Datum', 40, 62], ['Tag', 104, 28], ['gebucht', 134, 84], ['gebracht', 220, 54], ['abgeholt', 276, 54], ['Stunden', 332, 50], ['Vermerk', 388, breite - 348]];
  let y = 160;
  const zeileH = 17;
  doc.rect(40, y, breite, zeileH).fill('#eef2f5');
  doc.fillColor('#111').font('Helvetica-Bold').fontSize(9);
  for (const [titel, x, w] of spalten) doc.text(titel, x + 4, y + 5, { width: w - 8, lineBreak: false });
  y += zeileH;
  doc.font('Helvetica').fontSize(9);
  for (const t of n.tage) {
    if (y > doc.page.height - 190) { doc.addPage(); y = 50; }
    const werte = [datumDe(t.datum), t.wt, t.gebucht ? `${t.gebucht[0]}–${t.gebucht[1]}` : '', t.gebracht || '', t.abgeholt || '', t.minuten ? dauerText(t.minuten) : '', t.vermerk];
    doc.fillColor(t.vermerk === 'Abholzeit fehlt' ? '#b91c1c' : '#111');
    spalten.forEach(([, x, w], i) => doc.text(werte[i], x + 4, y + 5, { width: w - 8, lineBreak: false, ellipsis: true }));
    doc.moveTo(40, y + zeileH).lineTo(40 + breite, y + zeileH).lineWidth(0.4).strokeColor('#cbd5e1').stroke();
    y += zeileH;
  }
  if (!n.tage.length) { doc.fillColor('#555').text('In diesem Monat gibt es keine Betreuungstage.', 44, y + 6); y += zeileH; }

  // Summen
  y += 12;
  doc.fillColor('#111').font('Helvetica-Bold').fontSize(10).text(`Betreute Stunden: ${dauerText(n.summe.minuten)}`, 40, y);
  doc.font('Helvetica').fontSize(9).fillColor('#333');
  const teile = [`Tage anwesend: ${n.summe.anwesend}`];
  if (n.summe.gebucht_minuten) teile.push(`gebucht: ${dauerText(n.summe.gebucht_minuten)} Std.`);
  if (n.summe.krank) teile.push(`krank: ${n.summe.krank}`);
  if (n.summe.urlaub) teile.push(`Urlaub: ${n.summe.urlaub}`);
  if (n.summe.sonstiges) teile.push(`sonst abwesend: ${n.summe.sonstiges}`);
  doc.text(teile.join('   ·   '), 40, y + 15);
  if (n.summe.unvollstaendig) {
    doc.fillColor('#b91c1c').text(`${n.summe.unvollstaendig} Tag(e) ohne Abholzeit sind in der Summe nicht enthalten.`, 40, y + 29);
  }

  // Unterschriften
  y = Math.max(y + 80, doc.page.height - 130);
  if (y > doc.page.height - 90) { doc.addPage(); y = doc.page.height - 130; }
  const feld = (x, w, text) => {
    doc.moveTo(x, y).lineTo(x + w, y).lineWidth(0.6).strokeColor('#111').stroke();
    doc.fillColor('#555').font('Helvetica').fontSize(8).text(text, x, y + 4, { width: w });
  };
  feld(40, 130, 'Ort, Datum');
  feld(190, 170, 'Unterschrift Kindertagespflegeperson');
  feld(380, breite - 340, 'Unterschrift Eltern');
  doc.fontSize(7).fillColor('#888').text(`Erstellt am ${datumDe(berlinHeute())} um ${berlinJetzt().slice(11, 16)} Uhr`, 40, doc.page.height - 60, { width: breite, align: 'right', lineBreak: false });
  doc.end();
});

module.exports = router;
module.exports.nachweis = nachweis;
