const API = '/api/thingiverse';
const $ = id => document.getElementById(id);
const BILD_HOSTE = ['https://cdn.thingiverse.com/', 'https://resize.thingiverse.com/'];
const MB = b => b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(b < 1048576 * 10 ? 1 : 0) + ' MB';

async function holen(pfad) {
  let r;
  try { r = await fetch(API + pfad, { headers: { Accept: 'application/json' } }); } catch { throw new Error('Keine Verbindung. Bitte versuche es gleich noch einmal.'); }
  if (!r.ok) {
    let t = ''; try { t = (await r.json()).fehler; } catch {}
    throw new Error(t || `Thingiverse meldet einen Fehler (${r.status}).`);
  }
  return r;
}
const el = (tag, klasse, text) => { const e = document.createElement(tag); if (klasse) e.className = klasse; if (text != null) e.textContent = text; return e; };
const bildOk = u => typeof u === 'string' && BILD_HOSTE.some(h => u.startsWith(h));

export function start({ importieren, belegt = () => 0, grenze = 60 * 1048576 }) {
  let art = 'popular', q = '', seite = 1, nr = 0, beschaeftigt = false;
  const modelle = new Map();

  const warteschlange = []; let laufend = 0, pauseBis = 0;
  function abz(karte, zustand, titel = '') {
    const a = karte.querySelector('.tv-abz');
    a.className = 'tv-abz ' + zustand;
    a.textContent = zustand === 'ja' ? '✓ offen' : zustand === 'nein' ? '✗ nicht möglich' : zustand === 'frage' ? 'Lizenz prüfen …' : '?';
    a.title = titel;
    karte.classList.toggle('gesperrt', zustand === 'nein');
  }
  async function pruefeKarte(karte) {
    const id = +karte.dataset.id;
    try {
      let m = modelle.get(id);
      if (!m) { m = await (await holen('/modell/' + id)).json(); modelle.set(id, m); }
      abz(karte, m.erlaubt ? 'ja' : 'nein', m.erlaubt ? m.lizenz : m.grund);
    } catch (e) { abz(karte, 'unklar', e.message); if (/Abfragen|ausgelastet/.test(e.message)) pauseBis = Date.now() + 15000; }
  }
  function pump() {
    while (laufend < 3 && warteschlange.length && Date.now() >= pauseBis) {
      const k = warteschlange.shift(); laufend++;
      pruefeKarte(k).finally(() => { laufend--; pump(); });
    }
    if (warteschlange.length && Date.now() < pauseBis) setTimeout(pump, pauseBis - Date.now() + 50);
  }
  const beobachter = new IntersectionObserver(eintraege => {
    for (const e of eintraege) if (e.isIntersecting) { beobachter.unobserve(e.target); warteschlange.push(e.target); }
    pump();
  }, { rootMargin: '200px' });

  function karte(k) {
    const b = el('button', 'tv-karte'); b.type = 'button'; b.dataset.id = k.id;
    const bild = el('div', 'tv-bild');
    if (bildOk(k.bild)) { const i = el('img'); i.src = k.bild; i.alt = ''; i.loading = 'lazy'; i.referrerPolicy = 'no-referrer'; bild.append(i); }
    b.append(bild, el('div', 'tv-name', k.name), el('div', 'tv-urheber', 'von ' + k.urheber), el('div', 'tv-abz'));
    b.title = k.name;
    if (k.bearbeitung === false) abz(b, 'nein', 'Die Lizenz erlaubt keine Bearbeitung.');
    else { abz(b, 'frage'); beobachter.observe(b); }
    b.onclick = () => oeffne(k.id);
    return b;
  }
  async function lade(neu) {
    if (beschaeftigt) return;
    beschaeftigt = true; const mein = ++nr;
    if (neu) { seite = 1; $('tv-gitter').replaceChildren(); warteschlange.length = 0; }
    $('tv-meldung').hidden = true; $('tv-mehr').hidden = true;
    $('tv-status').textContent = 'Wird geladen …';
    try {
      const d = await (await holen(`/liste?art=${art}&seite=${seite}&q=${encodeURIComponent(q)}`)).json();
      if (mein !== nr) return;
      $('tv-gitter').append(...d.karten.map(karte));
      $('tv-status').textContent = !$('tv-gitter').children.length ? 'Keine Treffer.' : (art === 'suche' && d.gesamt != null ? `${d.gesamt} Treffer` : '');
      $('tv-mehr').hidden = !d.mehr;
    } catch (e) {
      $('tv-status').textContent = ''; $('tv-meldung').textContent = e.message; $('tv-meldung').hidden = false;
    } finally { beschaeftigt = false; }
  }
  $('tv-mehr').onclick = () => { seite++; lade(false); };
  $('tv-suche').onsubmit = e => {
    e.preventDefault();
    q = $('tv-q').value.trim().slice(0, 100);
    art = q ? 'suche' : 'popular';
    for (const b of document.querySelectorAll('#tv-arten button')) b.setAttribute('aria-pressed', String(b.dataset.art === art));
    lade(true);
  };
  for (const b of document.querySelectorAll('#tv-arten button')) b.onclick = () => {
    art = b.dataset.art; q = ''; $('tv-q').value = '';
    for (const x of document.querySelectorAll('#tv-arten button')) x.setAttribute('aria-pressed', String(x === b));
    lade(true);
  };

  let aktuell = null;
  const zeigeAuswahl = () => {
    const n = document.querySelectorAll('#tv-d-dateien input:checked').length;
    const gewaehlt = [...document.querySelectorAll('#tv-d-dateien input:checked')].reduce((s, c) => s + (aktuell?.dateien.find(d => d.id === +c.value)?.groesse || 0), 0);
    const schon = belegt();
    const zuViel = gewaehlt + schon > grenze;
    $('tv-d-summe').textContent = n === 0 ? '' : `Ausgewählt ${MB(gewaehlt)}${schon ? `, im Slicer schon ${MB(schon)}` : ''}. Zusammen sind höchstens ${MB(grenze)} möglich.`
      + (zuViel ? ' Das ist zu viel: Wähle weniger Dateien aus, zum Beispiel nur eine Variante je Teil.' : '');
    $('tv-d-summe').className = 'klein' + (zuViel ? ' fehler' : '');
    $('tv-d-los').disabled = !aktuell?.erlaubt || n === 0 || zuViel;
    $('tv-d-los').textContent = n > 1 ? `${n} Dateien im Slicer öffnen` : 'Im Slicer öffnen';
  };
  async function oeffne(id) {
    aktuell = null;
    $('tv-d-name').textContent = 'Wird geladen …';
    for (const i of ['tv-d-urheber', 'tv-d-lizenz', 'tv-d-text', 'tv-d-fehler']) $(i).textContent = '';
    $('tv-d-bild').replaceChildren(); $('tv-d-dateien').replaceChildren(); $('tv-d-sperre').hidden = true; $('tv-d-alle').hidden = true;
    $('tv-d-los').disabled = true; $('tv-d-fortschritt').textContent = ''; $('tv-d-summe').textContent = '';
    if (!$('tv-detail').open) $('tv-detail').showModal();
    try {
      let m = modelle.get(id);
      if (!m) { m = await (await holen('/modell/' + id)).json(); modelle.set(id, m); }
      aktuell = m;
      $('tv-d-name').textContent = m.name;
      const u = $('tv-d-urheber'); u.textContent = 'von ';
      if (m.urheber_url) { const a = el('a', '', m.urheber); a.href = m.urheber_url; a.target = '_blank'; a.rel = 'noopener noreferrer'; u.append(a); } else u.append(m.urheber);
      u.append(' · '); const w = el('a', '', 'auf Thingiverse ansehen'); w.href = m.url; w.target = '_blank'; w.rel = 'noopener noreferrer'; u.append(w);
      $('tv-d-lizenz').textContent = 'Lizenz: ' + (m.lizenz || 'keine Angabe');
      $('tv-d-lizenz').className = 'tv-abz ' + (m.erlaubt ? 'ja' : 'nein');
      if (bildOk(m.bild)) { const i = el('img'); i.src = m.bild; i.alt = ''; i.referrerPolicy = 'no-referrer'; $('tv-d-bild').append(i); }
      $('tv-d-text').textContent = m.beschreibung;
      if (!m.erlaubt) { $('tv-d-sperre').textContent = 'Dieses Modell lässt sich nicht laden. ' + m.grund; $('tv-d-sperre').hidden = false; }
      const ok = m.dateien.filter(d => d.ok);
      for (const d of m.dateien) {
        const l = el('label', 'haken'); const c = el('input'); c.type = 'checkbox'; c.value = d.id;
        c.disabled = !d.ok || !m.erlaubt; c.checked = d.ok && m.erlaubt && ok.length === 1;
        c.onchange = zeigeAuswahl;
        l.append(c, el('span', '', ` ${d.name} (${MB(d.groesse)})${d.hinweis ? ' – ' + d.hinweis : ''}`));
        $('tv-d-dateien').append(l);
      }
      if (!m.dateien.length) $('tv-d-dateien').textContent = 'Keine Dateien gefunden.';
      $('tv-d-alle').hidden = !(m.erlaubt && ok.length > 1);
      zeigeAuswahl();
    } catch (e) { $('tv-d-name').textContent = 'Modell'; $('tv-d-fehler').textContent = e.message; }
  }
  $('tv-d-alle').onclick = () => { for (const c of document.querySelectorAll('#tv-d-dateien input:not(:disabled)')) c.checked = true; zeigeAuswahl(); };
  $('tv-d-zu').onclick = () => $('tv-detail').close();
  $('tv-d-los').onclick = async () => {
    const m = aktuell; if (!m) return;
    const ids = [...document.querySelectorAll('#tv-d-dateien input:checked')].map(c => +c.value);
    $('tv-d-los').disabled = true; $('tv-d-fehler').textContent = '';
    const items = [];
    try {
      for (const [i, fid] of ids.entries()) {
        $('tv-d-fortschritt').textContent = `Datei ${i + 1} von ${ids.length} wird geladen …`;
        const r = await holen(`/datei/${m.id}/${fid}`);
        const token = r.headers.get('X-Quelle');
        const info = m.dateien.find(d => d.id === fid);
        items.push({ file: new File([await r.blob()], info.name), quelle: { token, name: m.name, urheber: m.urheber, lizenz: m.lizenz, url: m.url, datei: info.name } });
      }
      $('tv-d-fortschritt').textContent = '';
      $('tv-detail').close();
      await importieren(items);
    } catch (e) { $('tv-d-fortschritt').textContent = ''; $('tv-d-fehler').textContent = e.message; zeigeAuswahl(); }
  };

  lade(true);
}
