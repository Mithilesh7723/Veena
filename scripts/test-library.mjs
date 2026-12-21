import {build} from 'esbuild';
const output=await build({entryPoints:['scripts/test-library-device.ts'],bundle:true,format:'esm',write:false});
const tests=await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].contents).toString('base64'));
console.log(await tests.run(),'assistant library checks passed');
