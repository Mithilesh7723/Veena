const { Innertube } = require('/home/getepay/Desktop/Skibidi/node_modules/youtubei.js');
(async () => {
  const yt = await Innertube.create();
  const info = await yt.getInfo('dQw4w9WgXcQ');
  console.log('keys:', Object.keys(info));
  console.log('streaming_data:', !!info.streaming_data);
  if (info.streaming_data) {
    console.log('formats:', info.streaming_data.formats?.length);
    console.log('adaptive:', info.streaming_data.adaptive_formats?.length);
    const f = info.streaming_data.adaptive_formats?.find(x=>x.mime_type?.includes('audio'));
    console.log('url:', f?.url?.slice(0,80));
  }
})();
