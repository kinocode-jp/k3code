const blockSize = 512 * 1024;
const metadata = new Map();

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

function read(client, token, offset, size, signal) {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    const finish = (block) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      port1.close();
      if (block) resolve(block);
      else reject(new Error("メディアを取得できませんでした"));
    };
    const abort = () => {
      port1.postMessage("cancel");
      finish(null);
    };
    const timer = setTimeout(abort, 30000);
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    port1.onmessage = (event) => finish(event.data);
    client.postMessage({ type: "k3-media-read", token, offset, size }, [port2]);
  });
}

async function serve(event, token) {
  const client = await self.clients.get(event.clientId);
  if (!client) return new Response(null, { status: 404 });
  const request = event.request;
  if (request.signal.aborted) return Response.error();
  const head = request.method === "HEAD";
  const header = request.headers.get("range");
  const range = header && /^bytes=(\d+)-(\d*)$/i.exec(header);
  const start = range ? Number(range[1]) : 0;
  const end = range?.[2] ? Number(range[2]) : Number.MAX_SAFE_INTEGER;
  if (
    (header && !range) ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    end < start
  ) {
    return new Response(null, { status: 416 });
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  request.signal.addEventListener("abort", cancel, { once: true });
  const load = (offset, last) =>
    read(
      client,
      token,
      offset,
      head ? 1 : Math.min(offset === start ? blockSize : 2 * blockSize, last - offset + 1),
      controller.signal,
    );
  // 応答前の中断が伝わらないブラウザーでも、シーク時はすぐに中断可能なストリームを返す。
  const key = event.clientId + "/" + token;
  const known = metadata.get(key);
  let first = known ? null : await load(start, end);
  const { total, mime } = known ?? first;
  metadata.delete(key);
  metadata.set(key, { total, mime });
  if (metadata.size > 512) metadata.delete(metadata.keys().next().value);
  if (start >= total)
    return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + total } });
  const last = Math.min(end, total - 1);
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Content-Length": String(last - start + 1),
    "Content-Type": mime,
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Content-Type-Options": "nosniff",
  });
  if (range) headers.set("Content-Range", "bytes " + start + "-" + last + "/" + total);
  let offset = start;
  const body = head
    ? null
    : new ReadableStream({
        async pull(stream) {
          const block = first ?? (await load(offset, last));
          first = null;
          if (block.total !== total) {
            metadata.delete(key);
            throw new Error("メディアのサイズが変わりました");
          }
          stream.enqueue(block.bytes);
          offset += block.bytes.byteLength;
          if (offset > last) stream.close();
        },
        cancel,
      });
  return new Response(body, { status: range ? 206 : 200, headers });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" && request.method !== "HEAD") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const match = /^\/__k3_media__\/([0-9a-f-]{36})\//.exec(url.pathname);
  if (match)
    event.respondWith(serve(event, match[1]).catch(() => new Response(null, { status: 502 })));
});
