const $=s=>document.querySelector(s)
const menu=$('#menu'), toggle=$('#hamburger'), dialog=$('dialog'), video=$('dialog video')
function setMenu(open){
 menu.classList.toggle('open',open)
 toggle.setAttribute('aria-expanded',open)
}
toggle.onclick=()=>setMenu(!menu.classList.contains('open'))
document.addEventListener('click',e=>{if(!toggle.contains(e.target))setMenu(false)})
document.addEventListener('keydown',e=>{if(e.key==='Escape')setMenu(false)})
$('.film').onclick=()=>{
 if(!video.poster)video.poster=video.dataset.poster
 dialog.showModal()
 video.play().catch(()=>{})
}
dialog.onclick=e=>{if(e.target===dialog||e.target.closest('button'))dialog.close()}
dialog.onclose=()=>video.pause()
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
const choices=document.querySelectorAll('.choices button')
const records=$('.preview video')
const preview=$('.preview img')
// Native lazy loading can fetch both screens on the first mobile viewport.
function loadScreen(img){
 if(!img.dataset.src)return
 img.src=img.dataset.src
 delete img.dataset.src
}
const screens=document.querySelectorAll('img[data-src]')
if('IntersectionObserver' in window){
 const observer=new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting){
   loadScreen(entry.target)
   observer.unobserve(entry.target)
  }
 },{rootMargin:'260px 0px'})
 screens.forEach(img=>observer.observe(img))
}else screens.forEach(loadScreen)
let turn=0
for(const button of choices)button.onclick=async()=>{
 if(button.getAttribute("aria-pressed")==="true"){turn++;return}
 const id=++turn
 const img=new Image()
 img.src=button.dataset.file
 await img.decode()
 if(id!==turn)return
 for(const other of choices)other.setAttribute('aria-pressed',button===other)
 const device=preview.parentNode
 const stage=device.parentNode
 stage.querySelectorAll('.ghost').forEach(node=>node.remove())
 device.getAnimations().forEach(animation=>animation.cancel())
 const motion={duration:490,easing:'cubic-bezier(.18,.76,.22,1)'}
 if(!reduced.matches){
  const ghost=device.cloneNode(true)
  ghost.setAttribute('aria-hidden','true')
  ghost.querySelector('video').remove()
  ghost.classList.add('ghost')
  stage.append(ghost)
  ghost.animate([{opacity:1,transform:'none'},{opacity:0,transform:'scale(.965)'}],{...motion,duration:300,fill:'forwards'}).onfinish=()=>ghost.remove()
 }
 stage.dataset.screen=button.dataset.img
 delete preview.dataset.src
 preview.src=img.src
 preview.alt=button.dataset.alt
 records.pause()
 records.hidden=true
 if(button.dataset.img==='vinyl'&&!reduced.matches){
  records.currentTime=0
  records.play().then(()=>{if(id===turn)records.hidden=false}).catch(()=>{})
 }
 preview.parentNode.classList.toggle('wide',button.dataset.img==='dock')
 if(!reduced.matches)device.animate([{opacity:0,transform:'scale(.965)'},{opacity:1,transform:'none'}],motion)
 if(innerWidth<=760&&preview.parentNode.parentNode.getBoundingClientRect().top < -60)preview.parentNode.parentNode.scrollIntoView({block:'center'})
}
const phrases=['Play something for a night drive.','Kishore Kumar ke gaane chalao.','Play my favourite songs.','Open Dock Mode.','दस सेकंड पीछे करो।']
let index=0
$('.next').onclick=()=>$('.prompt').textContent=phrases[++index%phrases.length]
// Draw the fine strands once per layout.
const canvas=$('canvas'),ctx=canvas.getContext('2d')
function strings(){
 const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(devicePixelRatio,2),mobile=w<=760
 if(!w||!h||canvas.dataset.size===w+'x'+h+'@'+dpr)return
 canvas.dataset.size=w+'x'+h+'@'+dpr
 canvas.width=w*dpr;canvas.height=h*dpr;
 const grad=ctx.createLinearGradient(0,0,w,0)
 for(const [stop,color] of [[0,'#ba7748'],[.14,'#ffbc76'],[.34,'#8b491f'],[.56,'#ffd69c'],[.75,'#d57933'],[.93,'#ffd092'],[1,'#bb652c']])grad.addColorStop(stop,color)
 ctx.setTransform(dpr,0,0,dpr,0,0)
 ctx.strokeStyle=grad
 const wave=(x,s)=>mobile ? .73+.12*Math.sin(6*x+s*1.7)+s*.063: .89-.50*x+.105*Math.sin(10*x-1.55+s*1.38)+.096*s*Math.cos(8*x+1)+.137*(1-x)
 for(let i=0;i<124;i++){
  const s=i/123
  ctx.beginPath()
  for(let j=0;j<=400;j++){const x=j/400;ctx.lineTo(x*w,wave(x,s)*h)}
  ctx.lineWidth=i%19===0?1.15:.58
  ctx.globalAlpha=i%19===0?.69:.075+.19*s**3
  ctx.stroke()
 }
 let seed=21
 const rand=()=> (seed=seed*16807%2147483647)/2147483647
 ctx.fillStyle='#ffd299'
 for(let i=0;i<1850;i++){
  let x=rand(),y=wave(x,rand())+(rand()-.5)*rand()*.36
  ctx.globalAlpha=.08+rand()**4*.64
  ctx.beginPath();ctx.arc(x*w,y*h,.18+rand()**4*1.03,0,Math.PI*2);ctx.fill()
 }
}
new ResizeObserver(strings).observe(canvas)

// Production HTML already includes the verified release. Refresh restored tabs.
async function refreshRelease(){
 try{
  const res=await fetch('/api/version',{cache:'no-store'})
  if(!res.ok)return
  const m=await res.json()
  if(!/^\d+\.\d+\.\d+$/.test(m.version)||!Number.isSafeInteger(m.size)||m.size<=0||!(/^[a-f0-9]{64}$/.test(m.sha256)))return
  $('#version').textContent='v'+m.version+' · Android 6.0+ · '+(m.size/1e6).toFixed(1)+' MB'
 }catch{/* Stable Netlify routes still work when the metadata request fails. */}
}
window.addEventListener('pageshow',event=>{if(event.persisted||!$('#version').dataset.release)refreshRelease()})

// Count visible production visits only. Tests, previews and private sessions
// without storage can still read the totals without creating a new visit.
async function showCounts(){
 const endpoint='https://veena-site-stats.veenaintel.workers.dev/stats'
 let id
 if(location.origin==='https://veena.horizonflare.in'&&!navigator.webdriver){
  try{
   const key='veena-site-session',now=Date.now()
   const last=JSON.parse(localStorage.getItem(key)||'null')
   const token=last?.id&&now>=last.at&&now-last.at<1800000?last.id:crypto.randomUUID()
   localStorage.setItem(key,JSON.stringify({id:token,at:now}))
   id=token
  }catch{}
 }
 try{
  const options={credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'}
  let response=await fetch(endpoint,id?{...options,method:'POST',body:id}:options)
  if(!response.ok&&id)response=await fetch(endpoint,options)
  if(!response.ok)return
  const stats=await response.json()
  for(const name of ['visits','downloads']){
   const value=stats[name],label=document.getElementById(name)
   if(!Number.isSafeInteger(value)||value<0)continue
   if(name==='visits'&&value<100){label.parentNode.hidden=true;continue}
   label.textContent=value.toLocaleString('en-IN')
   const noun=name==='visits'?'visit':'APK download'
   label.nextSibling.textContent=' '+noun+(value===1?'':'s')
   label.parentNode.hidden=false
  }
 }catch{/* The page remains usable without the counter. */}
}
function countWhenVisible(){
 if(document.visibilityState!=='visible')return
 document.removeEventListener('visibilitychange',countWhenVisible)
 showCounts()
}
window.addEventListener('pageshow',()=>{
 document.addEventListener('visibilitychange',countWhenVisible)
 countWhenVisible()
})
