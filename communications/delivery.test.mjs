import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {delivery,lease} from './delivery.mjs'
import {makeWake} from './wake.mjs'

const day=86400000
function setup(t){
 const db=new DatabaseSync(':memory:')
 let time=1,revoked=false,online=false,err=null
 const sent=[]
 const opts={env:{WAKE_SUBJECT:'https://example.invalid/'},now:()=>time,
   allowed:key=>key==='owner'||(!revoked&&key==='linked'&&time<90*day),online:()=>online,
   send:async(_,body,opts)=>{sent.push([JSON.parse(body),opts]);if(err)throw err}}
 makeWake(db,opts).stop()
 const subscription={endpoint:'https://fcm.googleapis.com/fcm/send/fixture'}
 for(const [id,owner] of [['console','owner'],['community','linked']]){
   db.prepare('INSERT INTO wake_sub VALUES(?,?,?,?,?,?,?)').run(id,owner,id,'stanleydapps-'+id,1,JSON.stringify(subscription),time+lease)
 }
 let q=delivery(db,opts)
 q.capabilities(subscription)
 t.after(()=>{q.stop();db.close()})
 const rows=()=>db.prepare('SELECT * FROM wake_sub').all()
 return {db,get q(){return q},rows,sent,time:n=>time=n,advance:n=>time+=n,
   restart(){q.stop();q=delivery(db,opts)},revoke(){revoked=true},connect(){online=true},fail:e=>err=e}
}
test('idle subscriptions cross 30 and 60 days, independent 90-day grant still expires',t=>{
 const s=setup(t)
 for(let d=1;d<=100;d++){
   s.time(d*day);s.q.maintain()
   assert.equal(s.rows().length,d<90?2:1)
   assert.ok(s.rows().every(r=>r.expires>d*day+7*day))
   if(d===28||d===61)s.restart()
 }
})
test('expired links are never resurrected',t=>{
 const s=setup(t);s.time(31*day);s.q.maintain();assert.equal(s.rows().length,0)
})
test('cold launch, partial acknowledgements, restart, suppression and revocation',async t=>{
 const s=setup(t)
 await s.q.enqueue(s.rows(),'mail')
 assert.equal(s.sent.length,1)
 const [packet,options]=s.sent[0]
 assert.equal(options.urgency,'high')
 assert.equal(packet.events.length,2)
 const [a,b]=packet.events.map(r=>r.receipt)
 assert.notEqual(a,b)
 assert.equal(s.q.receipt(['invalid']),false)
 assert.ok(s.q.receipt([a]))
 s.restart();s.advance(3999);await s.q.flush();assert.equal(s.sent.length,1)
 s.advance(1);await s.q.flush()
 assert.deepEqual(s.sent[1][0].events.map(x=>x.receipt),[b])
 s.revoke();s.advance(11000);await s.q.flush();s.q.maintain()
 assert.equal(s.rows().length,1);assert.equal(s.sent.length,2)
 await s.q.enqueue(s.rows(),'sms');assert.equal(s.sent.length,3)
 s.q.receipt(s.sent[2][0].events.map(e=>e.receipt))
 s.advance(30000);await s.q.flush();assert.equal(s.sent.length,3)
})
test('no retry beyond ring deadline or after unlinking; no stale ack loses the next SMS',async t=>{
 const s=setup(t)
 await s.q.enqueue(s.rows(),'call')
 s.advance(25000);await s.q.flush()
 assert.equal(s.sent.length,1)
 await s.q.enqueue(s.rows(),'sms');await s.q.enqueue(s.rows(),'sms')
 s.q.receipt(s.sent[1][0].events.map(e=>e.receipt))
 s.advance(4500);await s.q.flush();assert.equal(s.sent.length,4)
 s.db.exec('DELETE FROM wake_sub')
 assert.equal(s.db.prepare('SELECT count(*) n FROM wake_pending').get().n,0)
 assert.equal(s.db.prepare('SELECT count(*) n FROM wake_ready').get().n,0)
})
test('transient failures respect Retry-After; provider revocation retires links',async t=>{
 const s=setup(t)
 s.fail({statusCode:429,headers:{'retry-after':'20'}});await s.q.enqueue(s.rows(),'mail')
 s.advance(5000);await s.q.flush();assert.equal(s.sent.length,1)
 s.fail({statusCode:410});s.advance(15000);await s.q.flush();assert.equal(s.rows().length,0)
})
test('old workers receive single events until the browser confirms support',async t=>{
 const s=setup(t);s.db.exec('DELETE FROM wake_ready')
 await s.q.enqueue(s.rows(),'sms');assert.equal(s.sent.length,2)
 assert.ok(s.sent.every(([p])=>p.kind==='sms'&&!p.events))
 s.advance(6000);await s.q.flush();assert.equal(s.sent.length,2)
})

test('new Android connection replays pending alerts and cannot confirm for another device',async t=>{
 const db=new DatabaseSync(':memory:')
 let now=1
 const shown=[]
 const opt={env:{WAKE_SUBJECT:'https://example.invalid/'},now:()=>now,
   allowed:owner=>owner==='linked',online:()=>false,send:async()=>{},nativeSend:row=>{shown.push(row);return true}}
 const service=makeWake(db,opt)
 service.stop()
 const q=delivery(db,opt)
 t.after(()=>{q.stop();db.close()})
 db.prepare('INSERT INTO wake_sub VALUES(?,?,?,?,?,?,?)').run('sub','linked','android-A','stanleydapps-community',1,'{}',now+lease)
 db.prepare('INSERT INTO wake_pending VALUES(?,?,?,?,?,?,?,?)').run('sub','mail','r'.repeat(32),now,now+3600000,now+60000,3,0)
 now+=37000
 q.resume('other','android-A');q.resume('linked','android-B')
 assert.equal(shown.length,0)
 q.resume('linked','android-A')
 assert.equal(shown.length,1)
 const count=()=>db.prepare('SELECT count(*) n FROM wake_pending').get().n
 q.confirm('linked','android-B',shown[0].receipt)
 q.confirm('other','android-A',shown[0].receipt)
 assert.equal(count(),1)
 q.confirm('linked','android-A',shown[0].receipt)
 assert.equal(count(),0)
})