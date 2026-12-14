self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

const PREFIX = '/__local_tiles__/';

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(PREFIX)) {
    return;
  }

  const relPath = decodeURIComponent(url.pathname.slice(PREFIX.length));
  event.respondWith(handleLocalTileRequest(event.clientId, relPath));
});

async function handleLocalTileRequest(clientId, relPath) {
  let client = clientId ? await self.clients.get(clientId) : null;
  if (!client) {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    client = all[0] || null;
  }
  if (!client) {
    return new Response('No active viewer window', { status: 503 });
  }

  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      resolve(new Response('Local file read timeout', { status: 504 }));
    }, 15000);

    channel.port1.onmessage = (ev) => {
      clearTimeout(timer);
      const data = ev.data;
      if (!data || !data.ok) {
        resolve(new Response(data?.error || 'Not Found', { status: data?.status || 404 }));
        return;
      }
      resolve(
        new Response(data.file, {
          status: 200,
          headers: {
            'Content-Type': data.mime || 'application/octet-stream',
            'Cache-Control': 'no-cache',
          },
        })
      );
    };

    client.postMessage(
      { type: 'READ_LOCAL_TILE', relPath },
      [channel.port2]
    );
  });
}
