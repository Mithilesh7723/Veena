import {build} from 'esbuild';
import assert from 'node:assert/strict';
const bundle=await build({entryPoints:['src/components/AssistantButton.tsx'],bundle:true,write:false,format:'esm',jsx:'automatic',
  plugins:[{name:'tap',setup(b){
    b.onResolve({filter:/^(react(\/jsx-runtime)?|@capacitor\/core|\.\/assistant\.css)$/},()=>({path:'ui',namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:`
      export const useRef=current=>({current}),jsx=(_,props)=>props,Capacitor={getPlatform:()=>'android'};
    `}));
  }}]});
const {default:Button}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
let opens=0;
globalThis.window={dispatchEvent:e=>{assert.equal(e.type,'veena-assistant');opens++;}};
globalThis.CustomEvent=class{constructor(type){this.type=type;}};
const e={pointerType:'touch',pointerId:1,isPrimary:true,clientX:20,clientY:20,detail:1,
  currentTarget:{getBoundingClientRect:()=>({left:0,top:0,width:44,height:44})}};
for(const player of [true,false]){
  opens=0;
  const b=Button({player});
  b.onPointerDown(e);b.onPointerUp(e);assert.equal(opens,1);
  b.onClick(e);assert.equal(opens,1);
  b.onPointerDown(e);b.onPointerMove({...e,clientX:50});b.onPointerUp(e);b.onClick(e);assert.equal(opens,1);
  b.onPointerDown(e);b.onPointerCancel();b.onPointerUp(e);assert.equal(opens,1);
  b.onClick({...e,detail:0});assert.equal(opens,2);
  b.onPointerDown(e);b.onPointerUp(e);assert.equal(opens,3);
}
console.log('Halo touch, duplicate click, drag, cancel, keyboard and repeat tap passed');
