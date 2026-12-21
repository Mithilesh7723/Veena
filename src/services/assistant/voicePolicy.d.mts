export function prepareSpeech(original:string):{text:string;hindi:boolean};
export function voiceOrder(original:string):string[];
export function voiceBody(provider:string,original:string):Record<string,unknown>;
