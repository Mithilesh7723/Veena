import assert from 'node:assert/strict'
const url='http://localhost:8796/stats'
const read=async()=> (await fetch(url)).json()
const hit=(body,origin="https://veena.horizonflare.in",agent="Mozilla/5.0")=>fetch(url,{method:"POST",body,headers:{Origin:origin,"User-Agent":agent}})
const start=await read(), id=crypto.randomUUID()
assert.equal((await hit(id,'https://example.com')).status,403)
assert.equal((await hit(id,undefined,'Googlebot')).status,403)
assert.equal((await hit('a'.repeat(36))).status,400)
const results=await Promise.all(Array.from({length:8},()=>hit(id).then(r=>r.json())))
assert.ok(results.every(r=>r.visits===start.visits+1))
await hit(crypto.randomUUID())
assert.equal((await read()).visits,start.visits+2)
console.log(start,await read())
assert.equal((await fetch('http://localhost:8796/downloads',{method:'PUT',body:'20'})).status,403)
