/* ============================================================
   WIESEL CAPITAL — Report-Landingpages
   /report, /report-1 … /report-6, /report-bestaetigen, /report-danke
   ============================================================
   1. Herkunft des Besuchers merken (Kampagnen-Parameter)
   2. Besuch zählen
   3. Formular: prüfen, absenden, Fehler anzeigen
   4. „Schau in dein Postfach“ (/report-bestaetigen)
   5. Danke-Seite
   6. Tracking (HubSpot, Meta-Pixel)

   Das Formular funktioniert auch ohne dieses Skript — der
   Browser schickt es dann direkt an /api/report-anfrage und
   wird von dort weitergeleitet.
   ============================================================ */

(function () {
  'use strict';

  var SPEICHER = 'wcReport';   // sessionStorage: verbindet die Seiten des Ablaufs

  function lesen() {
    try { return JSON.parse(sessionStorage.getItem(SPEICHER) || '{}') || {}; } catch (e) { return {}; }
  }
  function merken(daten) {
    try { sessionStorage.setItem(SPEICHER, JSON.stringify(daten)); } catch (e) { /* privater Modus: dann ohne */ }
  }
  function senden(adresse, daten) {
    return fetch(adresse, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(daten),
      keepalive: true
    });
  }


  /* ── 1. HERKUNFT ──
     Aus utm_source / utm_medium / utm_campaign / utm_content wird z. B.
     "facebook / paid / cover-test / cover-3". Ohne Parameter zählt die Seite,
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


  /* ── 6. TRACKING ──
     HubSpot und der Meta-Pixel laden erst, wenn der Besucher zugestimmt hat
     (js/consent.js). Stimmt er erst auf dieser Seite zu, wird das Ereignis
     nachgereicht — deshalb der zweite und dritte Versuch. script.js
     (hsIdentify, hsTrack) wird nach dieser Datei geladen, deshalb alles erst
     nach dem Laden der Seite. */

  function nachLaden(aufgabe) {
    if (document.readyState === 'complete') aufgabe();
    else window.addEventListener('load', aufgabe);
  }

  function anPixel(ereignis, angaben) {
    var versuche = 0;
    (function versuch() {
      if (typeof window.fbq === 'function') { window.fbq('track', ereignis, angaben); return; }
      if (++versuche < 60) setTimeout(versuch, 2000);
    })();
  }

  function coverName(variante) {
    return variante ? 'Cover ' + variante : 'ohne Zuordnung';
  }


  /* ── 2. und 3. LANDINGPAGE ── */

  var form = document.querySelector('[data-report-form]');
  if (form) {
    var stand = lesen();
    if (!stand.quelle) { stand.quelle = herkunft(); merken(stand); }
    form.elements.quelle.value = stand.quelle || '';
    var variante = form.elements.variante.value;

    /* Besuch zählen: Der Server zählt je Tag und Seite einmal pro Besucher,
       ohne Cookie (server/report.js). */
    senden('/api/report-besuch', { variante: variante, quelle: stand.quelle || '' }).catch(function () {});

    var meldung = form.querySelector('[data-report-error]');
    var knopf = form.querySelector('button[type="submit"]');
    var beschriftungen = form.querySelectorAll('[data-report-label]');
    var beschriftung = beschriftungen[0].textContent;
    var felder = {
      vorname: form.elements.vorname,
      nachname: form.elements.nachname,
      email: form.elements.email,
      telefon: form.elements.telefon,
      einwilligung: form.elements.einwilligung
    };

    // Die Prüfung übernimmt dieses Skript, damit die Hinweise einheitlich aussehen.
    form.setAttribute('novalidate', '');

    /* Hinweis über dem Formular, z. B. wenn ein Link aus einer alten E-Mail nicht mehr gilt. */
    var hinweis = form.querySelector('[data-report-hinweis]');
    var parameter = new URLSearchParams(location.search);
    if (hinweis && parameter.get('hinweis') === 'link') {
      hinweis.textContent = 'Dieser Link gilt nicht mehr. Trag dich einfach noch einmal ein – wir schicken dir sofort einen neuen.';
      hinweis.hidden = false;
      parameter.delete('hinweis');
      var rest = parameter.toString();
      try { history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + '#anfrage'); } catch (e) { /* bleibt stehen */ }
      form.scrollIntoView({ block: 'start' });
    }

    var feldFehler = function (name, text) {
      var feld = felder[name];
      // Beim Kästchen steht der Hinweis unter dem ganzen Text, nicht mitten darin.
      var anker = name === 'einwilligung' ? form.querySelector('[data-report-agree]') : feld;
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
        anker.insertAdjacentElement('afterend', p);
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
      if (felder.nachname.value.trim().length < 2) fehler.nachname = 'Bitte gib deinen Nachnamen ein.';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(felder.email.value.trim())) fehler.email = 'Bitte gib eine gültige E-Mail-Adresse ein.';
      if (!/^[+0-9 ()/.-]+$/.test(telefon) || ziffern.length < 6 || ziffern.length > 16) fehler.telefon = 'Bitte gib eine gültige Telefonnummer ein.';
      if (!felder.einwilligung.checked) fehler.einwilligung = 'Bitte setz den Haken – ohne deine Einwilligung dürfen wir dir den Report nicht schicken.';
      return fehler;
    };

    Object.keys(felder).forEach(function (name) {
      felder[name].addEventListener(name === 'einwilligung' ? 'change' : 'input', function () {
        if (felder[name].classList.contains('is-invalid')) feldFehler(name, '');
      });
    });

    var beschaeftigt = function (an) {
      knopf.disabled = an;
      beschriftungen.forEach(function (el) { el.textContent = an ? 'Einen Moment …' : beschriftung; });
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
        nachname: felder.nachname.value.trim(),
        email: felder.email.value.trim(),
        telefon: felder.telefon.value.trim(),
        einwilligung: true,
        nachricht: form.elements.nachricht.value,
        quelle: form.elements.quelle.value,
        variante: variante
      };

      try {
        var antwort = await senden(form.action, daten);
        var ergebnis = {};
        try { ergebnis = await antwort.json(); } catch (e) { /* keine JSON-Antwort */ }

        if (antwort.ok && ergebnis.ok) {
          merken({
            quelle: stand.quelle, variante: variante, neu: true,
            vorname: daten.vorname, nachname: daten.nachname, email: daten.email, telefon: daten.telefon
          });
          location.href = ergebnis.weiter || '/report-bestaetigen';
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


  /* Die Anfrage als Lead melden — einmal, direkt nach dem Absenden. Danach
     verschwinden Telefonnummer und Nachname wieder aus dem Browser-Speicher. */
  function leadMelden(anfrage) {
    nachLaden(function () {
      if (typeof hsIdentify === 'function') {
        hsIdentify({ email: anfrage.email, firstname: anfrage.vorname, lastname: anfrage.nachname, phone: anfrage.telefon });
      }
      if (typeof hsTrack === 'function') hsTrack('report_anfrage', { seite: anfrage.variante ? '/report-' + anfrage.variante : '/report' });
      anPixel('Lead', { content_name: 'Report für Unternehmer', content_category: coverName(anfrage.variante) });
    });
  }


  /* ── 4. „SCHAU IN DEIN POSTFACH“ ── */

  var postfach = document.querySelector('[data-report-inbox]');
  if (postfach) {
    var anfrage = lesen();

    if (anfrage.vorname) postfach.querySelector('[data-report-inbox-greeting]').textContent = 'Fast geschafft, ' + anfrage.vorname + '!';
    if (anfrage.email) postfach.querySelector('[data-report-inbox-email]').textContent = ' an ' + anfrage.email;
    var zurueck = postfach.querySelector('[data-report-back]');
    if (zurueck && anfrage.variante) zurueck.setAttribute('href', 'report-' + anfrage.variante);

    if (anfrage.neu && anfrage.email) {
      leadMelden(anfrage);
      // Die E-Mail-Adresse bleibt für „noch einmal schicken“.
      merken({ quelle: anfrage.quelle, variante: anfrage.variante, vorname: anfrage.vorname, email: anfrage.email });
    }

    var nochmal = postfach.querySelector('[data-report-resend]');
    var status = postfach.querySelector('[data-report-resend-status]');
    if (nochmal && anfrage.email) {
      nochmal.hidden = false;
      nochmal.addEventListener('click', async function () {
        nochmal.disabled = true;
        var text = 'Die E-Mail ist noch einmal unterwegs. Schau in ein, zwei Minuten nach – auch im Spam-Ordner.';
        try {
          var antwort = await senden('/api/report-erneut', { email: anfrage.email });
          if (!antwort.ok) {
            var ergebnis = {};
            try { ergebnis = await antwort.json(); } catch (e) { /* keine JSON-Antwort */ }
            text = ergebnis.error || 'Das hat gerade nicht funktioniert. Bitte versuche es in ein paar Minuten noch einmal.';
          }
        } catch (e) {
          text = 'Keine Verbindung. Bitte prüfe deine Internetverbindung und versuche es noch einmal.';
        }
        status.textContent = text;
        status.hidden = false;
        // Kurze Pause, damit nicht mehrere E-Mails hintereinander rausgehen.
        setTimeout(function () { nochmal.disabled = false; }, 40000);
      });
    }
  }


  /* ── 5. DANKE-SEITE ──
     Vorname, Titelbild und Link zum Report setzt der Server ein. Hier bleibt
     nur das Tracking:
       - Ablauf ohne Bestätigungs-E-Mail: Die Anfrage kommt direkt hier an und
         wird jetzt als Lead gemeldet.
       - Ablauf mit Bestätigung: Der Lead wurde schon auf /report-bestaetigen
         gemeldet; hier folgt einmalig "bestätigt". */

  var danke = document.querySelector('[data-report-thanks]');
  if (danke) {
    var letzte = lesen();
    if (letzte.neu && letzte.email) {
      leadMelden(letzte);
    } else if (window.wcReportNeu) {
      nachLaden(function () {
        if (typeof hsTrack === 'function') hsTrack('report_bestaetigt', {});
        anPixel('CompleteRegistration', { content_name: 'Report für Unternehmer', content_category: coverName(letzte.variante) });
      });
    }
    if (letzte.email || letzte.neu) merken({ quelle: letzte.quelle, variante: letzte.variante });
  }

})();
