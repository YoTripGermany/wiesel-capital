/* ============================================================
   WIESEL CAPITAL — Landingpage /report und /report-danke
   ============================================================
   1. Herkunft des Besuchers merken (Kampagnen-Parameter)
   2. Formular: prüfen, absenden, Fehler anzeigen
   3. Danke-Seite: Begrüßung und Tracking

   Das Formular funktioniert auch ohne dieses Skript — der
   Browser schickt es dann direkt an /api/report-anfrage und
   wird von dort auf /report-danke geleitet.
   ============================================================ */

(function () {
  'use strict';

  var SPEICHER = 'wcReport';   // sessionStorage: verbindet /report mit /report-danke

  function lesen() {
    try { return JSON.parse(sessionStorage.getItem(SPEICHER) || '{}') || {}; } catch (e) { return {}; }
  }
  function merken(daten) {
    try { sessionStorage.setItem(SPEICHER, JSON.stringify(daten)); } catch (e) { /* privater Modus: dann ohne */ }
  }


  /* ── 1. HERKUNFT ──
     Aus utm_source / utm_medium / utm_campaign wird z. B.
     "google / cpc / unternehmer-report". Ohne Parameter zählt die Seite,
     von der der Besucher kam. Der Wert geht mit der Anfrage mit. */

  function herkunft() {
    var q = new URLSearchParams(location.search);
    var teile = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content']
      .map(function (k) { return (q.get(k) || '').trim(); })
      .filter(Boolean);
    if (teile.length) return teile.join(' / ').slice(0, 200);
    try {
      var ref = document.referrer ? new URL(document.referrer) : null;
      if (ref && ref.host !== location.host) return ref.host.replace(/^www\./, '').slice(0, 200);
    } catch (e) { /* ungültiger Referrer */ }
    return '';
  }


  /* ── 2. FORMULAR ── */

  var form = document.querySelector('[data-report-form]');
  if (form) {
    var stand = lesen();
    if (!stand.quelle) { stand.quelle = herkunft(); merken(stand); }
    form.elements.quelle.value = stand.quelle || '';

    var meldung = form.querySelector('[data-report-error]');
    var knopf = form.querySelector('button[type="submit"]');
    var beschriftungen = form.querySelectorAll('[data-report-label]');
    var beschriftung = beschriftungen[0].textContent;
    var felder = { vorname: form.elements.vorname, email: form.elements.email, telefon: form.elements.telefon };

    // Die Prüfung übernimmt dieses Skript, damit die Hinweise einheitlich aussehen.
    form.setAttribute('novalidate', '');

    var feldFehler = function (name, text) {
      var feld = felder[name];
      var alt = form.querySelector('#rp-fehler-' + name);
      if (alt) alt.remove();
      feld.classList.toggle('is-invalid', Boolean(text));
      if (text) {
        feld.setAttribute('aria-invalid', 'true');
        feld.setAttribute('aria-describedby', 'rp-fehler-' + name);
        var p = document.createElement('p');
        p.className = 'qf-error';
        p.id = 'rp-fehler-' + name;
        p.setAttribute('role', 'alert');
        p.textContent = text;
        feld.insertAdjacentElement('afterend', p);
      } else {
        feld.removeAttribute('aria-invalid');
        feld.removeAttribute('aria-describedby');
      }
    };

    var pruefen = function () {
      var fehler = {};
      var telefon = felder.telefon.value.trim();
      var ziffern = telefon.replace(/\D/g, '');
      if (felder.vorname.value.trim().length < 2) fehler.vorname = 'Bitte gib deinen Vornamen ein.';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(felder.email.value.trim())) fehler.email = 'Bitte gib eine gültige E-Mail-Adresse ein.';
      if (!/^[+0-9 ()/.-]+$/.test(telefon) || ziffern.length < 6 || ziffern.length > 16) fehler.telefon = 'Bitte gib eine gültige Telefonnummer ein.';
      return fehler;
    };

    Object.keys(felder).forEach(function (name) {
      felder[name].addEventListener('input', function () {
        if (felder[name].classList.contains('is-invalid')) feldFehler(name, '');
      });
    });

    var beschaeftigt = function (an) {
      knopf.disabled = an;
      beschriftungen.forEach(function (el) { el.textContent = an ? 'Wird freigeschaltet …' : beschriftung; });
    };

    form.addEventListener('submit', async function (ereignis) {
      ereignis.preventDefault();
      if (knopf.disabled) return;
      meldung.hidden = true;

      var fehler = pruefen();
      Object.keys(felder).forEach(function (name) { feldFehler(name, fehler[name] || ''); });
      var erstes = Object.keys(fehler)[0];
      if (erstes) { felder[erstes].focus(); return; }

      beschaeftigt(true);
      var daten = {
        vorname: felder.vorname.value.trim(),
        email: felder.email.value.trim(),
        telefon: felder.telefon.value.trim(),
        firma_website: form.elements.firma_website.value,
        quelle: form.elements.quelle.value
      };

      try {
        var antwort = await fetch(form.action, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify(daten)
        });
        var ergebnis = {};
        try { ergebnis = await antwort.json(); } catch (e) { /* keine JSON-Antwort */ }

        if (antwort.ok && ergebnis.ok) {
          merken({ quelle: stand.quelle, vorname: daten.vorname, email: daten.email, telefon: daten.telefon, neu: true });
          location.href = ergebnis.weiter || '/report-danke';
          return;
        }
        if (ergebnis.feld && felder[ergebnis.feld]) {
          feldFehler(ergebnis.feld, ergebnis.error);
          felder[ergebnis.feld].focus();
        } else {
          meldung.textContent = ergebnis.error || 'Das hat gerade nicht funktioniert. Bitte versuche es noch einmal.';
          meldung.hidden = false;
        }
      } catch (e) {
        meldung.textContent = 'Keine Verbindung. Bitte prüfe deine Internetverbindung und versuche es noch einmal.';
        meldung.hidden = false;
      }
      beschaeftigt(false);
    });

    /* Die Buttons weiter unten springen zum Formular; am Rechner landet der
       Cursor dann gleich im ersten Feld. Am Handy nicht — dort würde sofort
       die Tastatur aufgehen und die Seite verdecken. */
    document.querySelectorAll('a[href="#anfrage"]').forEach(function (link) {
      link.addEventListener('click', function () {
        if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
        setTimeout(function () { felder.vorname.focus({ preventScroll: true }); }, 700);
      });
    });
  }


  /* ── 3. DANKE-SEITE ── */

  var gruss = document.querySelector('[data-report-greeting]');
  if (gruss) {
    var anfrage = lesen();
    if (anfrage.vorname) gruss.textContent = 'Danke, ' + anfrage.vorname + '!';

    /* Einmal pro Anfrage: HubSpot den Kontakt zuordnen und dem Meta-Pixel den
       Lead melden. Beides passiert nur, wenn der Besucher dem Tracking
       zugestimmt hat — sonst sind die Skripte gar nicht geladen und die
       Aufrufe laufen ins Leere. script.js (hsIdentify, hsTrack) wird nach
       dieser Datei geladen, deshalb erst nach dem Laden der Seite. */
    if (anfrage.neu && anfrage.email) {
      window.addEventListener('load', function () {
        if (typeof hsIdentify === 'function') hsIdentify({ email: anfrage.email, firstname: anfrage.vorname, phone: anfrage.telefon });
        if (typeof hsTrack === 'function') hsTrack('report_anfrage', { seite: '/report' });
        if (typeof window.fbq === 'function') window.fbq('track', 'Lead', { content_name: 'Report für Unternehmer' });
        // Kontaktdaten wieder aus dem Browser-Speicher nehmen; der Vorname bleibt für die Begrüßung.
        merken({ quelle: anfrage.quelle, vorname: anfrage.vorname });
      });
    }
  }

})();
