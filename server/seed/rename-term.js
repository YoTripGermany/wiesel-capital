/* ============================================================
   WIESEL CAPITAL — Begriff in bestehenden Artikeln umstellen
   ============================================================
   Die Website spricht einheitlich vom "Strategiegespräch". Die
   Blog-Artikel liegen in der Datenbank und nicht im Code, deshalb
   ersetzt dieser Schritt den alten Begriff dort einmalig.

   Das passiert genau einmal (Merker in blog_meta): Wer später in
   einem Artikel bewusst wieder den alten Begriff schreibt, wird
   nicht überschrieben. Ein Fehler hier darf den Blog nie
   abschalten — er wird nur protokolliert und beim nächsten Start
   erneut versucht.
   ============================================================ */

const OLD_TERM = 'Erstgespräch';
const NEW_TERM = 'Strategiegespräch';

export async function renameTermOnce(pool) {
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const marker = await client.query(
      `INSERT INTO blog_meta (key, value) VALUES ('term_strategiegespraech', now()::text)
       ON CONFLICT (key) DO NOTHING RETURNING key`,
    );
    if (marker.rowCount > 0) {
      // updated_at bleibt unberührt: Am Inhalt der Artikel ändert sich nichts.
      const changed = await client.query(
        `UPDATE blog_posts SET
           title        = replace(title,        $1::text, $2::text),
           excerpt      = replace(excerpt,      $1::text, $2::text),
           content_html = replace(content_html, $1::text, $2::text),
           cover_alt    = replace(cover_alt,    $1::text, $2::text)
         WHERE title LIKE $3::text OR excerpt LIKE $3::text
            OR content_html LIKE $3::text OR cover_alt LIKE $3::text
         RETURNING slug`,
        [OLD_TERM, NEW_TERM, `%${OLD_TERM}%`],
      );
      console.log(`[db] Begriff "${OLD_TERM}" in ${changed.rowCount} Artikel(n) ersetzt:`,
        changed.rows.map(r => r.slug).join(', ') || '–');
    }
    await client.query('COMMIT');
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('[db] Begriff in den Artikeln nicht umgestellt:', err.message || err.code || String(err));
  } finally {
    if (client) client.release();
  }
}
