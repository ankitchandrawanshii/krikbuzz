export function notFoundHandler(_req, res) {
  res.status(404).json({ error: 'API route not found' });
}

export function errorHandler(err, _req, res, _next) {
  console.error('[Server error]', err);
  res.status(500).json({ error: 'Internal server error' });
}
