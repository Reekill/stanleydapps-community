const $=id=>document.getElementById(id)
const ru=navigator.language.startsWith('ru')
const l=(r,e)=>ru?r:e
document.documentElement.lang=ru?'ru':'en'
const ticket=location.hash.slice(1)
const app=new URL(location.href).searchParams.get('open')
history.replaceState(null,'',location.pathname)
const info=text=>$('status').textContent=text
const supported=window.isSecureContext&&'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window
const valid=/^[A-Za-z0-9_-]{43}$/.test(ticket)
$('title').textContent=l('Звонки и сообщения','Calls and messages')
$('link').textContent=l('Разрешить уведомления','Allow notifications')
$('off').textContent=l('Отключить обе редакции в браузере','Disable both editions in this browser')
$('hint').textContent=l('Подписка продлевается автоматически, пока действует доступ. В уведомлениях нет номеров и текста писем.','Alerts renew automatically while access is valid. Alerts exclude phone numbers and message text.')
if(app==='community'||app==='console'){
 $('open').hidden=false
 $('open').href='sda-'+app+'://wake'
 $('open').textContent='StanleyDApps'+(app==='community'?' Community':'')+' ↗'
 info(l('Откройте приложение для ответа. Если звонок завершён, проверьте историю.','Open the app to answer. Check recent calls if the caller has disconnected.'))
}else if(!supported)info(l('Откройте ссылку в браузере с поддержкой Web Push по HTTPS.','Open the HTTPS link in a browser with Web Push support.'))
else if(valid){
 $('link').hidden=false
 info(l('Нажимайте только если вы сами начали подключение в приложении. Этот браузер будет получать уведомления, даже если окно клиента закрыто.','Continue only if you started pairing in the app. This browser will receive notifications when the client is closed.'))
}else info(l('Начните подключение в настройках связи приложения.','Start pairing in the app’s communication settings.'))
const existing=async()=>{const r=await navigator.serviceWorker.getRegistration(location.href);if(r?.scope===new URL('./',location.href).href)return r.pushManager.getSubscription()}
async function refresh(){
 const subscription=await existing()
 if(!subscription)return
 if(!valid)$('off').hidden=false
 const reg=await navigator.serviceWorker.getRegistration(location.href)
 await reg.update()
 reg.active?.postMessage('ready')
}
if(supported)refresh().catch(()=>{})
$('link').onclick=async()=>{
 $('link').disabled=true
 try{
  if(await Notification.requestPermission()!=='granted')throw Error()
  const key=await fetch('./key',{credentials:'omit'}).then(r=>r.json())
  await navigator.serviceWorker.register('./sw.js',{scope:'./'})
  const reg=await navigator.serviceWorker.ready
  if(reg.scope!==new URL('./',location.href).href)throw Error()
  const bytes=Uint8Array.from(atob(key.key.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))
  const subscription=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes})
  const response=await fetch('./subscribe',{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket,subscription})})
  if(!response.ok)throw Error()
  reg.active?.postMessage('ready')
  $('link').hidden=true
  $('off').hidden=false
  info(l('Готово. Можно закрыть вкладку и вернуться в приложение.','Linked. You can close this tab and return to the app.'))
 }catch{
  $('link').disabled=false
  info(l('Не удалось подключить. Проверьте разрешение браузера и запросите новую ссылку в клиенте.','Could not link. Check browser permissions and request a fresh link in the app.'))
 }
}
$('off').onclick=async()=>{
 const sub=await existing()
 if(sub && !await sub.unsubscribe())return
 $('off').hidden=true
 info(l('В этом браузере уведомления отключены.','Notifications are off in this browser.'))
}
