const { getDb } = require('./db');
const { checkAdmin, setCors } = require('./_auth');

module.exports = async (req, res) => {
  setCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  const sql = getDb();

  try {
    if (req.method === 'GET') {
      // The grid needs to know which slots are blocked, so this stays public —
      // but cash_amount is revenue, so only admins see the figures.
      const isAdmin = checkAdmin(req);
      const rows = await sql`SELECT * FROM overrides ORDER BY date, hour`;
      return res.status(200).json(rows.map(r => {
        const out = {
          id: r.id,
          courtId: r.court_id,
          date: r.date,
          hour: r.hour,
          reason: r.reason
        };
        if (isAdmin) out.cashAmount = Number(r.cash_amount || 0);
        return out;
      }));
    }

    if (!checkAdmin(req)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    if (req.method === 'POST') {
      const { id, courtId, date, hour, reason, cashAmount } = req.body;
      if (!id || !courtId || !date || hour === undefined) {
        return res.status(400).json({ error: 'Missing required fields' });
      }
      if (![1, 2, 3, 4, 5].includes(courtId)) {
        return res.status(400).json({ error: 'Invalid court' });
      }
      if (typeof hour !== 'number' || hour < 0 || hour > 23) {
        return res.status(400).json({ error: 'Invalid hour' });
      }
      const cash = Number(cashAmount || 0);
      if (!Number.isFinite(cash) || cash < 0) {
        return res.status(400).json({ error: 'Invalid cash amount' });
      }
      const rows = await sql`
        INSERT INTO overrides (id, court_id, date, hour, reason, cash_amount)
        VALUES (${id}, ${courtId}, ${date}, ${hour}, ${reason || 'Blocked'}, ${cash})
        RETURNING *
      `;
      return res.status(200).json({
        id: rows[0].id,
        courtId: rows[0].court_id,
        date: rows[0].date,
        hour: rows[0].hour,
        reason: rows[0].reason,
        cashAmount: Number(rows[0].cash_amount || 0)
      });
    }

    if (req.method === 'PATCH') {
      const { id, reason, cashAmount } = req.body;
      if (!id) return res.status(400).json({ error: 'Missing id' });
      if (cashAmount !== undefined) {
        const cash = Number(cashAmount);
        if (!Number.isFinite(cash) || cash < 0) {
          return res.status(400).json({ error: 'Invalid cash amount' });
        }
      }
      const rows = await sql`
        UPDATE overrides SET
          reason      = COALESCE(${reason ?? null}, reason),
          cash_amount = COALESCE(${cashAmount === undefined ? null : Number(cashAmount)}, cash_amount)
        WHERE id = ${id}
        RETURNING *
      `;
      if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
      return res.status(200).json({
        id: rows[0].id,
        courtId: rows[0].court_id,
        date: rows[0].date,
        hour: rows[0].hour,
        reason: rows[0].reason,
        cashAmount: Number(rows[0].cash_amount || 0)
      });
    }

    if (req.method === 'DELETE') {
      const { id } = req.body;
      if (!id) return res.status(400).json({ error: 'Missing id' });
      await sql`DELETE FROM overrides WHERE id = ${id}`;
      return res.status(200).json({ success: true });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    console.error('Overrides API error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};
