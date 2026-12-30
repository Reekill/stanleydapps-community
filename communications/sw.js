const send=(path,data)=>fetch(new URL(path,self.registration.scope),{
 method:'POST',credentials:'omit',redirect:'error',headers:{'Content-Type':'application/json'},
 body:JSON.stringify(data),signal:AbortSignal.timeout(5000)
})
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()))
const announce=async()=>{
 const subscription=await self.registration.pushManager.getSubscription()
 if(subscription)await send('ready',{subscription}).catch(()=>{})
}
self.addEventListener('activate',e=>e.waitUntil(Promise.all([self.clients.claim(),announce()])))
self.addEventListener('message',e=>{if(e.data==='ready')e.waitUntil(announce())})
const labels={mail:['Новое письмо','New mail'],sms:['Новое SMS','New SMS'],call:['Входящий звонок','Incoming call'],missed:['Пропущенный звонок','Missed call']}
let showing=Promise.resolve()
async function show(events){
 const cache=await caches.open('sda-wake-receipts-v1').catch(()=>null)
 const ack=[]
 for(const v of events){
   if(!Object.hasOwn(labels,v.kind))continue
   const app=v.edition==='stanleydapps-community'?'community':'console'
   const kind=v.kind==='call'&&!v.receipt&&v.expires<=Date.now()?'missed':v.kind
   const tag=app+'-'+kind
   const key=new URL('./shown/'+app+'-'+v.kind+(v.test?'-test':''),self.registration.scope).href
   const last=await cache?.match(key).then(r=>r?.json()).catch(()=>null)
   if(!(last&&v.receipt&&(last.receipt===v.receipt||last.created>v.created))&&
      (kind==='missed'||!v.expires||v.expires>Date.now())){
     await self.registration.showNotification((v.test===true?'TEST · ':'')+'StanleyDApps'+(app==='community'?' Community':''),{
       body:labels[kind][v.ru?0:1],tag,renotify:true,data:{app}
     })
     if(v.receipt)await cache?.put(key,new Response(JSON.stringify({receipt:v.receipt,created:v.created}))).catch(()=>{})
   }
   if(v.receipt)ack.push(v.receipt)
 }
 return ack
}
self.addEventListener('push',event=>{
 const v=event.data.json()
 const shown=showing.then(()=>show(v.events||[v]))
 showing=shown.catch(()=>{})
 event.waitUntil(shown.then(ids=>ids.length?send('ack',{ids}).catch(()=>{}):undefined))
})
self.addEventListener('notificationclick',event=>{
 event.notification.close()
 const app=event.notification.data?.app==='community'?'community':'console'
 event.waitUntil(self.clients.openWindow(new URL('./?open='+app,self.registration.scope).href))
})
