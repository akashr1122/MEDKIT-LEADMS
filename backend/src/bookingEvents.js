// Single-process LMS. Send only a change signal. Lead details stay behind role checks.
const clients = new Set();
function subscribe(req, res) {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
  });
  res.write('data: ready\n\n');
  const client = { user: req.user, res };
  clients.add(client);
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 15000);
  const renew = setTimeout(() => res.end(), 300000);
  res.on('close', () => {
    clearTimeout(renew);
    clearInterval(heartbeat);
    clients.delete(client);
  });
}
function publish(owners) {
  for (const { user, res } of clients) {
    if (user.role === 'admin' || owners.includes(user.id))
      res.write('data: booking\n\n');
  }
}
module.exports = { subscribe, publish };
