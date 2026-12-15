// Geburtstage nur mit Freigabe — „jeder für sich und sein Kind".
//   * Den Geburtstag eines KINDES sehen das Team und seine Eltern. Alle anderen (andere Familien, auch die eigenen
//     Bezugspersonen) nur, wenn die Eltern ihn freigegeben haben — und freigeben können ihn NUR die Eltern.
//   * Den Geburtstag eines ERWACHSENEN (Team, Eltern, Bezugsperson) sieht jemand anderes nur, wenn derjenige ihn
//     selbst freigegeben hat. Gespeichert wird Tag und Monat, kein Jahr.
//   node tests/geburtstage.js
(async () => {
  const t = await require('./hilfen/app')('geburtstage');
  const b = require('../betreuung');
  const { berlinHeute } = require('../zeit');
  const heute = berlinHeute(), monat = heute.slice(0, 7);
  // Geburtstage in den nächsten Tagen — relativ zu heute, damit der Test an jedem Tag dasselbe sieht (29.2. umgehen)
  const bald = (n) => { let d = b.tagPlus(heute, n); if (d.slice(5) === '02-29') d = b.tagPlus(d, 1); return d; };
  const emmaTag = bald(3), finnTag = bald(5), mamaTag = bald(2), beaTag = bald(6);
  const emmaGeburt = `${Number(emmaTag.slice(0, 4)) - 2}${emmaTag.slice(4)}`, finnGeburt = `${Number(finnTag.slice(0, 4)) - 1}${finnTag.slice(4)}`;

  const bea = await t.konto({ username: 'bea', name: 'Bea Betreuerin', role: 'betreuer' });
  const sommer = await t.familie('Familie Sommer', [{ vorname: 'Emma', geburtsdatum: emmaGeburt }, { vorname: 'Paul' }], [{ username: 'mama.sommer', name: 'Maria Sommer' }, { username: 'papa.sommer', name: 'Peter Sommer' }]);
  const winter = await t.familie('Familie Winter', [{ vorname: 'Finn', geburtsdatum: finnGeburt }], [{ username: 'wilma.winter', name: 'Wilma Winter' }]);
  const emma = sommer.kinder[0], finn = winter.kinder[0];
  const [mama, papa] = sommer.eltern, wilma = winter.eltern[0];
  const omaEintrag = (await t.req('POST', `/api/familien/${sommer.id}/bezugspersonen`, t.leitung, { name: 'Helga Sommer', beziehung: 'Oma', abholen: true, rechte: { tagesnotiz: true } })).body.bezugsperson;
  const oma = await t.konto({ username: 'oma.helga', name: 'Helga Sommer', role: 'eltern', bezug_id: omaEintrag.id });
  await t.gemeldet();

  // Was sieht dieses Konto: Startseite (14 Tage) und Kalender (30 Tage) — als „Name:Art:Alter"
  const kurz = (liste) => liste.map(g => `${g.name}:${g.art}:${g.alter === null ? '-' : g.alter}`).sort();
  const sieht = async (token) => {
    const s = await t.req('GET', '/api/start', token), k = await t.req('GET', `/api/termine?von=${heute}&bis=${b.tagPlus(heute, 30)}`, token);
    return { start: kurz(s.body.geburtstage), kalender: kurz(k.body.geburtstage), roh: JSON.stringify([s.body.geburtstage, k.body.geburtstage]) };
  };
  const gleich = (x, soll) => JSON.stringify(x.start) === JSON.stringify(soll) && JSON.stringify(x.kalender) === JSON.stringify(soll);
  const steckbrief = async (token, id) => (await t.req('GET', `/api/kinder/${id}`, token)).body.kind;

  // ── 1. Ohne Freigabe ────────────────────────────────────────────────────────────────────────
  t.abschnitt('Ohne Freigabe: Geburtstage der Kinder sehen nur ihre Eltern und das Team');
  let x = await sieht(mama.token);
  t.ok('Mutter Sommer: nur Emma (wird 2)', gleich(x, ['Emma:kind:2']), x);
  x = await sieht(wilma.token);
  t.ok('Mutter Winter: nur Finn (wird 1) — nichts von Emma', gleich(x, ['Finn:kind:1']), x);
  x = await sieht(oma.token);
  t.ok('die Oma (Bezugsperson bei Familie Sommer): keinen — auch nicht den des Enkelkinds', gleich(x, []), x);
  x = await sieht(bea.token);
  t.ok('das Team: beide Kinder', gleich(x, ['Emma:kind:2', 'Finn:kind:1']), x);
  let k = await steckbrief(oma.token, emma.id);
  t.ok('Steckbrief bei der Oma: weder Geburtsdatum noch Alter', k.geburtsdatum === null && k.alter === null && !k.alter_text, [k.geburtsdatum, k.alter, k.alter_text]);
  let r = await t.req('GET', `/api/nachweis?kind_id=${emma.id}&monat=${monat}`, oma.token);
  t.ok('Stundennachweis der Oma (Haken „Tagesnotiz"): ohne „geboren am"', r.status === 200 && r.body.kind.geburtsdatum === null, r.body.kind);
  r = await t.req('GET', '/api/kinder', oma.token, null, true);
  const alles = [r.puffer.toString(), (await t.req('GET', '/api/users/meine-daten', oma.token, null, true)).puffer.toString(), (await sieht(oma.token)).roh].join('\n');
  t.ok('das Geburtsdatum steht in keiner Antwort an die Oma (Kinder, Datenauskunft, Start, Kalender)', !alles.includes(emmaGeburt) && !alles.includes(emmaTag), alles.slice(0, 200));
  k = await steckbrief(mama.token, emma.id);
  t.ok('Gegenprobe: Die Mutter sieht Datum und Alter — und dass nichts freigegeben ist', k.geburtsdatum === emmaGeburt && k.alter === 1 && k.geburtstag_zeigen === false, [k.geburtsdatum, k.alter, k.geburtstag_zeigen]);
  r = await t.req('GET', `/api/nachweis?kind_id=${emma.id}&monat=${monat}`, mama.token);
  t.ok('Gegenprobe: Im Nachweis der Mutter steht „geboren am"', r.body.kind.geburtsdatum === emmaGeburt);

  // ── 2. Wer freigeben darf ───────────────────────────────────────────────────────────────────
  t.abschnitt('Freigeben können NUR die Eltern des Kindes');
  r = await t.req('PUT', `/api/kinder/${emma.id}`, t.leitung, { geburtstag_zeigen: true, hinweise: 'Schläft mit Hase' });
  t.ok('die Leitung ändert den Steckbrief — die Freigabe setzt sie damit NICHT', r.status === 200 && r.body.kind.hinweise === 'Schläft mit Hase' && r.body.kind.geburtstag_zeigen === false, r.body.kind);
  r = await t.req('POST', '/api/kinder', t.leitung, { familie_id: winter.id, vorname: 'Neu', geburtsdatum: finnGeburt, geburtstag_zeigen: true });
  t.ok('auch beim Anlegen nicht: Ein neues Kind beginnt ohne Freigabe', r.status === 201 && r.body.kind.geburtstag_zeigen === false, r.body.kind);
  await t.req('DELETE', `/api/kinder/${r.body.kind.id}`, t.leitung);
  r = await t.req('PUT', `/api/kinder/${emma.id}`, oma.token, { geburtstag_zeigen: true });
  t.ok('die Oma nicht → 403', r.status === 403, r.body);
  r = await t.req('PUT', `/api/kinder/${emma.id}`, wilma.token, { geburtstag_zeigen: true });
  t.ok('eine andere Familie nicht → 404', r.status === 404);
  t.ok('Gegenprobe: In der Datenbank steht nach alldem keine Freigabe', t.db().prepare('SELECT COUNT(*) AS n FROM kinder WHERE geburtstag_zeigen = 1').get().n === 0);
  await t.gemeldet();

  r = await t.req('PUT', `/api/kinder/${emma.id}`, mama.token, { geburtstag_zeigen: true });
  t.ok('die Mutter gibt Emmas Geburtstag frei → 200', r.status === 200 && r.body.kind.geburtstag_zeigen === true, r.body);
  const prot = t.db().prepare("SELECT username, details FROM audit_logs WHERE action = 'kind_geaendert' ORDER BY id DESC LIMIT 1").get();
  t.ok('im Protokoll steht, wer freigegeben hat', prot.username === 'mama.sommer' && /Geburtstag für andere freigegeben/.test(prot.details), prot);
  r = await t.req('PUT', `/api/kinder/${emma.id}`, mama.token, { geburtstag_zeigen: true });
  t.ok('noch einmal dasselbe → unchanged', r.body.unchanged === true);
  r = await t.req('PUT', `/api/kinder/${emma.id}`, t.leitung, { hinweise: 'Schläft mit Hase und Decke', geburtstag_zeigen: false });
  t.ok('ändert danach das Team den Steckbrief, bleibt die Freigabe der Eltern stehen', r.status === 200 && r.body.kind.geburtstag_zeigen === true, r.body.kind);

  // ── 3. Mit Freigabe ─────────────────────────────────────────────────────────────────────────
  t.abschnitt('Freigegeben: Emma steht bei allen im Kalender — Finn weiterhin nur bei seiner Familie');
  x = await sieht(wilma.token);
  t.ok('Mutter Winter: Finn und jetzt auch Emma', gleich(x, ['Emma:kind:2', 'Finn:kind:1']), x);
  t.ok('… vom fremden Kind nur Vorname und Alter — keine Nummer, kein Geburtsdatum', !x.roh.includes(emmaGeburt) && !JSON.parse(x.roh)[0].find(g => g.name === 'Emma').kind_id, x.roh);
  x = await sieht(oma.token);
  t.ok('die Oma: Emma', gleich(x, ['Emma:kind:2']), x);
  k = await steckbrief(oma.token, emma.id);
  t.ok('… und im Steckbrief Geburtsdatum und Alter', k.geburtsdatum === emmaGeburt && k.alter === 1, [k.geburtsdatum, k.alter]);
  r = await t.req('GET', `/api/nachweis?kind_id=${emma.id}&monat=${monat}`, oma.token);
  t.ok('… und im Stundennachweis „geboren am"', r.body.kind.geburtsdatum === emmaGeburt);
  x = await sieht(mama.token);
  t.ok('Mutter Sommer sieht Finn NICHT (seine Eltern haben nichts freigegeben)', gleich(x, ['Emma:kind:2']), x);
  r = await t.req('PUT', `/api/kinder/${emma.id}`, papa.token, { geburtstag_zeigen: false });
  t.ok('der Vater nimmt die Freigabe zurück → 200', r.status === 200 && r.body.kind.geburtstag_zeigen === false);
  x = await sieht(wilma.token);
  const xo = await sieht(oma.token);
  t.ok('sofort ist Emma bei der anderen Familie und der Oma wieder weg', gleich(x, ['Finn:kind:1']) && gleich(xo, []), [x, xo]);
  await t.req('PUT', `/api/kinder/${emma.id}`, mama.token, { geburtstag_zeigen: true });
  await t.gemeldet();

  // ── 4. Erwachsene ───────────────────────────────────────────────────────────────────────────
  t.abschnitt('Der eigene Geburtstag: jeder für sich');
  const zahl = (iso) => ({ tag: Number(iso.slice(8, 10)), monat: Number(iso.slice(5, 7)) });
  r = await t.req('GET', '/api/kontakte/mein-geburtstag', mama.token);
  t.ok('anfangs nichts hinterlegt', r.status === 200 && r.body.tag === null && r.body.monat === null && r.body.zeigen === false, r.body);
  r = await t.req('PUT', '/api/kontakte/mein-geburtstag', mama.token, { tag: 31, monat: 2, zeigen: true });
  t.ok('31. Februar → 400', r.status === 400, r.body);
  r = await t.req('PUT', '/api/kontakte/mein-geburtstag', mama.token, { tag: 14, zeigen: true });
  t.ok('Tag ohne Monat → 400', r.status === 400);
  r = await t.req('PUT', '/api/kontakte/mein-geburtstag', mama.token, { zeigen: true });
  t.ok('Haken ohne Datum → gespeichert wird „nichts, nicht freigegeben"', r.status === 200 && r.body.tag === null && r.body.zeigen === false
    && t.db().prepare('SELECT geburtstag_zeigen AS z FROM kontakt_profil WHERE user_id = ?').get(mama.id).z === 0, r.body);
  r = await t.req('PUT', '/api/kontakte/mein-geburtstag', mama.token, { ...zahl(mamaTag), zeigen: false });
  t.ok('hinterlegen ohne Freigabe → 200', r.status === 200 && r.body.tag === zahl(mamaTag).tag && r.body.zeigen === false, r.body);
  t.ok('gespeichert ist nur Monat und Tag — kein Jahr', t.db().prepare('SELECT geburtstag FROM kontakt_profil WHERE user_id = ?').get(mama.id).geburtstag === mamaTag.slice(5));
  for (const [wer, token, soll] of [['Vater (dieselbe Familie)', papa.token, ['Emma:kind:2']], ['andere Familie', wilma.token, ['Emma:kind:2', 'Finn:kind:1']], ['Team', bea.token, ['Emma:kind:2', 'Finn:kind:1']], ['sie selbst', mama.token, ['Emma:kind:2']]]) {
    x = await sieht(token);
    t.ok(`nicht freigegeben: ${wer} sieht den Geburtstag der Mutter nicht`, gleich(x, soll), x);
  }
  r = await t.req('PUT', '/api/kontakte/mein-geburtstag', mama.token, { ...zahl(mamaTag), zeigen: true });
  t.ok('freigeben → 200', r.status === 200 && r.body.zeigen === true);
  for (const [wer, token, soll] of [['Vater', papa.token, ['Emma:kind:2', 'Maria Sommer:person:-']], ['andere Familie', wilma.token, ['Emma:kind:2', 'Finn:kind:1', 'Maria Sommer:person:-']],
    ['Team', bea.token, ['Emma:kind:2', 'Finn:kind:1', 'Maria Sommer:person:-']], ['Oma', oma.token, ['Emma:kind:2', 'Maria Sommer:person:-']]]) {
    x = await sieht(token);
    t.ok(`freigegeben: ${wer} sieht „Maria Sommer hat Geburtstag" — ohne Alter`, gleich(x, soll), x);
  }
  x = await sieht(wilma.token);
  t.ok('… am richtigen Tag', JSON.parse(x.roh)[0].find(g => g.art === 'person').datum === mamaTag, x.roh);
  await t.req('PUT', '/api/kontakte/mein-geburtstag', bea.token, { ...zahl(beaTag), zeigen: true });
  await t.req('PUT', '/api/kontakte/mein-geburtstag', oma.token, { ...zahl(beaTag), zeigen: true });
  x = await sieht(wilma.token);
  t.ok('auch das Team und Bezugspersonen geben ihren frei: Die andere Familie sieht Betreuerin und Oma',
    gleich(x, ['Bea Betreuerin:person:-', 'Emma:kind:2', 'Finn:kind:1', 'Helga Sommer:person:-', 'Maria Sommer:person:-']), x);
  r = await t.req('GET', '/api/kontakte/mein-geburtstag', wilma.token);
  t.ok('die Adresse liefert immer nur den EIGENEN (bei der anderen Mutter: leer)', r.body.tag === null);
  const eigene = t.db().prepare("SELECT username, details FROM audit_logs WHERE action = 'geburtstag_freigabe' ORDER BY id").all();
  t.ok('Protokoll: wer freigegeben hat — ohne das Datum', eigene.length === 4 && eigene[0].username === 'mama.sommer' && /nicht freigegeben/.test(eigene[0].details) && /freigegeben/.test(eigene[1].details)
    && !JSON.stringify(eigene).includes(mamaTag.slice(5)), eigene);
  r = await t.req('GET', '/api/users/meine-daten', mama.token);
  t.ok('in der eigenen Datenauskunft steht er', r.body.kontakt_freigaben && r.body.kontakt_freigaben.geburtstag === mamaTag.slice(5) && r.body.kontakt_freigaben.geburtstag_zeigen === 1, r.body.kontakt_freigaben);

  // ── 5. Wer nicht (mehr) dazugehört ──────────────────────────────────────────────────────────
  t.abschnitt('Wer nicht mehr dazugehört, steht nicht im Kalender');
  await t.req('POST', `/api/users/${bea.id}/deactivate`, t.leitung, {});
  x = await sieht(wilma.token);
  t.ok('gesperrtes Konto: der Geburtstag der Betreuerin ist weg', !x.start.some(g => /Bea/.test(g)) && !x.kalender.some(g => /Bea/.test(g)), x);
  await t.req('DELETE', `/api/familien/${sommer.id}`, t.leitung);
  x = await sieht(wilma.token);
  t.ok('Familie im Papierkorb: weder Emma noch Mutter noch Oma (ihre Zugänge ruhen)', gleich(x, ['Finn:kind:1']), x);
  await t.req('POST', `/api/papierkorb/familie/${sommer.id}/wiederherstellen`, t.leitung);
  x = await sieht(wilma.token);
  t.ok('wiederhergestellt: Die Freigaben gelten wieder', gleich(x, ['Emma:kind:2', 'Finn:kind:1', 'Helga Sommer:person:-', 'Maria Sommer:person:-']), x);
  r = await t.req('PUT', '/api/kontakte/mein-geburtstag', mama.token, { tag: null, monat: null });
  x = await sieht(wilma.token);
  t.ok('die Mutter löscht ihren Geburtstag wieder → weg', r.status === 200 && r.body.tag === null && !x.start.some(g => /Maria/.test(g)), x);

  await t.ende();
})();
