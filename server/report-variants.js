/* ============================================================
   WIESEL CAPITAL — Die Seiten des Cover-Tests
   ============================================================
   Der Report wird mit sechs verschiedenen Titelseiten beworben.
   Jede Titelseite hat ihre eigene Landingpage:

     /report-1 … /report-6     die sechs Testseiten
     /report                   dieselbe Seite ohne Zuordnung

   Alle Seiten sind inhaltlich gleich; nur das Titelbild im Kopf
   unterscheidet sich — und die erste Seite des Reports, den der
   Interessent danach bekommt. Welche Seite wie viele Besucher
   und Anfragen bringt, zeigt /admin/anfragen.

   Die Nummern 1–5 entsprechen den Seiten der Datei „Alle
   Cover.pdf“; Nummer 6 ist die Titelseite der gedruckten
   Broschüre (v25).

   Ein Titelbild tauschen: `cover` auf eine neue Bilddatei zeigen
   lassen (Hochformat A4, rund 800 px breit) und in `pdf` die
   Fassung des Reports mit dieser Titelseite ablegen.
   ============================================================ */

const DEFAULT = {
  cover: 'img/report/cover.jpg',
  pdf: 'server/files/report-unternehmer.pdf',
};

const TESTS = [
  { key: '1', name: 'Über 1.000 Anleger',            cover: 'img/report/cover-1.jpg', pdf: 'server/files/report-1.pdf' },
  { key: '2', name: 'Kapital nach festen Regeln',    cover: 'img/report/cover-2.jpg', pdf: 'server/files/report-2.pdf' },
  { key: '3', name: 'Den letzten Punkt abhaken',     cover: 'img/report/cover-3.jpg', pdf: 'server/files/report-3.pdf' },
  { key: '4', name: 'Depot im Crash-Test',           cover: 'img/report/cover-4.jpg', pdf: 'server/files/report-4.pdf' },
  { key: '5', name: '40 Jahre. Zwei im Minus.',      cover: 'img/report/cover-5.jpg', pdf: 'server/files/report-5.pdf' },
  { key: '6', name: 'Vermögensaufbau und Sicherung', ...DEFAULT },
];

export const VARIANTS = new Map([
  ['', { key: '', name: 'Ohne Zuordnung', path: '/report', label: 'Ohne Zuordnung', ...DEFAULT }],
  ...TESTS.map(v => [v.key, { ...v, path: `/report-${v.key}`, label: `Cover ${v.key} · ${v.name}` }]),
]);

/** Liefert die Variante zu einem Kürzel; Unbekanntes zählt als "ohne Zuordnung". */
export function variantOf(key) {
  return VARIANTS.get(String(key ?? '').trim()) || VARIANTS.get('');
}
