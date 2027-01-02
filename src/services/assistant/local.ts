import {soundAction} from './sound';
const destinations = {
  home: /^(home|listen now|होम)$/,
  browse: /^(browse|ब्राउज़|ब्राउज)$/,
  library: /^(my library|library|लाइब्रेरी)$/,
  search: /^(search|सर्च)$/,
  playlists: /^(?:my )?(playlists?|प्लेलिस्ट)$/,
  fullscreen:
    /^(?:full ?screen(?: player| mode)?|player|now playing|बड़ा वाला प्लेयर|bada wala player|फुल ?स्क्रीन|प्लेयर)$/,
  dock: /^(?:dock|doc|stand ?by|डॉक|डॉक मोड)(?: mode)?$/,
  queue: /^(queue|up next|क्यू|अप नेक्स्ट)$/,
  lyrics: /^(lyrics|लिरिक्स|बोल)$/,
  settings: /^(settings|profile|सेटिंग्स)$/,
  equalizer: /^(equalizer|equaliser|eq|इक्वलाइजर)$/,
  timer: /^(sleep timer|timer|टाइमर)$/,
};
const moods = [
  [/^(?:bhajans?|भजन)/u,'bhajan'],
  [/^(?:devotional|bhakti|भक्ति)/u,'devotional'],
  [/^(?:ghazals?|gazals?|ग़ज़ल|गजल|ग़ज़लें)/u,'ghazal'],
  [/^(?:qaww?alis?|कव्वाली)/u,'qawwali'],
  [/^(?:sufi|सूफी)/u,'sufi'],
  [/^(?:lo[ -]?fi|लोफाई)/u,'lofi'],
  [/^(?:classical|शास्त्रीय)/u,'classical'],
  [/^(?:jazz)/u,'jazz'],
  [/^(?:instrumental)/u,'instrumental'],
  [/^(?:study|focus)/u,'focus'],
  [/^(?:90s|90's|nineties|नब्बे के दशक)/u,'90s'],
  [/^(?:something |kuch |कुछ )?(?:relaxing|calm|peaceful|sukoon|सुकून|सुकून भरा|chill)/u, 'calm acoustic'],
  [/^(?:something |kuch |कुछ )?(?:romantic|love|रोमांटिक)/u, 'romantic'],
  [/^(?:something |kuch |कुछ )?(?:sad|heartbreak|दर्द भरे|dard bhare|dil toot gaya)/u, 'sad'],
  [/^(?:something |kuch |कुछ )?(?:workout|gym|जिम)/u, 'workout'],
  [/^(?:something |kuch |कुछ )?(?:long drive|लॉन्ग ड्राइव)/u, 'long drive'],
  [/^(?:something |kuch |कुछ )?(?:party|पार्टी)/u, 'party'],
  [/^(?:something |kuch |कुछ )?(?:baarish|बारिश|rainy)/u, 'rainy day'],
  [/^(?:something |kuch |कुछ )?(?:sleep|sone|सोने)/u, 'sleep relaxing'],
  [/^(?:something |kuch |कुछ )?(?:retro|purane|पुराने)/u, 'retro'],
  [/^(?:something |kuch |कुछ )?(?:upbeat|energetic)/u, 'upbeat'],
] as const;
export function normalize(raw: string) {
  return raw
    .toLowerCase()
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 2406))
    .replace(/[!?,।]/g, ' ')
    .replace(/\.+$/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^(?:(?:hey|hello) (?:veena|vina|vena)|(?:हे|हेलो) वीना) /, '')
    .replace(/^(?:okay |ok |well |umm? |hey )?(?:veena |vina |वीना )/, '')
    .replace(/^(?:(?:please|bhai|भाई|yaar|यार|zara|ज़रा|jara|can you|could you|would you) )+/, '')
    .replace(/ (?:please|for me|right now|yaar|यार)$/, '');
}
const numbers: Record<string, number> = {
  five: 5,
  paanch: 5,
  पांच: 5,
  ten: 10,
  dus: 10,
  टेन: 10,
  das: 10,
  दस: 10,
  fifteen: 15,
  pandrah: 15,
  पंद्रह: 15,
  twenty: 20,
  बीस: 20,
  thirty: 30,
  tees: 30,
  तीस: 30,
  forty: 40,
  चालीस: 40,
  fifty: 50,
  पचास: 50,
  sixty: 60,
  साठ: 60,
};
export function localAction(q: string) {
  q = q
    .replace(/^शफ़?ल /, 'shuffle ')
    .replace(/^कराओकी /, 'कराओके ')
    .replace(/^ऑटो क्यू /, 'auto queue ');
  // Constrain sound-alikes to a request to open a screen. Keep song titles intact.
  const target = q
    .replace(/^(?:take me to|bring me to|switch over to|please open|launch|go into) /, 'open ')
    .replace(/^(?:open|show|switch to|go to) (?:the )?(?:dog|dork|doc|dock|duck) (?:mode|mod|mood)$/, 'dock mode')
    .replace(/^(?:डॉग|डोक|डॉक|डाक|डॉक्) (?:मोड|मॉड) (?:खोलो|लगाओ|चालू करो|खोल दो)$/, 'dock mode')
    .replace(/^(?:dog|doc|dock|duck) mode (?:kholo|khol do|lagao|on karo)$/, 'dock mode')
    .replace(/^(?:open|show) (?:the )?(?:cue|q|que|upnext)$/, 'open queue')
    .replace(/^(?:open|show) (?:the )?(?:lyric|lyrics page|song lyrics)$/, 'open lyrics')
    .replace(/^open it in /, 'open ')
    .replace(/^open (?:the )?music player$/, 'open player')
    .replace(/^(?:open|show me|show|go to|switch to|expand|enter|bring up|put|खोलो) /, '')
    .replace(/^(?:the |it in |in |gaana |गाना |isko |इसको )/, '')
    .replace(/ (?:mein |में )?(?:kholo|dikhao|khol do|kar do|karo|खोलो|दिखाओ|खोल दो|कर दो|करो)$/, '');
  for (const name of Object.keys(destinations) as (keyof typeof destinations)[]) {
    if (destinations[name].test(target)) return { type: 'open', name } as const;
  }
  if (/^(?:hide|close|exit|minimize|collapse) (?:the )?(?:player|full ?screen|dock(?: mode)?|queue)$/.test(q))
    return { type: 'minimize' } as const;
  if (/^(hide lyrics|close lyrics|lyrics off|lyrics hatao|लिरिक्स हटाओ)$/.test(q))
    return { type: 'hideLyrics' } as const;
  if (/^(restart|restart song|start over|from the beginning|shuru se bajao|शुरू से बजाओ)$/.test(q))
    return { type: 'seek', ratio: 0 } as const;
  if (/^(halfway|halfway through|go halfway)$/.test(q)) return { type: 'seek', ratio: 0.5 } as const;
  const n = q
    .split(' ')
    .map((w) => (Object.hasOwn(numbers, w) ? numbers[w] : w))
    .join(' ');
  const timeRequest = n
    .replace(/^(?:go|move|jump|take me|seek|skip) (?:backwards?|back|behind)(?: by| for)? /, 'back ')
    .replace(/^(?:go|move|jump|skip|fast|seek) (?:forwards?|ahead)(?: by| for)? /, 'forward ')
    .replace(/^(?:rewind|forward|skip) (?:by|for) /, match => match.split(' ')[0]+' ')
    .replace(/^(?:gaana|gana|song|गाना|गाने को) /,'')
    .replace(/^(?:दस|das|dus|डस|टेन) /,'10 ')
    .replace(/(\d) *(?:seconds?|secs?|s|सेकंड्स?|सेकेण्ड|सेकेंड|सेकण्ड|सैकंड|सेकिण्ड|सेकंड|सेकन्ड|सेकेंड्स|second ka)(?= |$)/,'$1 seconds')
    .replace(/ (?:piche|pichhe|peeche|peechhe|picche|पीछे|पिछे|backwards?|back|behind)(?: (?:kar do|kar dena|le jao|karo|jao|जाओ|करो|कर दो|ले जाओ|ले चलो))?$/,' back')
    .replace(/ (?:aage|age|आगे|ahead|forward)(?: (?:kar do|le jao|karo|jao|जाओ|करो|कर दो|ले जाओ))?$/,' forward')
    .replace(/^(\d+ seconds) (?:back|पीछे) (?:करें|करे)$/,'$1 back')
    .replace(/^(?:गो बैक|गो बैक बाय) /,'back ');
  const seek = timeRequest.match(
    /^(?:(skip|forward|rewind|go back|back|skip forward|skip back|seek to|go to) )?(\d{1,4}) (seconds?|secs?|minutes?|सेकंड|मिनट)(?: (forward|back|ahead|aage|peeche|पीछे|आगे)(?: karo| करो)?)?$/,
  );
  if (seek && Boolean(seek[1]) !== Boolean(seek[4])) {
    const dir = seek[1] || seek[4];
    const seconds = Number(seek[2]) * (/^(min|मिनट)/.test(seek[3]) ? 60 : 1);
    return {
      type: 'seek',
      seconds: /back|rewind|peeche|पीछे/.test(dir) ? -seconds : seconds,
      absolute: dir.endsWith(' to'),
    } as const;
  }
  if (/^(cancel (?:sleep )?timer|timer off|timer hatao|टाइमर हटाओ)$/.test(q))
    return { type: 'timer', minutes: null } as const;
  if (/^(?:stop|pause) after (?:this|the) song$/.test(q))
    return { type: 'timer', minutes: 'end_of_track' } as const;
  const timer = n
    .replace(/^half an hour (?:baad|बाद)/, '30 minutes baad')
    .replace(/^(?:set )?(?:a )?(?:sleep )?timer for half an hour$/, 'timer 30 minutes')
    .replace(/^(?:aadhe ghante|आधे घंटे|half an hour)/, '30 minutes')
    .match(
      /^(?:(?:set (?:a )?(?:sleep )?timer (?:for )?|(?:sleep )?timer |(?:stop|pause)(?: music)? in ))?(\d+) (minutes?|mins?|मिनट|hours?|घंटे)(?: (?:ka timer lagao|का टाइमर लगाओ|baad band kar dena|बाद बंद कर देना|baad band karo|बाद बंद करो|sleep timer|timer))?$/,
    );
  if (timer && !/^\d+ \S+$/.test(n)) {
    const minutes = Number(timer[1]) * (/^(hour|घंटे)/.test(timer[2]) ? 60 : 1);
    if (minutes >= 1 && minutes <= 180) return { type: 'timer', minutes } as const;
  }
  const sound=soundAction(q) ?? soundAction(n);
  if(sound)return sound;
  const volume = n.match(
    /^(?:(?:set|turn) (?:the )?)?(?:volume|awaz|awaaz|आवाज़|आवाज|वॉल्यूम) (?:to |thodi |thoda |थोड़ी |थोड़ा )?(\d{1,3}|up|down|kam|badha|कम|बढ़ा)(?: ?(?:percent|%|प्रतिशत))?(?: karo| kar do| do| करो| कर दो| दो)?$/,
  );
  if (volume && !(Number(volume[1]) > 100)) return { type: 'volume', value: volume[1] } as const;
  const toggle = q
    .replace(/^(?:turn|switch) (on|off) (.+)$/, '$2 $1')
    .match(
      /^(karaoke|कराओके|shuffle|auto ?queue|autoplay|ऑटो क्यू|spatial audio) (on|off|chalu|band|चालू|बंद)(?: karo| करो| kar do| कर दो)?$/,
    );
  if (toggle)
    return { type: 'toggle', feature: toggle[1], enabled: /^(on|chalu|चालू)$/.test(toggle[2]) } as const;
  if (/^(refresh (?:auto ?queue|recommendations)|new recommendations)$/.test(q))
    return { type: 'refresh' } as const;
  if (/^(mute|unmute)(?: music)?$/.test(q)) return { type: 'mute', enabled: q.startsWith('mute') } as const;
  if (/^(repeat (?:this song|one|all|off)|turn off repeat)$/.test(q))
    return { type: 'repeat', mode: q.includes('off') ? 'none' : q.endsWith('all') ? 'all' : 'one' } as const;
  if (
    /^(like (?:this|this song|it)|unlike (?:this|this song|it)|add (?:this|this song) to favou?rites)$/.test(
      q,
    )
  )
    return { type: 'like', enabled: !q.startsWith('unlike') } as const;
  if (/^(add (?:this|this song) to (?:a |my )?playlist)$/.test(q)) return { type: 'playlist' } as const;
  if (/^(?:play )?(?:my )?(?:favou?rites|liked songs)$/.test(q)) return { type: 'liked' } as const;
  if (
    /^(play more (?:by|from) (?:this|the same) (?:artist|singer)|same artist|is singer ke aur gaane(?: bajao)?|इस सिंगर के और गाने(?: बजाओ)?)$/.test(
      q,
    )
  )
    return { type: 'artist' } as const;
  const find = q.match(/^(?:search for|search|find) (.+)$/);
  if (find) return { type: 'find', term: find[1] } as const;
  if (/^(?:normal music pe aao|normal music|नॉर्मल म्यूजिक चलाओ)$/.test(q))
    return { type: 'toggle', feature: 'karaoke', enabled: false } as const;
  const era = q.match(
    /^(?:play )?(70s|80s|90s|2000s)(?: ke)? (romantic|sad|party)(?: songs| gaane)?(?: bajao)?$/,
  );
  if (era) return { type: 'mood', mood: era[1] + ' ' + era[2], refine: false } as const;
  const term = q
    .replace(/^(?:play |bajao |बजाओ )/, '')
    .replace(/ (?:sunao|bajao|chalao|laga do|सुनाओ|बजाओ|चलाओ|लगा दो)$/, '');
  if (term !== q || /^(?:kuch |कुछ |thode |थोड़े )/.test(q)) {
    const phrase = term
      .replace(/^(?:something |songs )for (?:a )?/, '')
      .replace(/^(?:thode |थोड़े )/, '')
      .replace(/^(?:for |mere liye )/, '');
    for (const [pattern, mood] of moods) {
      const match = phrase.match(pattern);
      if (
        match &&
        /^(?: (?:songs?|music|gaane|गाने|wala|wale|वाला|वाले|ke liye|के लिए|wali feeling))?$/.test(
          phrase.slice(match[0].length),
        )
      )
        return { type: 'mood', mood, refine: phrase !== term && /^(thode|थोड़े) /.test(term) } as const;
    }
  }
  return null;
}
