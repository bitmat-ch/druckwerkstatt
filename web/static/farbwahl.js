
export function farbwahl(select, farbeVon) {
  if (!('popover' in HTMLElement.prototype)) return;
  const mach = (art, klasse) => Object.assign(document.createElement(art), { className: klasse });
  const knopf = mach('button', 'farbwahl-knopf');
  knopf.type = 'button';
  knopf.setAttribute('aria-haspopup', 'listbox');
  knopf.setAttribute('aria-expanded', 'false');
  const liste = mach('div', 'farbwahl-liste');
  liste.popover = 'auto';
  liste.setAttribute('role', 'listbox');
  document.body.append(liste);
  select.before(knopf);
  select.hidden = true;

  const punkt = wert => { const i = mach('i', 'farbfeld'); i.style.background = farbeVon(wert) || 'transparent'; return i; };
  const text = t => Object.assign(document.createElement('span'), { textContent: t });
  function zeige() {
    const o = select.options[select.selectedIndex];
    knopf.replaceChildren(punkt(o?.value), text(o?.textContent || ''));
  }
  for (const name of ['value', 'selectedIndex']) {
    const d = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, name);
    Object.defineProperty(select, name, { configurable: true, get() { return d.get.call(this); }, set(v) { d.set.call(this, v); zeige(); } });
  }
  new MutationObserver(zeige).observe(select, { childList: true });
  select.addEventListener('change', zeige);

  function waehle(wert) {
    liste.hidePopover();
    knopf.focus();
    if (select.value === wert) return;
    select.value = wert;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function oeffne() {
    liste.replaceChildren(...[...select.options].map(o => {
      const e = mach('button', 'farbwahl-eintrag');
      e.type = 'button';
      e.setAttribute('role', 'option');
      e.setAttribute('aria-selected', o.selected);
      e.append(punkt(o.value), text(o.textContent));
      e.addEventListener('click', () => waehle(o.value));
      return e;
    }));
    liste.showPopover();
    const r = knopf.getBoundingClientRect(), unten = innerHeight - r.bottom - 8, oben = r.top - 8;
    const nachOben = unten < Math.min(liste.scrollHeight, 240) && oben > unten;
    liste.style.maxHeight = Math.max(120, Math.min(360, nachOben ? oben : unten)) + 'px';
    liste.style.width = Math.min(Math.max(r.width, 240), innerWidth - 16) + 'px';
    liste.style.left = Math.max(8, Math.min(r.left, innerWidth - liste.offsetWidth - 8)) + 'px';
    liste.style.top = (nachOben ? r.top - liste.offsetHeight - 4 : r.bottom + 4) + 'px';
    (liste.querySelector('[aria-selected=true]') || liste.firstElementChild)?.focus();
  }
  let warOffen = false;
  knopf.addEventListener('pointerdown', () => { warOffen = liste.matches(':popover-open'); });
  knopf.addEventListener('click', () => { if (warOffen) { warOffen = false; return; } oeffne(); });
  liste.addEventListener('toggle', e => knopf.setAttribute('aria-expanded', e.newState === 'open'));
  liste.addEventListener('keydown', e => {
    const alle = [...liste.children], i = alle.indexOf(document.activeElement);
    const ziel = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? alle.length - 1 : null;
    if (ziel !== null) { e.preventDefault(); e.stopPropagation(); alle[Math.max(0, Math.min(alle.length - 1, ziel))]?.focus(); }
    else if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation();
  });
  addEventListener('scroll', e => { if (liste.matches(':popover-open') && !liste.contains(e.target)) liste.hidePopover(); }, true);
  addEventListener('hashchange', () => { if (liste.matches(':popover-open')) liste.hidePopover(); });
  zeige();
}
