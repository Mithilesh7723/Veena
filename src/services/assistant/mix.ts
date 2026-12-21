const values={
  style:['90s','romantic','sad','party','upbeat','workout','long drive','calm acoustic','retro','rainy day','sleep relaxing','devotional','bhajan','ghazal','qawwali','sufi','lofi','classical','jazz','instrumental','focus'],
  language:['hindi','english','punjabi','bhojpuri','haryanvi','tamil','telugu','marathi','malayalam','kannada','gujarati','bengali','urdu','odia','assamese','rajasthani'],
  era:['60s','70s','80s','90s','2000s','2010s','2020s'],
  mood:['romantic','sad','upbeat','calm','peaceful','melancholic','happy'],
  energy:['low','medium','high'],
  occasion:['long drive','workout','study','party','morning','night','rain','sleep'],
  familiarity:['favourite','discovery']
};
export type Mix={style:string;artist?:string;subject?:string}&Partial<Record<Exclude<keyof typeof values,'style'>,string>>;
export function parseMix(raw:string):Mix{
  if(raw.length>235)throw Error('Invalid mix');
  const [style,...parts]=raw.split('|');
  if(!values.style.includes(style))throw Error('Unknown style');
  const result:Mix={style};
  for(const item of parts){
    const [key,value,...more]=item.split('=');
    if(!value||more.length||Object.hasOwn(result,key))throw Error('Invalid attribute');
    if(key==='artist'||key==='subject'){
      if(!/^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .’'&-]{0,55}$/u.test(value))throw Error('Invalid artist or subject');
      result[key]=value;
    }else{
      if(!Object.hasOwn(values,key)||!values[key as keyof typeof values].includes(value))throw Error('Invalid choice');
      Object.assign(result,{[key]:value});
    }
  }
  return result;
}
