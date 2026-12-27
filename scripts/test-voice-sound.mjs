import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {outputFiles}=await build({stdin:{contents:`
export * from './src/services/assistant/routing';
export * from './src/services/assistant/sound';`,resolveDir:process.cwd()},bundle:true,write:false,format:'esm'});
const {directControl:parse,tune}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
for(const phrase of ['increase volume','turn it up','raise the volume','volume badhao','आवाज़ बढ़ाओ','आवाज बढ़ा दो','turn the volume up']){
  assert.deepEqual(parse(phrase),{type:'volume',value:'up'},phrase);
}
for(const phrase of ['volume down','awaz thodi kam karo','आवाज कम करो'])assert.equal(parse(phrase)?.value,'down',phrase);
for(const phrase of ['do not increase volume','play more bass','बेस मत बढ़ाओ','what is bass?'])assert(!parse(phrase),phrase);
for(const [phrase,expected] of [
 ['Reduced bass.',[-1,-1,0,0,0,0]],['increase the bass a bit',[1,1,0,0,0,0]],['boost the bass',[1,1,0,0,0,0]],['बेस बढ़ा दो',[1,1,0,0,0,0]],['reduce the mids',[0,0,-1,-1,0,0]],
 ['treble kam karo',[0,0,0,0,-1,-1]],['turn up the highs',[0,0,0,0,1,1]]]){
 const cmd=parse(phrase);assert.equal(cmd?.type,'tone',phrase);assert.deepEqual(tune(Array(6).fill(0),cmd),expected);
}
assert.deepEqual(tune([4,8,2,0,1,2],parse('more bass')),[4,8,2,0,1,2]);
assert.deepEqual(tune([4,8,2,0,1,2],parse('reset bass')),[0,0,2,0,1,2]);
console.log('Voice controls passed');
