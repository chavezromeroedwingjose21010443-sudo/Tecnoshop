// api/admin-ebay.js — precios reales de eBay, SOLO para administradores
const PROJECT = 'tecnoshop-498f9';
const COND = { NEW: '1000', REFURB: '2000|2010|2020|2030|2500', USED: '3000', PARTS: '7000' };

// Firestore valida el token; las reglas solo dejan leer el propio documento
async function isAdmin(idToken) {
  try {
    const uid = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString()).user_id;
    const r = await fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/users/${encodeURIComponent(uid)}`,
      { headers: { Authorization: 'Bearer ' + idToken } });
    if (!r.ok) return false;
    const d = await r.json();
    return d.fields?.role?.stringValue === 'admin';
  } catch (e) { return false; }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const idToken = (req.headers.authorization || '').replace('Bearer ', '');
  if (!(await isAdmin(idToken))) return res.status(403).json({ error: 'Solo administradores' });

  const sellers = String(req.query.sellers || '').split(',').map(s => s.trim())
    .filter(s => /^[\w.\-*!]+$/.test(s));
  if (!sellers.length) return res.status(400).json({ error: 'Añade al menos un vendedor' });

  try {
    const creds = Buffer.from(process.env.EBAY_CLIENT_ID + ':' + process.env.EBAY_CLIENT_SECRET).toString('base64');
    const t = await (await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
      method: 'POST',
      headers: { Authorization: 'Basic ' + creds, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials&scope=https://api.ebay.com/oauth/api_scope'
    })).json();
    if (!t.access_token) return res.status(500).json({ error: 'eBay rechazó las credenciales' });

    const filters = ['sellers:{' + sellers.join('|') + '}', 'buyingOptions:{FIXED_PRICE|BEST_OFFER}'];
    if (COND[req.query.condition]) filters.push('conditionIds:{' + COND[req.query.condition] + '}');
    const params = new URLSearchParams({ q: req.query.q || 'laptop', limit: '200', offset: String(parseInt(req.query.offset) || 0), filter: filters.join(',') });
    if (['newlyListed', 'price'].includes(req.query.sort)) params.set('sort', req.query.sort);

    const r = await fetch('https://api.ebay.com/buy/browse/v1/item_summary/search?' + params,
      { headers: { Authorization: 'Bearer ' + t.access_token, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US' } });
    const data = await r.json();
    if (!r.ok) return res.status(502).json({ error: data.errors?.[0]?.message || 'Error de eBay' });

    res.status(200).json({
      total: data.total || 0,
      items: (data.itemSummaries || []).map(i => ({
        id: i.itemId, title: i.title, condition: i.condition || '',
        price: Number(i.price?.value || 0),
        shipping: i.shippingOptions?.[0]?.shippingCost ? Number(i.shippingOptions[0].shippingCost.value) : null,
        seller: i.seller?.username || '', image: i.image?.imageUrl || '', url: i.itemWebUrl || '',
        offer: (i.buyingOptions || []).includes('BEST_OFFER')
      }))
    });
  } catch (e) {
    res.status(500).json({ error: 'Fallo al consultar eBay' });
  }
};
