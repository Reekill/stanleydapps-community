import {test} from 'node:test'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {WebSocket} from 'ws'
import * as webpush from 'web-push'
import {gateway} from './server.mjs'
const sub=()=>({endpoint:'https://fcm.googleapis.com/fcm/send/'+randomUUID(),keys:{auth:randomBytes(16).toString('base64url'),p256dh:webpush.generateVAPIDKeys().publicKey}})
test('delivery, one-time authorization, private endpoints, expiry, reconnect and removal',{timeout:18000},async t=>{
 let now=Date.now(),gone=false
 const messages=[],tokens=[randomUUID(),randomUUID()],box='test@example.invalid'
 const send=async(s,data,options)=>{
   const req=webpush.generateRequestDetails(s,data,options)
   assert.equal(req.headers['Content-Encoding'],'aes128gcm')
   assert.ok(req.body.length && !req.body.includes('kind'))
   messages.push(JSON.parse(data))
   if(gone)throw {statusCode:410}
 }
 const g=gateway({tokens,box,wakeOptions:{env:{WAKE_SUBJECT:'mailto:test@example.invalid'},send,now:()=>now}})
 g.http.listen(0,'127.0.0.1')
 await once(g.http,'listening')
 const url='http://127.0.0.1:'+g.http.address().port+'/api/admin/phone/'
 const peers=[]
 t.after(()=>{for(const p of peers)p.terminate();g.close()})
 const device=randomUUID(),profile={device,edition:'stanleydapps-community',ru:true}
 const post=(op,body=profile,token=tokens[0])=>fetch(url+'wake/'+op,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body)})
 const ticket=async()=>(await (await post('pair')).json()).ticket
 const status=async(token)=>(await (await post('status',profile,token)).json()).paired
 const link=(ticket,subscription=sub())=>post('subscribe',{ticket,subscription},'none')
 assert.equal((await post('pair',profile,'bad')).status,403)
 assert.equal((await post('event',{kind:'mail'})).status,403)
 for(const file of ['','wake.js','sw.js','key'])assert.equal((await fetch(url+'wake/'+file)).status,200)
 const old=await ticket()
 now+=121000
 assert.equal((await link(old)).status,410)
 assert.equal((await link(await ticket(),{...sub(),endpoint:'https://127.0.0.1/private'})).status,400)
 const onceOnly=await ticket()
 assert.equal((await link(onceOnly)).status,201)
 assert.equal((await link(onceOnly)).status,410)
 assert.equal(await status(),true)
 assert.equal(await status(tokens[1]),false)
 g.ingest('uniq',{subject:'personal',text:'not for push'})
 g.ingest('uniq',{subject:'personal'})
 assert.equal(messages.length,1)
 assert.deepEqual(Object.keys(messages[0]).sort(),['created','edition','expires','kind','receipt','ru'])
 const connect=async(i,wake)=>{
    const p=new WebSocket(url.replace('http','ws')+'live',{headers:{authorization:'Bearer '+tokens[i]}})
    peers.push(p)
    const events=[]
    p.on('message',b=>events.push(JSON.parse(b)))
    p.next=async type=>{for(;;){const idx=events.findIndex(v=>v.type===type);if(idx!==-1)return events.splice(idx,1)[0];await once(p,'message')}}
    await once(p,'open')
    p.tell=v=>p.send(JSON.stringify(v))
    p.tell({type:'hello',name:'Lab',wake})
    return p
 }
 const a=await connect(1,randomUUID())
 const offline=(await a.next('peers')).peers[0]
 assert.ok(offline.name.includes('Push'))
 a.tell({type:'dial',target:offline.id})
 const ringing=await a.next('ringing')
 assert.equal(messages.at(-1).kind,'call')
 const b=await connect(0,device)
 assert.equal((await b.next('incoming')).id,ringing.id)
 b.tell({type:'answer',id:ringing.id})
 await a.next('active')
 b.tell({type:'hangup',id:ringing.id})
 await a.next('ended')
 g.ingest('online',{})
 assert.equal(messages.length,2)
 b.terminate()
 await once(b,'close')
 await new Promise(r=>setTimeout(r,80))
 gone=true
 g.ingest('expired',{})
 assert.equal(await status(),false)
 await link(await ticket())
 await post('remove')
 assert.equal(await status(),false)
 await link(await ticket())
 now+=31*86400000
 assert.equal(await status(),false)
})
