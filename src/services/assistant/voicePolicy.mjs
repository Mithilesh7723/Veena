// Only the spoken copy is normalized. Preserve catalog and display text verbatim.
const names={
  'veena':'वीणा','kishore kumar':'किशोर कुमार','kishor kumar':'किशोर कुमार',
  'arijit singh':'अरिजीत सिंह','shreya ghoshal':'श्रेया घोषाल','kumar sanu':'कुमार सानू',
  'udit narayan':'उदित नारायण','alka yagnik':'अलका याग्निक','lata mangeshkar':'लता मंगेशकर',
  'tum hi ho':'तुम ही हो','dheere dheere':'धीरे धीरे','mera dil bhi kitna pagal hai':'मेरा दिल भी कितना पागल है'
};
const hindiWords={
  mera:'मेरा',meri:'मेरी',mere:'मेरे',thoda:'थोड़ा',thodi:'थोड़ी',bahut:'बहुत',bajao:'बजाओ',chalao:'चलाओ',
  sunao:'सुनाओ',suniye:'सुनिए',sunna:'सुनना',aapki:'आपकी',aapko:'आपको',pasand:'पसंद',
  theek:'ठीक',achha:'अच्छा',achhe:'अच्छे',sukoon:'सुकून',zaroor:'ज़रूर',gaano:'गानों',baatein:'बातें',
  aap:'आप',aapke:'आपके',aapka:'आपका',aaj:'आज',abhi:'अभी',
  chaliye:'चलिए',sunte:'सुनते',sunenge:'सुनेंगे',gaane:'गाने',gaana:'गाना',
  geet:'गीत',dil:'दिल',dheere:'धीरे',phir:'फिर',kuch:'कुछ',kya:'क्या',accha:'अच्छा',
  rahi:'रही',hain:'हैं',hai:'है',liye:'लिए',bhi:'भी',shuru:'शुरू',kijiye:'कीजिए',
  zindagi:'ज़िंदगी',pyaar:'प्यार',pyar:'प्यार',sangeet:'संगीत',ghazal:'ग़ज़ल',sitar:'सितार'
};
const pattern=new RegExp('\\b('+Object.keys(names).join('|')+')\\b','gi');
export function prepareSpeech(original){
  const words=original.toLowerCase().match(/[a-z]+/g)??[];
  const hindi=/[\u0900-\u097f]/.test(original)||words.filter(w=>Object.hasOwn(hindiWords,w)).length>=2;
  let text=original.normalize('NFC').replace(/\s+/g,' ').trim();
  if(hindi){
    text=text.replace(/\bke (?=gaane|geet|gane|gaano)/gi,'के ').replace(pattern,name=>names[name.toLowerCase()])
      .replace(/\b[a-z]+\b/gi,w=>Object.hasOwn(hindiWords,w.toLowerCase())?hindiWords[w.toLowerCase()]:w)
      .replace(/^(चलिए|ज़रूर|बिल्कुल|ठीक है) +/u,'$1, ');
  }
  return {text:Array.from(text).slice(0,350).join(''),hindi};
}

export function voiceOrder(text){
  return prepareSpeech(text).hindi?['sarvam','elevenlabs']:['elevenlabs','sarvam'];
}
export function voiceBody(provider,original){
  const {hindi,text}=prepareSpeech(original);
  const indian=provider==='sarvam';
  return indian?{text,language_code:hindi?'hi-IN':'en-IN',model:'bulbul:v4-flash',
    pace:0.85,speaker:hindi?'simran_enhi_customer':'simran_en_customer',speech_sample_rate:24000,output_audio_codec:'wav'}:
    {text,voice_settings:{speed:0.85,stability:0.52,similarity_boost:0.75},model_id:'eleven_turbo_v2_5',language_code:hindi?'hi':'en'};

}
