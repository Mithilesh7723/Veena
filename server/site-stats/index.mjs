import { DurableObject } from 'cloudflare:workers'

const origin = 'https://veena.horizonflare.in'
const minute = 60000
export class SiteStats extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.db = ctx.storage.sql
    this.db.exec('CREATE TABLE IF NOT EXISTS totals (id INTEGER PRIMARY KEY, visits INTEGER, downloads INTEGER, retry INTEGER)')
    this.db.exec('INSERT OR IGNORE INTO totals VALUES (1,0,NULL,0)')
    this.db.exec('CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, expires INTEGER)')
    this.db.exec('CREATE INDEX IF NOT EXISTS expiry ON sessions(expires)')
  }
  async clean() {
    this.db.exec('DELETE FROM sessions WHERE expires <= ?', Date.now())
    const next = this.db.exec('SELECT MIN(expires) AS expiry FROM sessions').one().expiry
    if (next) await this.ctx.storage.setAlarm(next)
  }
  async alarm() { await this.clean() }
  saveDownloads(total) {
    this.db.exec('UPDATE totals SET downloads=? WHERE id=1',total)
    return total
  }
  async stats(id) {
    const now = Date.now()
    if (id) {
      this.ctx.storage.transactionSync(()=>{
        this.db.exec('DELETE FROM sessions WHERE id=? AND expires<=?',id,now)
        const inserted = this.db.exec('INSERT OR IGNORE INTO sessions VALUES (?,?)',id,now+30*minute).rowsWritten
        if (inserted) this.db.exec('UPDATE totals SET visits=visits+1 WHERE id=1')
        else this.db.exec('UPDATE sessions SET expires=? WHERE id=?',now+30*minute,id)
      })
      if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(now+30*minute)
    }
    return this.db.exec('SELECT visits,downloads FROM totals').one()
  }
}

export default {
  async fetch(request,env) {
    const url = new URL(request.url)
    if (url.pathname === '/downloads' && request.method === 'PUT') {
      if (!env.SYNC_TOKEN || request.headers.get('Authorization') !== 'Bearer '+env.SYNC_TOKEN)
        return new Response(null,{status:403})
      const value=await request.text()
      if (!/^\d{1,14}$/.test(value)) return new Response(null,{status:400})
      return Response.json(await env.STATS.getByName('veena').saveDownloads(Number(value)))
    }
    if (url.pathname !== '/stats' || !['GET','POST'].includes(request.method)) return new Response(null,{status:404})
    const headers = {'Access-Control-Allow-Origin':origin,'Cache-Control':'no-store'}
    if (!(await env.BURST.limit({key:request.headers.get('CF-Connecting-IP')||'local'})).success)
      return new Response(null,{status:429,headers})
    let id = null
    if (request.method === 'POST') {
      if (request.headers.get('Origin') !== origin || request.headers.get('Sec-Fetch-Mode') !== 'cors' ||
          !/^text\/plain/i.test(request.headers.get('Content-Type')||'') ||
          Number(request.headers.get('Content-Length')) !== 36 ||
          /bot|crawl|spider|preview|headless|lighthouse|prerender/i.test(request.headers.get('User-Agent')||'')) {
        return new Response(null,{status:403,headers})
      }
      id = await request.text()
      if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))
        return new Response(null,{status:400,headers})
    }
    return Response.json(await env.STATS.getByName('veena').stats(id),{headers})
  }
}
