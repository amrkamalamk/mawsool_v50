
export default async function handler(req, res) {
  const targetUrl = req.query.url;
  
  if (!targetUrl) {
    return res.status(400).json({ error: 'Missing target URL' });
  }

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const headers = {};
    
    // Transparently forward essential headers
    if (req.headers.authorization) {
      headers['Authorization'] = req.headers.authorization;
    }
    
    // Critical: Forward the actual Content-Type from the frontend (e.g., x-www-form-urlencoded for OAuth)
    if (req.headers['content-type']) {
      headers['Content-Type'] = req.headers['content-type'];
    } else {
      headers['Content-Type'] = 'application/json';
    }

    const fetchOptions = {
      method: req.method,
      headers: headers,
    };

    if (req.method === 'POST') {
      if (req.body) {
        // Vercel pre-parses JSON bodies; we must ensure they are stringified if sent as objects
        fetchOptions.body = typeof req.body === 'object' ? JSON.stringify(req.body) : req.body;
      }
    }

    const response = await fetch(targetUrl, fetchOptions);
    const contentType = response.headers.get('content-type');
    
    let data;
    if (contentType && contentType.includes('application/json')) {
      data = await response.json();
    } else {
      data = await response.text();
    }

    return res.status(response.status).json(data);
  } catch (error) {
    console.error('Proxy Error:', error);
    return res.status(500).json({ error: 'Proxy failed to reach Genesys', details: error.message });
  }
}
