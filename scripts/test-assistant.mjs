import assert from 'node:assert/strict';
import {build} from 'esbuild';
const bundle=await build({entryPoints:['src/services/assistantCommand.ts'],bundle:true,format:'esm',write:false});
const {assistantCommand:parse}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
for(const [command,type] of Object.entries({
  'Hey Veena, next song':'next','Hello Veena pause':'pause','stop':'pause','resume':'resume','gaana rok do':'pause',
  'अगला गाना बजाओ':'next','पिछला गाना':'previous','आवाज कम करो':'volume','volume 40 percent':'volume',
  'Play On Repeat':'repeatList','kuch achha sunao':'suggest','कुछ अच्छा सुनाओ':'suggest',
  'play something romantic':'search','तुम ही हो बजाओ':'search','Arijit Singh ke gaane bajao':'search'
}))assert.equal(parse(command)?.type,type,command);
assert.equal(parse('hello there'),null);
assert.equal(parse('Play Tum Hi Ho').term,'tum hi ho');
console.log('17 assistant checks passed');
