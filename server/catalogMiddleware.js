// =========================================================
// VEENA — Unified Zero-Config Catalog & Stream Middleware
// Shared across Vite Dev/Preview & partyServer.js
// =========================================================
import { Innertube } from 'youtubei.js';
import { request as httpsRequest, Agent as HttpsAgent } from 'https';
import { request as httpRequest } from 'http';
import { connect as tlsConnect } from 'tls';

function getEnvProxyUrl(targetUrlObj) {
  const isHttps = targetUrlObj.protocol === 'https:';
  const raw =
    (isHttps ? process.env.HTTPS_PROXY || process.env.https_proxy : process.env.HTTP_PROXY || process.env.http_proxy) ||
    process.env.ALL_PROXY ||
    process.env.all_proxy ||
    '';
  if (!raw) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function buildHttpsProxyAgent(proxyUrl, targetUrlObj) {
  const agent = new HttpsAgent({ keepAlive: false });
  agent.createConnection = (opts, cb) => {
    const port = Number(targetUrlObj.port || 443);
    const req = httpRequest({
      host: proxyUrl.hostname,
      port: Number(proxyUrl.port || 80),
      method: 'CONNECT',
      path: `${targetUrlObj.hostname}:${port}`,
      headers: { Host: `${targetUrlObj.hostname}:${port}` },
    });
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        cb(new Error(`Proxy CONNECT failed: ${res.statusCode}`));
        return;
      }
      const tlsSocket = tlsConnect({
        socket,
        servername: targetUrlObj.hostname,
        rejectUnauthorized: true,
      });
      cb(null, tlsSocket);
    });
    req.on('error', (err) => cb(err));
    req.end();
  };
  return agent;
}

/**
 * Custom fetch with maxHeaderSize=65536 so YouTube/Google responses >16 KB
 * never trigger Node v24 undici UND_ERR_HEADERS_OVERFLOW inside Vite or PartyServer.
 */
async function highHeaderFetch(input, init = {}) {
  const execute = (targetUrl, reqInit, redirectsLeft) =>
    new Promise((resolve, reject) => {
      const urlObj = typeof targetUrl === 'string'
        ? new URL(targetUrl)
        : targetUrl instanceof URL
          ? targetUrl
          : new URL(targetUrl.url);
      const isHttps = urlObj.protocol === 'https:';
      const requester = isHttps ? httpsRequest : httpRequest;

      const hdrs = new Headers(
        (typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined)
      );
      if (reqInit?.headers) {
        new Headers(reqInit.headers).forEach((v, k) => hdrs.set(k, v));
      }
      const rawHeaders = {};
      hdrs.forEach((v, k) => {
        rawHeaders[k] = v;
      });

      const method = reqInit?.method || (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET');
      const runReq = (forceIpv4) => {
        const proxyUrl = isHttps ? getEnvProxyUrl(urlObj) : null;
        const agent = proxyUrl ? buildHttpsProxyAgent(proxyUrl, urlObj) : undefined;
        const req = requester(
          urlObj,
          {
            method,
            headers: rawHeaders,
            maxHeaderSize: 65536,
            ...(agent ? { agent } : forceIpv4 ? { family: 4 } : {}),
          },
          (res) => {
            const status = res.statusCode || 200;
            if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && redirectsLeft > 0) {
              const nextUrl = new URL(res.headers.location, urlObj);
              res.resume();
              const nextInit = status === 303 ? { ...reqInit, method: 'GET', body: undefined } : reqInit;
              execute(nextUrl, nextInit, redirectsLeft - 1).then(resolve, reject);
              return;
            }
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
              const outHeaders = new Headers();
              for (const [k, v] of Object.entries(res.headers)) {
                if (v === undefined) continue;
                if (Array.isArray(v)) v.forEach((val) => outHeaders.append(k, val));
                else outHeaders.set(k, String(v));
              }
              const buf = Buffer.concat(chunks);
              const noBodyStatus = status === 204 || status === 304;
              resolve(
                new Response(noBodyStatus ? null : buf, {
                  status,
                  statusText: res.statusMessage || '',
                  headers: outHeaders,
                })
              );
            });
            res.on('error', reject);
          }
        );

        req.on('error', (err) => {
          if (!forceIpv4 && (err?.name === 'AggregateError' || err?.code === 'ENETUNREACH' || err?.code === 'EHOSTUNREACH')) {
            runReq(true);
            return;
          }
          reject(err);
        });
        if (reqInit?.signal) {
          if (reqInit.signal.aborted) {
            req.destroy(new DOMException('Aborted', 'AbortError'));
            return;
          }
          reqInit.signal.addEventListener('abort', () => req.destroy(new DOMException('Aborted', 'AbortError')), { once: true });
        }

        if (reqInit?.body != null) {
          if (typeof reqInit.body === 'string' || Buffer.isBuffer(reqInit.body) || reqInit.body instanceof Uint8Array) {
            req.end(reqInit.body);
          } else if (typeof reqInit.body.arrayBuffer === 'function') {
            reqInit.body.arrayBuffer().then((ab) => req.end(Buffer.from(ab)), (e) => req.destroy(e));
          } else {
            req.end(String(reqInit.body));
          }
        } else if (typeof Request !== 'undefined' && input instanceof Request && input.body) {
          input.clone().arrayBuffer().then((ab) => req.end(Buffer.from(ab)), (e) => req.destroy(e));
        } else {
          req.end();
        }
      };

      runReq(false);
    });

  return execute(input, init, 5);
}

let ytInstance = null;
let ytInitPromise = null;
async function getInnerTube() {
  if (ytInstance) return ytInstance;
  if (!ytInitPromise) {
    ytInitPromise = Innertube.create({ fetch: highHeaderFetch })
      .then((inst) => {
        ytInstance = inst;
        return inst;
      })
      .finally(() => {
        ytInitPromise = null;
      });
  }
  return ytInitPromise;
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
  });
  res.end(JSON.stringify(data));
}

export async function handleCatalogMiddleware(req, res) {
  if (!req.url) return false;

  // Handle preflight CORS
  if (req.method === 'OPTIONS' && req.url.startsWith('/api/')) {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': '*',
    });
    res.end();
    return true;
  }

  // 1. Direct JioSaavn v4 Proxy (/api/saavn?__call=...&lang=hindi,english)
  if (req.url.startsWith('/api/saavn')) {
    try {
      const urlObj = new URL(req.url, 'http://localhost');
      const params = new URLSearchParams(urlObj.searchParams);
      const lang = params.get('lang') || 'english,hindi';
      params.delete('lang');

      if (!params.has('_format')) params.set('_format', 'json');
      if (!params.has('_marker')) params.set('_marker', '0');
      if (!params.has('api_version')) params.set('api_version', '4');
      if (!params.has('ctx')) params.set('ctx', 'web6dot0');

      const targetUrl = `https://www.jiosaavn.com/api.php?${params.toString()}`;
      const upstream = await highHeaderFetch(targetUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept': 'application/json, text/plain, */*',
          'Referer': 'https://www.jiosaavn.com/',
          'Cookie': `L=${encodeURIComponent(lang)}; DL=english`,
        },
      });

      const body = await upstream.text();
      res.writeHead(upstream.status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=120',
      });
      res.end(body);
    } catch (e) {
      sendJson(res, 502, { error: e?.message || 'JioSaavn upstream error' });
    }
    return true;
  }

  // 2. YouTube / Google Music Search Autocomplete (/api/suggest?q=...)
  if (req.url.startsWith('/api/suggest')) {
    try {
      const urlObj = new URL(req.url, 'http://localhost');
      const q = urlObj.searchParams.get('q') || '';
      if (!q.trim()) {
        sendJson(res, 200, [q, []]);
        return true;
      }
      const target = `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=${encodeURIComponent(q)}`;
      const upstream = await highHeaderFetch(target, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
      });
      const text = await upstream.text();
      res.writeHead(upstream.status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(text);
    } catch (e) {
      sendJson(res, 200, ['', []]);
    }
    return true;
  }

  if (req.url.startsWith('/api/innertube/radio?')) {
    const id = new URL(req.url, 'http://localhost').searchParams.get('id') || '';
    if (!/^[\w-]{11}$/.test(id)) {
      sendJson(res, 400, { results: [] });
      return true;
    }
    try {
      const yt = await getInnerTube();
      const panel = await yt.music.getUpNext(id);
      const results = panel.contents.filter(item => item.video_id && item.video_id !== id)
        .map(item => ({ id: 'yt_' + item.video_id, ytVideoId: item.video_id,
          title: item.title.toString(), artist: item.author, album: item.album?.name || 'YouTube Music',
          artworkUrl: item.thumbnail?.[0]?.url || '', duration: item.duration.seconds, source: 'youtube' }));
      sendJson(res, 200, { results });
    } catch {
      sendJson(res, 502, { results: [] });
    }
    return true;
  }

  // 3. InnerTube Search (/api/innertube/search?q=...)
  if (req.url.startsWith('/api/innertube/search')) {
    try {
      const urlObj = new URL(req.url, 'http://localhost');
      const q = (urlObj.searchParams.get('q') || '').trim();
      if (!q) {
        sendJson(res, 400, { error: 'Missing query parameter q', results: [] });
        return true;
      }
      const yt = await getInnerTube();
      const results = await yt.search(q);
      sendJson(res, 200, results);
    } catch (e) {
      sendJson(res, 500, { error: e?.message || 'InnerTube search failed' });
    }
    return true;
  }

  // 4. InnerTube Stream & Audio Proxy (/api/innertube/stream?id=...&play=1)
  if (req.url.startsWith('/api/innertube/stream')) {
    try {
      const urlObj = new URL(req.url, 'http://localhost');
      const id = urlObj.searchParams.get('id') || '';
      const playMode = urlObj.searchParams.get('play') === '1';
      if (!id) {
        sendJson(res, 400, { error: 'Missing video id' });
        return true;
      }

      const quality = (urlObj.searchParams.get('quality') || 'lossless').toLowerCase();
      const yt = await getInnerTube();
      let fmt = null;
      let streamUrl = null;
      let info = null;

      // Prefer IOS / ANDROID clients first (direct audio URLs), falling back to WEB/decipher
      let activeClient = 'IOS';
      for (const attempt of ['IOS', 'ANDROID', 'WEB']) {
        try {
          info = attempt === 'WEB'
            ? await yt.getInfo(id)
            : await yt.getBasicInfo(id, { client: attempt });
          const sd = info?.streaming_data;
          const audioFormats = (sd?.adaptive_formats || sd?.formats || []).filter((f) =>
            (f.mime_type || '').includes('audio')
          );
          if (!audioFormats.length) continue;

          audioFormats.sort((a, b) => (a.bitrate || 0) - (b.bitrate || 0));
          if (quality === 'low') {
            fmt = audioFormats[0];
          } else if (quality === 'medium') {
            fmt = audioFormats.find((f) => (f.bitrate || 0) >= 96000) || audioFormats[Math.floor(audioFormats.length / 2)];
          } else {
            fmt = audioFormats[audioFormats.length - 1];
          }

          streamUrl = fmt?.url || null;
          if (!streamUrl && fmt?.decipher) {
            try {
              streamUrl = await fmt.decipher(info.player || yt.session.player);
            } catch {
              streamUrl = null;
            }
          }
          if (streamUrl) {
            activeClient = attempt;
            break;
          }
        } catch {}
      }

      if (!streamUrl) {
        sendJson(res, 404, { error: 'Audio stream unavailable' });
        return true;
      }

      if (!playMode) {
        sendJson(res, 200, { url: streamUrl, mime: fmt?.mime_type || 'audio/mp4' });
        return true;
      }

      // Direct piped audio playback via Node https/http with HTTP Range forwarding (avoids undici header limits & req close abort bug)
      const fetchHeaders = {
        'User-Agent':
          activeClient === 'ANDROID'
            ? 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip'
            : 'com.google.ios.youtube/19.29.1 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X;)',
      };
      if (req.headers.range) {
        fetchHeaders.Range = req.headers.range;
      }

      await new Promise((resolvePipe) => {
        const triedHosts = new Set();
        const pipeUrl = (targetStr, redirectsLeft) => {
          const parsed = new URL(targetStr);
          triedHosts.add(parsed.hostname);
          const requester = parsed.protocol === 'https:' ? httpsRequest : httpRequest;
          const proxyUrl = parsed.protocol === 'https:' ? getEnvProxyUrl(parsed) : null;
          const agent = proxyUrl ? buildHttpsProxyAgent(proxyUrl, parsed) : undefined;
          const upReq = requester(
            parsed,
            {
              method: 'GET',
              headers: fetchHeaders,
              maxHeaderSize: 65536,
              ...(agent ? { agent } : { family: 4 }),
            },
            (upRes) => {
              const st = upRes.statusCode || 200;
              if ([301, 302, 303, 307, 308].includes(st) && upRes.headers.location && redirectsLeft > 0) {
                const next = new URL(upRes.headers.location, parsed).toString();
                upRes.resume();
                pipeUrl(next, redirectsLeft - 1);
                return;
              }
              const outHeaders = {
                'Content-Type': upRes.headers['content-type'] || fmt?.mime_type || 'audio/mp4',
                'Access-Control-Allow-Origin': '*',
                'Accept-Ranges': 'bytes',
              };
              if (upRes.headers['content-length']) outHeaders['Content-Length'] = upRes.headers['content-length'];
              if (upRes.headers['content-range']) outHeaders['Content-Range'] = upRes.headers['content-range'];

              if (!res.headersSent) {
                res.writeHead(st, outHeaders);
              }
              upRes.pipe(res);
              upRes.on('end', resolvePipe);
              upRes.on('error', () => {
                if (!res.destroyed) res.end();
                resolvePipe();
              });
            }
          );

          upReq.on('error', (err) => {
            if (!res.headersSent) {
              // If ISP GGC primary host is unreachable, try alternate mn server encoded by YouTube
              const mnList = (parsed.searchParams.get('mn') || '').split(',').filter(Boolean);
              const altMn = mnList.find((m) => !parsed.hostname.includes(m));
              if (altMn && redirectsLeft > 0) {
                const swapped = new URL(parsed.toString());
                swapped.hostname = parsed.hostname.replace(/sn-[^.]+/, altMn);
                if (!triedHosts.has(swapped.hostname)) {
                  pipeUrl(swapped.toString(), redirectsLeft - 1);
                  return;
                }
              }
              sendJson(res, 502, { error: err?.message || 'Upstream audio proxy error' });
            } else if (!res.destroyed) {
              res.end();
            }
            resolvePipe();
          });

          res.on('close', () => {
            if (!res.writableEnded) {
              try { upReq.destroy(); } catch {}
              resolvePipe();
            }
          });

          upReq.end();
        };

        pipeUrl(streamUrl, 4);
      });
    } catch (e) {
      sendJson(res, 500, { error: e?.message || 'InnerTube stream failed' });
    }
    return true;
  }

  return false;
}
