import {delivery,lease} from './delivery.mjs'
// Web Push is opt-in. No sign-in credential, mailbox address or call details in payloads.
import * as webpush from 'web-push'
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto'
import {readFileSync} from 'node:fs'
const base='/api/admin/phone/wake/'
const hash=v=>createHash('sha256').update(v).digest()
const eq=(x,y)=>!!x && !!y && timingSafeEqual(hash(x),hash(y))
const validDevice=id=>typeof id==='string' && /^[a-zA-Z0-9_-]{16,64}$/.test(id)
function validate(s){
  const u=new URL(s.endpoint)
  const host=u.hostname
  if(u.protocol!=='https:'||u.port||u.username||u.password||u.hash||u.pathname.length<3||
    !(host==='fcm.googleapis.com'||host==='updates.push.services.mozilla.com'||
      host==='web.push.apple.com'||host.endsWith('.notify.windows.com')))throw Error()
  const key=(k,length)=>{
    if(typeof k!=='string'||!/^[A-Za-z0-9_-]+$/.test(k)||Buffer.from(k,'base64url').length!==length)throw Error()
    return k
  }
  return {endpoint:u.href,keys:{p256dh:key(s.keys.p256dh,65),auth:key(s.keys.auth,16)}}
}
const assets=new Map([['','text/html; charset=utf-8','wake.html'],['wake.js','text/javascript','wake.js'],['sw.js','text/javascript','sw.js']]
  .map(([route,mime,file])=>[route,[mime,readFileSync(new URL(file,import.meta.url))]]))
export function makeWake(db,{env=process.env,send=(...a)=>webpush.sendNotification(...a),nativePeers=()=>[],nativeSend=()=>false,online=()=>false,allowed=()=>true,now=Date.now}={}){
 const subject=env.WAKE_SUBJECT||''
 const active=/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[a-z0-9.-]+\/?)$/i.test(subject)
 const tickets=new Map()
 const cleanup=()=>{
   for(const [key,t] of tickets)if(t.expires<=now())tickets.delete(key)
   if(!active)return
   queue.maintain()
 }
 let vapid,queue
 if(active){
   db.exec('CREATE TABLE IF NOT EXISTS wake_keys(id INTEGER PRIMARY KEY,credentials TEXT NOT NULL); CREATE TABLE IF NOT EXISTS wake_sub(id TEXT PRIMARY KEY,owner TEXT,device TEXT,edition TEXT,ru INTEGER,subscription TEXT,expires INTEGER,UNIQUE(owner,device))')
   let key=db.prepare('SELECT credentials FROM wake_keys WHERE id=1').get()
   if(!key){
     const credentials=JSON.stringify(webpush.generateVAPIDKeys())
     db.prepare('INSERT INTO wake_keys VALUES(1,?)').run(credentials)
     key={credentials}
   }
   vapid={subject,...JSON.parse(key.credentials)}
   queue=delivery(db,{now,send,vapid,allowed,online,nativeSend})
   cleanup()
 }
 const clients=()=>{if(!active||!db.isOpen)return [];cleanup();return db.prepare('SELECT * FROM wake_sub').all()}
 const offline=()=>clients().filter(r=>!online(r.device,r.owner))
 const forget=(owner,device)=>{
    for(const [k,t] of tickets)if(t.owner===owner && t.device===device)tickets.delete(k)
    db.prepare('DELETE FROM wake_sub WHERE owner=? AND device=?').run(owner,device)
 }
 const dispatch=async(kind,target)=>{
   if(!['call','mail','sms','missed'].includes(kind))return
   if(!queue)return
   const rows=clients().filter(r=>!target||r.id===target)
   const direct=['mail','sms'].includes(kind)?nativePeers():[]
   const matches=(a,b)=>a.owner===b.owner&&a.device===b.device
   if(!target)for(const peer of direct){
     if(allowed(peer.owner)&&!rows.some(r=>matches(r,peer)))
       nativeSend({...peer,kind,receipt:randomBytes(24).toString('base64url'),until_ms:now()+3600000})
   }
   await queue.enqueue(rows.filter(r=>!online(r.device,r.owner)||direct.some(p=>matches(p,r))),kind)
 }
 const notify=(kind,target)=>{void dispatch(kind,target).catch(()=>console.warn('Browser delivery unavailable'))}
 const handle=async(req,res,authorize)=>{
   const action=new URL(req.url,'https://localhost').pathname.slice(base.length)
   const reply=(status,v={})=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(v))}
   try{
    if(!active)return reply(503)
    if(req.method==='GET'&&assets.has(action)){
      const [type,b]=assets.get(action)
      res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; worker-src 'self'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"})
      res.end(b);return
    }
    if(action==='key'&&req.method==='GET')return reply(200,{key:vapid.publicKey})
    if(req.method!=='POST'||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return reply(400)
    let length=0,parts=[]
    for await(const p of req){if((length+=p.length)>4096)return reply(413);parts.push(p)}
    const b=JSON.parse(Buffer.concat(parts))
    if(action==='ack')return reply(queue.receipt(b.ids)?200:400)
    if(action==='ready'){
       queue.capabilities(validate(b.subscription))
       return reply(200)
    }
    cleanup()
    if(action==='event'){
       if((env.WAKE_EVENT_TOKEN||'').length<32||!eq(req.headers.authorization,'Bearer '+env.WAKE_EVENT_TOKEN))return reply(403)
       if(!['mail','sms','call','missed'].includes(b.kind))return reply(400)
       notify(b.kind);return reply(202)
    }
    if(action==='subscribe'){
       if(typeof b.ticket!=='string')return reply(400)
       const t=tickets.get(b.ticket)
       if(!t||!allowed(t.owner))return reply(410)
       tickets.delete(b.ticket)
       const sub=validate(b.subscription)
       if(clients().length>=64)return reply(429)
       const id=hash(t.edition+'|'+sub.endpoint).toString('hex')
       db.exec('BEGIN IMMEDIATE')
       try{
         db.prepare('DELETE FROM wake_sub WHERE id=? OR (owner=? AND device=?)').run(id,t.owner,t.device)
         db.prepare('INSERT INTO wake_sub VALUES(?,?,?,?,?,?,?)').run(id,t.owner,t.device,t.edition,t.ru?1:0,JSON.stringify(sub),now()+lease)
         db.exec('COMMIT')
       }catch(e){db.exec('ROLLBACK');throw e}
       return reply(201,{paired:true})
    }
    if(!['pair','status','remove'].includes(action))return reply(404)
    const owner=await authorize()
    if(!owner||!allowed(owner))return reply(403)
    const device=b.device
    if(!validDevice(device))return reply(400)
    if(action==='pair'){
       if(!['stanleydapps-community','stanleydapps-console'].includes(b.edition))return reply(400)
       for(const [k,t] of tickets)if(t.owner===owner&&t.device===device)tickets.delete(k)
       if(tickets.size>=64)return reply(429)
       const ticket=randomBytes(32).toString('base64url')
       tickets.set(ticket,{owner,device,edition:b.edition,ru:b.ru===true,expires:now()+120000})
       return reply(200,{ticket})
    }
    if(action==='remove')forget(owner,device)
    return reply(200,{paired:!!db.prepare('SELECT 1 FROM wake_sub WHERE owner=? AND device=?').get(owner,device)})
   }catch{return reply(400)}
 }
 const cancelRing=()=>{
   if(active&&db.isOpen)db.prepare("DELETE FROM wake_pending WHERE kind=? AND test=0").run('call')
 }
 return {cancelRing,resume:queue?.resume,confirm:queue?.confirm,stop:()=>queue?.stop(),handles:req=>req.url.startsWith(base),handle,notify,dispatch,offline,active}
}
