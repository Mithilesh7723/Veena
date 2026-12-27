export function reason(input:{text:string;context:string},generate:(body:unknown)=>Promise<unknown>):Promise<{reply:string;actions:string[];related?:boolean;followUp?:string}>;
