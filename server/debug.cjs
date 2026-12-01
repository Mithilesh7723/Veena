const { Innertube } = require('youtubei.js');
(async () => {
  const yt = await Innertube.create();
  const info = await yt.getInfo('dQw4w9WgXcQ');
  console.log('info keys:', Object.keys(info));
  console.log('player:', !!info.player, 'session.player:', !!yt.session.player);
  const sd = info.streaming_data;
  const fmt = (sd?.adaptive_formats || []).find(f => (f.mime_type||'').includes('audio'));
  console.log('fmt keys:', Object.keys(fmt||{}));
  console.log('fmt.url:', fmt?.url);
  console.log('decipher type:', typeof fmt?.decipher);
  try {
    const u = await fmt.decipher(info.player || yt.session.player);
    console.log('deciphered:', u?.slice(0,80));
  } catch(e){ console.log('decipher err:', e.message); }
})();
