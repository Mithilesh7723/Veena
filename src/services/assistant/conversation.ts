// Only the app can extend a session. The model cannot choose a microphone duration.
export function replyWindow(followUp:string|undefined, reply:string, action:boolean, clip:boolean, playlist:boolean){
  if(action||!reply.trim())return 0;
  if(clip)return 6000;
  if(playlist||followUp==='choice')return 8000;
  if(followUp==='done')return 0;
  return /[?？]$/.test(reply.trim())?8000:4000;
}
export const dismissConversation=(s:string)=>/^(?:(?:ok(?:ay)?|alright|achha|अच्छा)[, ]+)?(?:leave it|never mind|nevermind|cancel|dismiss|stop listening|that's all|that’s all|bye|goodbye|bas|bass|बस|बस करो|रहने दो|छोड़ो|छोड़ दो|rehne do|chh?odo)$/iu.test(s.trim().replace(/[.!?।]+$/,'').trim());
