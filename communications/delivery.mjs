import {randomBytes,createHash} from 'node:crypto'

const day=86400000
export const lease=30*day

// A single browser may serve both editions. All state is scoped to the existing
// grant. Never revive an expired grant or transfer pending alerts to a new link.
export function delivery(db,{now,send,vapid,allowed,online,nativeSend=()=>false}){
 db.exec(`
   CREATE TABLE IF NOT EXISTS wake_ready(id TEXT PRIMARY KEY);
   CREATE TABLE IF NOT EXISTS wake_pending(
     sub TEXT, kind TEXT, receipt TEXT UNIQUE, created INTEGER, until_ms INTEGER,
     due INTEGER, attempt INTEGER, test INTEGER, PRIMARY KEY(sub,kind));
   CREATE INDEX IF NOT EXISTS wake_due ON wake_pending(due);
   CREATE TRIGGER IF NOT EXISTS wake_unlink AFTER DELETE ON wake_sub BEGIN
     DELETE FROM wake_pending WHERE sub=OLD.id;
     DELETE FROM wake_ready WHERE id=OLD.id;
   END;
 `)
 const remove=db.prepare('DELETE FROM wake_sub WHERE id=? AND subscription=?')
 const done=db.prepare('DELETE FROM wake_pending WHERE receipt=?')
 const ready=db.prepare('INSERT OR IGNORE INTO wake_ready VALUES(?)')
 const maintain=()=>{
   for(const r of db.prepare('SELECT owner,id,subscription,expires FROM wake_sub').all()){
     if(!allowed(r.owner)||r.expires<=now()){remove.run(r.id,r.subscription);continue}
     // Renew within the last week even on quiet accounts. Never extend device access.
     if(r.expires<=now()+7*day)db.prepare('UPDATE wake_sub SET expires=? WHERE id=?').run(now()+lease,r.id)
   }
   db.prepare('DELETE FROM wake_pending WHERE until_ms<=?').run(now())
 }
 const capabilities=sub=>{
   for(const row of db.prepare('SELECT id FROM wake_sub WHERE subscription=?').all(JSON.stringify(sub)))ready.run(row.id)
 }
 const receipt=ids=>{
   if(!Array.isArray(ids)||ids.length>8||!ids.every(id=>typeof id==='string'&&/^[\w-]{32}$/.test(id)))return false
   for(const id of ids)done.run(id)
   return true
 }
 const claim=db.prepare('UPDATE wake_pending SET attempt=attempt+1,due=? WHERE receipt=? AND due<=?')
 const pending=db.prepare(`SELECT p.*,s.owner,s.device,s.subscription,s.edition,s.ru,r.id AS modern
   FROM wake_pending p JOIN wake_sub s ON s.id=p.sub LEFT JOIN wake_ready r ON r.id=s.id
   WHERE due<=? ORDER BY created`)
 const inflight=new Set()
 const confirm=(owner,device,id)=>{
   if(typeof id!=='string'||id.length!==32||!allowed(owner))return
   db.prepare('DELETE FROM wake_pending WHERE receipt=? AND sub IN (SELECT id FROM wake_sub WHERE owner=? AND device=?)').run(id,owner,device)
 }
 const resume=(owner,device)=>{
   if(!allowed(owner))return
   for(const row of pending.all(Number.MAX_SAFE_INTEGER)){
     if(row.device!==device||row.owner!==owner||row.until_ms<=now()||(!row.test&&row.kind==='call'))continue
     if(nativeSend(row))db.prepare('UPDATE wake_pending SET due=MAX(due,?) WHERE receipt=?').run(now()+3000,row.receipt)
   }
 }
 async function flush(){
   if(!db.isOpen)return
   const groups=new Map()
   for(const row of pending.all(now())){
     if(row.until_ms<=now()||!allowed(row.owner)||(!row.test&&row.kind==='call'&&online(row.device,row.owner))){
       done.run(row.receipt);continue
     }
     if(inflight.has(row.receipt))continue
     // Android gets first refusal. Missing native confirmation falls back to Web Push.
     if(row.attempt===0&&(row.kind!=='call'||row.test)&&nativeSend(row)){
       claim.run(now()+3000,row.receipt,now())
       continue
     }
     const key=row.modern?row.subscription+(row.kind==='call'?':ring':':alerts'):row.receipt
     if(!groups.has(key))groups.set(key,[])
     groups.get(key).push(row)
   }
   await Promise.allSettled([...groups.values()].map(deliver))
 }
 async function deliver(rows){
   const batch=[]
   for(const r of rows){
     const delays=r.kind==='call'?[3000,6000,10000]:[4000,7000,10000,15000,20000,25000,45000,90000,180000,300000]
     const next=delays[r.attempt]
     const due=next?Math.min(now()+next,r.until_ms):r.until_ms
     if(!claim.run(due,r.receipt,now()).changes)continue
     inflight.add(r.receipt)
     batch.push(r)
   }
   if(!batch.length)return
   const first=batch[0]
   const events=batch.map(r=>({kind:r.kind,edition:r.edition,ru:!!r.ru,created:r.created,expires:r.until_ms,receipt:r.receipt,...(r.test?{test:true}:{})}))
   const payload=first.modern?{events}:events[0]
   const ttl=Math.max(1,Math.ceil((Math.max(...events.map(e=>e.expires))-now())/1000))
   try{
     const result=await send(JSON.parse(first.subscription),JSON.stringify(payload),{
       TTL:ttl,urgency:'high',vapidDetails:vapid,timeout:5000,
       // A retry replaces only its own batch, never another pending type.
       topic:createHash('sha256').update(first.receipt).digest('base64url').slice(0,32)
     })
     if(!db.isOpen)return
     if(!first.modern)done.run(first.receipt)
     const status=result?.headers?.['x-wns-status']
     if(status==='dropped')console.warn('Browser provider dropped notification')
   }catch(e){
     if(!db.isOpen)return
     if([404,410].includes(e.statusCode)){
       for(const r of batch)remove.run(r.sub,r.subscription)
     }else{
       const seconds=Number(e.headers?.['retry-after'])
       if(Number.isFinite(seconds)&&seconds>0)for(const r of batch)
         db.prepare('UPDATE wake_pending SET due=MAX(due,?) WHERE receipt=?').run(now()+Math.min(seconds,3600)*1000,r.receipt)
       console.warn('Browser delivery failed',Number(e.statusCode)||0)
     }
   }finally{for(const r of batch)inflight.delete(r.receipt)}
 }
 const enqueue=(rows,kind,test=false)=>{
   const add=db.prepare('INSERT OR REPLACE INTO wake_pending VALUES(?,?,?,?,?,?,0,?)')
   const created=now()
   for(const row of rows)add.run(row.id,kind,randomBytes(24).toString('base64url'),created,created+(kind==='call'?25000:3600000),created,test?1:0)
   return flush()
 }
 let nextCheck=0
 const timer=setInterval(()=>{
   if(!db.isOpen){clearInterval(timer);return}
   try{
     if(nextCheck<=now()){maintain();nextCheck=now()+3600000}
     if(db.prepare('SELECT 1 FROM wake_pending WHERE due<=? LIMIT 1').get(now()))void flush().catch(()=>console.warn('Delivery queue unavailable'))
   }catch{console.warn('Delivery maintenance unavailable')}
 },1000)
 timer.unref()
 return {resume,confirm,maintain,capabilities,receipt,enqueue,flush,stop:()=>clearInterval(timer)}
}
