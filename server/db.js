/* ============================================================
   WIESEL CAPITAL — Datenbank (Postgres)
   ============================================================
   Hält die Blog-Artikel, die hochgeladenen Bilder und die
   Anfragen und Besucherzahlen der Report-Landingpages.

   Wichtig: Die Website darf nie ausfallen, nur weil die Datenbank
   fehlt oder gerade nicht erreichbar ist. Deshalb startet der
   Server auch ohne Verbindung und versucht es im Hintergrund
   weiter; bis dahin meldet dbReady() false und der Blog zeigt
   einen Hinweis statt einer Fehlerseite.
   ============================================================ */

import pg from 'pg';
import { DATABASE_URL } from './config.js';
import { seedIfEmpty } from './seed/seed.js';
import { renameTermOnce } from './seed/rename-term.js';

let pool = null;
let ready = false;

export const dbConfigured = () => Boolean(DATABASE_URL);
export const dbReady = () => ready;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS blog_posts (
    id            SERIAL PRIMARY KEY,
    slug          TEXT NOT NULL UNIQUE,
    title         TEXT NOT NULL,
    excerpt       TEXT NOT NULL DEFAULT '',
    content_html  TEXT NOT NULL DEFAULT '',
    category      TEXT NOT NULL DEFAULT '',
    author        TEXT NOT NULL DEFAULT 'Finn Wiesel',
    cover_image   TEXT NOT NULL DEFAULT '',
    cover_alt     TEXT NOT NULL DEFAULT '',
    status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    published_at  TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS blog_posts_public_idx
    ON blog_posts (published_at DESC) WHERE status = 'published';

  CREATE TABLE IF NOT EXISTS blog_images (
    id          TEXT PRIMARY KEY,
    mime        TEXT NOT NULL,
    data        BYTEA NOT NULL,
    bytes       INTEGER NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  CREATE TABLE IF NOT EXISTS blog_meta (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
  );

  /* Anfragen über die Landingpages /report, /report-1 … /report-6.
     status:  offen       Bestätigungs-E-Mail verschickt, noch nicht bestätigt
              bestaetigt  E-Mail-Adresse bestätigt (Double-Opt-in)
              direkt      ohne Bestätigung freigeschaltet (E-Mail-Versand war nicht eingerichtet)
              verfallen   nie bestätigt — persönliche Angaben nach 30 Tagen entfernt */
  CREATE TABLE IF NOT EXISTS report_leads (
    id            SERIAL PRIMARY KEY,
    first_name    TEXT NOT NULL,
    email         TEXT NOT NULL,
    phone         TEXT NOT NULL DEFAULT '',
    source        TEXT NOT NULL DEFAULT '',
    consent_text  TEXT NOT NULL DEFAULT '',
    hubspot_sent  BOOLEAN NOT NULL DEFAULT false,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS report_leads_created_idx ON report_leads (created_at DESC);
  ALTER TABLE report_leads
    ADD COLUMN IF NOT EXISTS last_name     TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS variant       TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS status        TEXT NOT NULL DEFAULT 'direkt',
    ADD COLUMN IF NOT EXISTS token         TEXT,
    ADD COLUMN IF NOT EXISTS suspicious    BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS request_ip    TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS confirmed_at  TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS confirm_ip    TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS mail_sent_at  TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS mail_count    INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS opened_at     TIMESTAMPTZ;
  CREATE UNIQUE INDEX IF NOT EXISTS report_leads_token_idx ON report_leads (token) WHERE token IS NOT NULL;
  CREATE INDEX IF NOT EXISTS report_leads_email_idx ON report_leads (email);

  /* Besucher der Report-Seiten, je Tag und Seite einmal gezählt. Die Spalte visitor ist
     ein Kurzwert, der sich täglich ändert und aus dem sich weder Adresse noch
     Gerät zurückrechnen lassen (siehe server/report.js). */
  CREATE TABLE IF NOT EXISTS report_visits (
    day      DATE NOT NULL,
    variant  TEXT NOT NULL DEFAULT '',
    visitor  TEXT NOT NULL,
    source   TEXT NOT NULL DEFAULT '',
    views    INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (day, variant, visitor)
  );
`;

/** Verbindet, legt die Tabellen an und wiederholt den Versuch bei Fehlern alle 15 Sekunden. */
export async function initDb() {
  if (!DATABASE_URL) {
    console.warn('[db] DATABASE_URL ist nicht gesetzt — der Blog bleibt deaktiviert, die Website läuft normal.');
    return;
  }
  if (!pool) {
    pool = new pg.Pool({
      connectionString: DATABASE_URL,
      max: 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 8_000,
    });
    // Ohne diesen Handler würde ein Verbindungsabbruch im Leerlauf den Prozess beenden.
    pool.on('error', err => console.error('[db] Verbindung im Leerlauf verloren:', err.message));
  }
  try {
    await pool.query(SCHEMA);
    await seedIfEmpty(pool);
    await renameTermOnce(pool);
    ready = true;
    console.log('[db] verbunden, Blog ist aktiv.');
  } catch (err) {
    ready = false;
    console.error('[db] nicht erreichbar, neuer Versuch in 15 s:', err.message || err.code || String(err));
    setTimeout(initDb, 15_000).unref();
  }
}

export async function closeDb() {
  if (pool) await pool.end();
}

const q = (text, params) => pool.query(text, params);

/* Öffentlich sichtbar ist ein Artikel erst, wenn er veröffentlicht ist UND sein
   Datum erreicht hat — ein Datum in der Zukunft plant ihn also einfach ein. */
const VISIBLE = `status = 'published' AND published_at <= now()`;

const LIST_COLUMNS = `id, slug, title, excerpt, category, author, cover_image, cover_alt, status,
  published_at, updated_at, content_html`;


/* ── Öffentliche Abfragen ── */

export async function listVisiblePosts({ category = '', limit, offset = 0 }) {
  const params = [limit, offset];
  let where = VISIBLE;
  if (category) {
    params.push(category);
    where += ` AND category = $3`;
  }
  const { rows } = await q(
    `SELECT ${LIST_COLUMNS} FROM blog_posts WHERE ${where}
     ORDER BY published_at DESC, id DESC LIMIT $1 OFFSET $2`,
    params,
  );
  return rows;
}

export async function countVisiblePosts(category = '') {
  const { rows } = category
    ? await q(`SELECT count(*)::int AS n FROM blog_posts WHERE ${VISIBLE} AND category = $1`, [category])
    : await q(`SELECT count(*)::int AS n FROM blog_posts WHERE ${VISIBLE}`);
  return rows[0].n;
}

export async function listVisibleCategories() {
  const { rows } = await q(
    `SELECT category, count(*)::int AS n FROM blog_posts
     WHERE ${VISIBLE} AND category <> '' GROUP BY category ORDER BY category`,
  );
  return rows;
}

export async function getVisiblePostBySlug(slug) {
  const { rows } = await q(`SELECT * FROM blog_posts WHERE slug = $1 AND ${VISIBLE}`, [slug]);
  return rows[0] || null;
}

/** Bis zu `limit` weitere Artikel — zuerst aus derselben Kategorie, dann die neuesten. */
export async function listRelatedPosts(post, limit = 3) {
  const { rows } = await q(
    `SELECT ${LIST_COLUMNS} FROM blog_posts WHERE ${VISIBLE} AND id <> $1
     ORDER BY (category = $2 AND category <> '') DESC, published_at DESC, id DESC LIMIT $3`,
    [post.id, post.category, limit],
  );
  return rows;
}

export async function listSitemapPosts() {
  const { rows } = await q(
    `SELECT slug, updated_at FROM blog_posts WHERE ${VISIBLE} ORDER BY published_at DESC`,
  );
  return rows;
}


/* ── Admin ── */

export async function listAllPosts() {
  const { rows } = await q(
    `SELECT id, slug, title, category, author, cover_image, status, published_at, updated_at, created_at
     FROM blog_posts ORDER BY COALESCE(published_at, updated_at) DESC, id DESC`,
  );
  return rows;
}

export async function listAllCategories() {
  const { rows } = await q(`SELECT DISTINCT category FROM blog_posts WHERE category <> '' ORDER BY category`);
  return rows.map(r => r.category);
}

export async function getPostById(id) {
  const { rows } = await q(`SELECT * FROM blog_posts WHERE id = $1`, [id]);
  return rows[0] || null;
}

export async function getPostBySlug(slug) {
  const { rows } = await q(`SELECT * FROM blog_posts WHERE slug = $1`, [slug]);
  return rows[0] || null;
}

export async function slugTaken(slug, exceptId = null) {
  const { rows } = await q(
    `SELECT 1 FROM blog_posts WHERE slug = $1 AND ($2::int IS NULL OR id <> $2::int) LIMIT 1`,
    [slug, exceptId],
  );
  return rows.length > 0;
}

const WRITE_FIELDS = ['slug', 'title', 'excerpt', 'content_html', 'category', 'author', 'cover_image', 'cover_alt', 'status', 'published_at'];

export async function createPost(post) {
  const values = WRITE_FIELDS.map(f => post[f]);
  const { rows } = await q(
    `INSERT INTO blog_posts (${WRITE_FIELDS.join(', ')})
     VALUES (${WRITE_FIELDS.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    values,
  );
  return rows[0];
}

export async function updatePost(id, post) {
  const values = WRITE_FIELDS.map(f => post[f]);
  const { rows } = await q(
    `UPDATE blog_posts SET ${WRITE_FIELDS.map((f, i) => `${f} = $${i + 1}`).join(', ')}, updated_at = now()
     WHERE id = $${WRITE_FIELDS.length + 1} RETURNING *`,
    [...values, id],
  );
  return rows[0] || null;
}

export async function deletePost(id) {
  const { rowCount } = await q(`DELETE FROM blog_posts WHERE id = $1`, [id]);
  return rowCount > 0;
}


/* ── Bilder ── */

export async function saveImage({ id, mime, data }) {
  await q(`INSERT INTO blog_images (id, mime, data, bytes) VALUES ($1, $2, $3, $4)`, [id, mime, data, data.length]);
}

export async function getImage(id) {
  const { rows } = await q(`SELECT mime, data FROM blog_images WHERE id = $1`, [id]);
  return rows[0] || null;
}


/* ── Report-Anfragen ── */

export async function createLead({ firstName, lastName, email, phone, source, variant, consentText, status, token, suspicious, ip }) {
  const { rows } = await q(
    `INSERT INTO report_leads (first_name, last_name, email, phone, source, variant, consent_text, status, token, suspicious, request_ip)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
    [firstName, lastName, email, phone, source, variant, consentText, status, token, suspicious, ip],
  );
  return rows[0];
}

/** Die jüngste Anfrage zu einer E-Mail-Adresse — eine bestätigte geht vor. */
export async function findLeadByEmail(email) {
  const { rows } = await q(
    `SELECT * FROM report_leads WHERE email = $1 AND status <> 'verfallen'
     ORDER BY (status = 'bestaetigt') DESC, created_at DESC, id DESC LIMIT 1`,
    [email],
  );
  return rows[0] || null;
}

export async function findLeadByToken(token) {
  const { rows } = await q(`SELECT * FROM report_leads WHERE token = $1`, [token]);
  return rows[0] || null;
}

/** Dieselbe Person fragt noch einmal an: Angaben und Einwilligung auf den neuen Stand bringen. */
export async function refreshLead(id, { firstName, lastName, phone, consentText, status, token, ip }) {
  // Der Schlüssel bleibt, damit der Link aus einer früheren E-Mail weiter gilt; ältere Anfragen ohne Schlüssel bekommen einen.
  const { rows } = await q(
    `UPDATE report_leads
     SET first_name = $2, last_name = $3, phone = $4, consent_text = $5, status = $6, request_ip = $7,
         token = COALESCE(token, $8)
     WHERE id = $1 RETURNING *`,
    [id, firstName, lastName, phone, consentText, status, ip, token],
  );
  return rows[0] || null;
}

/** Bestätigt eine offene Anfrage. Liefert sie nur beim ersten Mal zurück, danach null. */
export async function confirmLead(id, ip) {
  const { rows } = await q(
    `UPDATE report_leads SET status = 'bestaetigt', confirmed_at = now(), confirm_ip = $2
     WHERE id = $1 AND status = 'offen' RETURNING *`,
    [id, ip],
  );
  return rows[0] || null;
}

export async function noteMailSent(id) {
  await q(`UPDATE report_leads SET mail_sent_at = now(), mail_count = mail_count + 1 WHERE id = $1`, [id]);
}

export async function noteReportOpened(id) {
  await q(`UPDATE report_leads SET opened_at = COALESCE(opened_at, now()) WHERE id = $1`, [id]);
}

export async function markLeadSent(id) {
  await q(`UPDATE report_leads SET hubspot_sent = true WHERE id = $1`, [id]);
}

export async function listLeads(limit = 1000) {
  const { rows } = await q(
    `SELECT id, first_name, last_name, email, phone, source, variant, status, suspicious, consent_text,
            hubspot_sent, created_at, confirmed_at, mail_sent_at, opened_at
     FROM report_leads WHERE status <> 'verfallen' ORDER BY created_at DESC, id DESC LIMIT $1`,
    [limit],
  );
  return rows;
}

export async function countLeads() {
  const { rows } = await q(`SELECT count(*)::int AS n FROM report_leads WHERE status <> 'verfallen'`);
  return rows[0].n;
}

export async function deleteLead(id) {
  const { rowCount } = await q(`DELETE FROM report_leads WHERE id = $1`, [id]);
  return rowCount > 0;
}

/** Nie bestätigte Anfragen: persönliche Angaben nach `days` Tagen entfernen.
    Die Zeile bleibt ohne sie stehen, damit die Auswertung der Seiten stimmt. */
export async function expireUnconfirmedLeads(days) {
  const { rowCount } = await q(
    `UPDATE report_leads
     SET status = 'verfallen', first_name = '', last_name = '', email = '', phone = '',
         request_ip = '', token = NULL
     WHERE status = 'offen' AND created_at < now() - make_interval(days => $1)`,
    [days],
  );
  return rowCount;
}


/* ── Besucher und Auswertung der Report-Seiten ── */

export async function noteVisit({ day, variant, visitor, source }) {
  await q(
    `INSERT INTO report_visits (day, variant, visitor, source) VALUES ($1, $2, $3, $4)
     ON CONFLICT (day, variant, visitor) DO UPDATE SET views = report_visits.views + 1`,
    [day, variant, visitor, source],
  );
}

/** Besucher, Anfragen und Bestätigungen je Seite; `from`/`to` sind Tage (JJJJ-MM-TT) oder leer. */
export async function reportStats({ from = null, to = null } = {}) {
  const [visits, leads] = await Promise.all([
    q(
      `SELECT variant, count(*)::int AS visitors FROM report_visits
       WHERE ($1::date IS NULL OR day >= $1::date) AND ($2::date IS NULL OR day <= $2::date)
       GROUP BY variant`,
      [from, to],
    ),
    q(
      `SELECT variant,
              count(*)::int AS leads,
              count(*) FILTER (WHERE status = 'bestaetigt')::int AS confirmed,
              count(*) FILTER (WHERE status = 'direkt')::int AS direct,
              count(*) FILTER (WHERE opened_at IS NOT NULL)::int AS opened
       FROM report_leads
       WHERE NOT suspicious
         AND ($1::date IS NULL OR (created_at AT TIME ZONE 'Europe/Berlin')::date >= $1::date)
         AND ($2::date IS NULL OR (created_at AT TIME ZONE 'Europe/Berlin')::date <= $2::date)
       GROUP BY variant`,
      [from, to],
    ),
  ]);
  const stats = new Map();
  const row = key => stats.get(key) || stats.set(key, { visitors: 0, leads: 0, confirmed: 0, direct: 0, opened: 0 }).get(key);
  for (const v of visits.rows) row(v.variant).visitors = v.visitors;
  for (const l of leads.rows) Object.assign(row(l.variant), { leads: l.leads, confirmed: l.confirmed, direct: l.direct, opened: l.opened });
  return stats;
}
