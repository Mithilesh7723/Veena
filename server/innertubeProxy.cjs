const express = require('express');
const { Innertube } = require('youtubei.js');
const app = express();
app.use((req,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');next();});
(async () => {
  const yt = await Innertube.create();
  app.get('/api/innertube/search', async (req, res) => {
    try {
      const results = await yt.search(req.query.q || '');
      res.json(results);
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
  app.get('/api/innertube/stream', async (req, res) => {
    try {
      const info = await yt.getInfo(req.query.id);
      const sd = info.streaming_data;
      const fmt = (sd?.adaptive_formats || sd?.formats || []).find(f => (f.mime_type||'').includes('audio'));
      let url = fmt?.url;
      if (!url && fmt?.decipher) {
        try { url = await fmt.decipher(info.player || yt.session.player); } catch (e) { url = null; }
      }
      res.json({ url, mime: fmt?.mime_type });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
  app.listen(3001, () => console.log('InnerTube proxy on 3001'));
})();
