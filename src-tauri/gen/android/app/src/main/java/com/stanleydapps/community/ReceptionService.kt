package com.stanleydapps.community

import android.app.*
import android.content.*
import android.content.pm.ServiceInfo
import android.os.*
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Base64
import app.tauri.annotation.InvokeArg
import app.tauri.plugin.Channel
import app.tauri.plugin.JSObject
import app.tauri.plugin.Invoke
import okhttp3.*
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.MediaType.Companion.toMediaType
import okio.ByteString
import okio.ByteString.Companion.decodeBase64
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// A paired device can be remembered without starting a background service.
object ReceptionKey {
    private const val KEY="standby_v1"
    private fun file(c:Context)=AtomicFile(File(c.noBackupFilesDir,"reception.bin"))
    private fun key(create:Boolean):SecretKey {
        val store=KeyStore.getInstance("AndroidKeyStore").apply{ load(null) }
        (store.getKey(KEY,null) as? SecretKey)?.let{return it}
        check(create)
        val maker=KeyGenerator.getInstance("AES","AndroidKeyStore")
        maker.init(KeyGenParameterSpec.Builder(KEY,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        return maker.generateKey()
    }
    fun write(c:Context,value:String){
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE,key(true))
        check(cipher.iv.size==12)
        val bytes=cipher.iv+cipher.doFinal(value.toByteArray())
        val f=file(c)
        val out=f.startWrite()
        try{out.write(bytes);f.finishWrite(out)}catch(e:Exception){f.failWrite(out);throw e}
    }
    fun read(c:Context):String?=runCatching{
        val bytes=file(c).readFully()
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE,key(false),GCMParameterSpec(128,bytes,0,12))
        String(cipher.doFinal(bytes,12,bytes.size-12))
    }.getOrNull()
    fun clear(c:Context){
        val previous=read(c)
        file(c).delete()
        if(previous==null)return
        runCatching{
            val v=JSONObject(previous)
            val device=v.optString("device")
            if(device.isBlank())return
            val origin=v.getString("origin")
            val req=Request.Builder().url(origin+"/api/admin/phone/wake/remove")
                .header("origin",origin).header(v.getString("header"),v.getString("credential"))
                .post(JSONObject().put("device",device).toString().toRequestBody("application/json".toMediaType())).build()
            OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
                .callTimeout(6,TimeUnit.SECONDS).build().newCall(req).enqueue(object:Callback{
                    override fun onResponse(call:Call,response:Response){response.close()}
                    override fun onFailure(call:Call,e:java.io.IOException){}
                })
        }
    }
}
@InvokeArg
class ReceptionArgs {
    lateinit var op:String
    var payload:String=""
    var events:Channel?=null
}
class ReceptionBridge(private val host:Activity){
    private var sendTo:Messenger?=null
    private var current:ResultReceiver?=null
    fun run(invoke:Invoke){
        try{
            val a=invoke.parseArgs(ReceptionArgs::class.java)
            val intent=Intent(host,ReceptionService::class.java)
            when(a.op){
                "browser" -> {
                    val uri=android.net.Uri.parse(a.payload)
                    check(uri.scheme=="https" && !uri.host.isNullOrEmpty() && uri.userInfo==null &&
                        uri.path=="/api/admin/phone/wake/" && uri.query==null)
                    host.startActivity(Intent(Intent.ACTION_VIEW,uri).addCategory(Intent.CATEGORY_BROWSABLE))
                }
                "remember" -> {
                    val cfg = JSONObject(a.payload)
                    check(cfg.optBoolean("manual") && !cfg.optBoolean("boot"))
                    check(cfg.getString("header") == "authorization" && cfg.getString("credential").startsWith("Bearer "))
                    ReceptionKey.write(host, a.payload)
                    check(ReceptionKey.read(host) == a.payload)
                }
                "stored" -> {
                    invoke.resolve(JSObject(ReceptionKey.read(host)?:"{}"));return
                }
                "stop" -> {
                    current=null
                    sendTo=null
                    ReceptionKey.clear(host)
                    host.stopService(intent)
                }
                "open" -> {
                    check(host.getSystemService(NotificationManager::class.java).areNotificationsEnabled())
                    val events=checkNotNull(a.events)
                    val receiver=object:ResultReceiver(Handler(Looper.getMainLooper())){
                        override fun onReceiveResult(code:Int,data:Bundle?){
                            if(current!==this||data==null)return
                            if(code==1)sendTo=data.getParcelable<Messenger>("pipe")
                            else data.getString("event")?.let{v->runCatching{events.send(JSObject(v))}}
                        }
                    }
                    sendTo=null
                    current=receiver
                    ReceptionKey.write(host,a.payload)
                    try{host.startForegroundService(intent.putExtra("return",receiver))}
                    catch(e:Exception){ReceptionKey.clear(host);throw e}
                }
                "signal" -> {
                    val m=Message.obtain().apply{data=Bundle().apply{putString("event",a.payload)}}
                    checkNotNull(sendTo).send(m)
                }
                else -> error("invalid")
            }
            invoke.resolve(JSObject())
        }catch(_:Exception){invoke.reject("Background reception unavailable")}
    }
}
// BOOT_COMPLETED is delivered after unlock, when the Keystore-backed profile is readable.
// Never open the microphone from a receiver.
class ResumeReception:BroadcastReceiver(){
    override fun onReceive(c:Context,intent:Intent){
        if(intent.action!=Intent.ACTION_BOOT_COMPLETED && intent.action!=Intent.ACTION_MY_PACKAGE_REPLACED)return
        val pending=goAsync()
        Thread{
            try{
                if(!c.getSystemService(NotificationManager::class.java).areNotificationsEnabled())return@Thread
                val cfg=JSONObject(ReceptionKey.read(c)?:return@Thread)
                val restart = cfg.optBoolean("boot") || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED
                if(restart && !cfg.optBoolean("manual") && !cfg.optString("credential").isNullOrBlank()){
                    c.startForegroundService(Intent(c,ReceptionService::class.java).setAction("restore"))
                }
            }catch(_:Exception){
                // OS restrictions can block startup. Keep the profile for manual resume.
            }finally{pending.finish()}
        }.start()
    }
}
class ReceptionService:Service(){
    private val main=Handler(Looper.getMainLooper())
    private val http=OkHttpClient.Builder().connectTimeout(12,TimeUnit.SECONDS)
        .readTimeout(30,TimeUnit.SECONDS).pingInterval(24,TimeUnit.SECONDS)
        .followRedirects(false).followSslRedirects(false).build()
    private val alerts by lazy{getSystemService(NotificationManager::class.java)}
    private var reply:ResultReceiver?=null
    private var ws:WebSocket?=null
    private var connected=""
    private var peers:String?=null
    private var incoming:JSONObject?=null
    private var callId=""
    private var source:JSONObject?=null
    private var retry=2L
    private var epoch=0
    private var ru=false
    private fun t(r:String,e:String)=if(ru)r else e
    private val pipe=Messenger(Handler(Looper.getMainLooper()){msg->
        runCatching{
            val raw=msg.data.getString("event")?:return@runCatching
            val event=JSONObject(raw)
            val s=ws?:return@runCatching
            when(event.optString("type")){
                "pcm"->if(s.queueSize()<16384&&callId.isNotEmpty()&&incoming==null)
                    event.getString("data").decodeBase64()?.let{if(it.size<=8192)s.send(it)}
                "hangup","answer"->if(event.optString("id")==callId){
                    alerts.cancel(9211);incoming=null;s.send(raw)
                }
                "dial"->if(event.optString("number").isEmpty()||event.optBoolean("confirm"))s.send(raw)
            }
        }
        true
    })
    private fun emit(v:String){reply?.send(2,Bundle().apply{putString("event",v)})}
    private fun tap()=PendingIntent.getActivity(this,9201,Intent(this,MainActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    private fun action(name:String,id:String="")=PendingIntent.getService(this,if(name=="stop")9202 else 9203,Intent(this,ReceptionService::class.java)
        .setAction(name).putExtra("id",id),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    private fun note(channel:String,title:String,icon:Int)=Notification.Builder(this,channel)
        .setSmallIcon(icon).setContentTitle(title).setContentIntent(tap()).setVisibility(Notification.VISIBILITY_PRIVATE)
    private fun ongoing()=note("receive",t("Приём звонков и почты","Call and mail reception"),android.R.drawable.stat_notify_sync_noanim)
        .setContentText(t("StanleyDApps · Работает в фоне","StanleyDApps · Running in background"))
        .setOngoing(true).setOnlyAlertOnce(true).addAction(0,t("Отключить","Stop"),action("stop")).build()
    private fun ring(v:JSONObject){
        val title=t("Входящий звонок","Incoming call")
        val n=note("ring",title,android.R.drawable.sym_call_incoming).setCategory(Notification.CATEGORY_CALL)
            .setTimeoutAfter(35000).setOngoing(true).setOnlyAlertOnce(true)
            .setContentText(t("Откройте StanleyDApps, чтобы ответить","Open StanleyDApps to answer"))
            .addAction(0,t("Отклонить","Decline"),action("decline",v.getString("id")))
            .addAction(0,t("Открыть","Open"),tap())
        alerts.notify(9211,n.build())
    }
    override fun onBind(intent:Intent?) : IBinder?=null
    override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int {
        if(intent?.action=="stop"){
            ReceptionKey.clear(this)
            emit("""{"type":"stopped"}""")
            stopSelf();return START_NOT_STICKY
        }
        if(intent?.action=="decline"){
            if(incoming!=null&&intent.getStringExtra("id")==callId){
                ws?.send(JSONObject().put("type","hangup").put("id",callId).toString())
                incoming=null;alerts.cancel(9211)
            }
            if(source==null)stopSelf()
            return START_NOT_STICKY
        }
        val saved=ReceptionKey.read(this)
        if(saved==null||!alerts.areNotificationsEnabled()){stopSelf();return START_NOT_STICKY}
        val config=JSONObject(saved)
        if(config.optBoolean("manual")){
            if(source==null)stopSelf()
            return START_NOT_STICKY
        }
        ru=config.optBoolean("ru")
        alerts.createNotificationChannel(NotificationChannel("receive",t("Работа в фоне","Background reception"),NotificationManager.IMPORTANCE_LOW))
        alerts.createNotificationChannel(NotificationChannel("ring",t("Входящие звонки","Incoming calls"),NotificationManager.IMPORTANCE_HIGH).apply{
            setSound(android.provider.Settings.System.DEFAULT_RINGTONE_URI,android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build())
            enableVibration(true)
        })
        alerts.createNotificationChannel(NotificationChannel("letters",t("Сообщения","Messages"),NotificationManager.IMPORTANCE_DEFAULT))
        if(Build.VERSION.SDK_INT>=34)startForeground(9210,ongoing(),ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        else startForeground(9210,ongoing())
        if(intent?.hasExtra("return")==true)reply=intent.getParcelableExtra<ResultReceiver>("return")
        reply?.send(1,Bundle().apply{putParcelable("pipe",pipe)})
        if(connected==saved){
            peers?.let{emit(it)}
            incoming?.let{emit(it.toString())}
            return START_STICKY
        }
        epoch++;ws?.cancel();ws=null;nativeNotices=false;peers=null;incoming=null;callId="";alerts.cancel(9211)
        source=config;connected=saved
        mailStamp=-1L;smsStamp=-1L;open(epoch);poll(epoch,false);poll(epoch,true)
        return START_STICKY
    }
    private fun request(path:String):Request{
        val config=source!!
        val origin=config.getString("origin")
        check(origin.startsWith("https://"))
        return Request.Builder().url(origin+"/api/admin/"+path).header("origin",origin)
            .header(config.getString("header"),config.getString("credential")).build()
    }
    private var nativeNotices=false
    // Acknowledge only after NotificationManager has accepted the notification.
    // This path never answers a call, starts a microphone or reads message text.
    private fun notice(socket:WebSocket,event:JSONObject){
        val receipt=event.optString("receipt")
        if(!receipt.matches(Regex("[a-zA-Z0-9_-]{32}")))return
        val test=event.optBoolean("test")
        val kind=event.optString("kind")
        val id=when(kind){"mail"->9212;"sms"->9214;"missed"->9213;"call"->if(test)9211 else return;else->return}
        val channel=if(kind=="call")"ring" else "letters"
        val slot=if(test)id+100 else id
        val seen=getSharedPreferences("noticeReceipts",MODE_PRIVATE)
        if(seen.getString(slot.toString(),null)!=receipt){
            if(event.optLong("expires")<=System.currentTimeMillis())return
            if(!alerts.areNotificationsEnabled()||alerts.getNotificationChannel(channel)?.importance==NotificationManager.IMPORTANCE_NONE)return
            val title=when(kind){
                "mail"->t("Новое письмо","New mail")
                "sms"->t("Новое SMS","New SMS")
                "call"->t("Входящий звонок","Incoming call")
                else->t("Пропущенный вызов","Missed call")
            }
            val icon=when(kind){
                "call"->android.R.drawable.sym_call_incoming
                "missed"->android.R.drawable.sym_call_missed
                "sms"->android.R.drawable.ic_dialog_email
                else->android.R.drawable.ic_dialog_email
            }
            val n=note(channel,(if(test)"TEST · " else "")+title,icon).setAutoCancel(true)
            if(test)n.setContentText(t("Проверка доставки в приложение","Native notification test")).setOnlyAlertOnce(true)
            if(kind=="call")n.setTimeoutAfter(24000)
            if(runCatching{alerts.notify(slot,n.build())}.isFailure)return
            seen.edit().putString(slot.toString(),receipt).apply()
        }
        socket.send(JSONObject().put("type","noticeAck").put("receipt",receipt).toString())
    }
    private fun open(gen:Int){
        if(gen!=epoch)return
        val installation=source?.optString("device")?:""
        ws=http.newWebSocket(request("phone/live"),object:WebSocketListener(){
            override fun onOpen(s:WebSocket,response:Response){
                s.send(JSONObject().put("type","hello").put("name","Android").put("wake",installation).put("noticeV",1).toString())
            }
            override fun onMessage(s:WebSocket,data:ByteString){
                if(data.size<=8192)main.post{if(s===ws&&callId.isNotEmpty())
                    emit(JSONObject().put("type","pcm").put("data",data.base64()).toString())}
            }
            override fun onMessage(s:WebSocket,text:String){
                if(text.length>65536)return
                val v=runCatching{JSONObject(text)}.getOrNull()?:return
                main.post{
                    if(s!==ws)return@post
                    when(v.optString("type")){
                        "notice"->{notice(s,v);return@post}
                        "peers"->{nativeNotices=v.optBoolean("nativeNotices");peers=text;retry=2;main.removeCallbacks(sms);main.postDelayed(sms,1500)}
                        "incoming"->{callId=v.optString("id");if(callId.isBlank())return@post;incoming=v;ring(v)}
                        "ringing"->{callId=v.optString("id")}
                        "active","connecting"->{incoming=null;alerts.cancel(9211)}
                        "ended","error"->{stopService(Intent(this@ReceptionService,ConversationService::class.java));incoming=null;callId="";alerts.cancel(9211)}
                        "alert"->alerts.notify(9213,note("letters",t("Пропущенный вызов","Missed call"),android.R.drawable.sym_call_missed).setAutoCancel(true).build())
                        "changed"->{main.removeCallbacks(sms);main.postDelayed(sms,1500)}
                        else ->return@post
                    }
                    emit(text)
                }
            }
            override fun onFailure(s:WebSocket,t:Throwable,response:Response?){lost(s)}
            override fun onClosed(s:WebSocket,code:Int,reason:String){lost(s)}
            override fun onClosing(s:WebSocket,code:Int,reason:String){s.close(1000,null);lost(s)}
        })
    }
    private fun lost(s:WebSocket){main.post{
        if(s!==ws)return@post
        ws=null;nativeNotices=false;incoming=null;callId="";peers=null;alerts.cancel(9211)
        stopService(Intent(this@ReceptionService,ConversationService::class.java));emit("""{"type":"offline"}""")
        val g=epoch;main.postDelayed({open(g)},retry*1000);retry=(retry*2).coerceAtMost(60)
    }}
    private val sms=Runnable{main.removeCallbacks(smsFallback);poll(epoch,true)}
    private val smsFallback=object:Runnable{override fun run(){poll(epoch,true)}}
    private var mailStamp=-1L
    private var smsStamp=-1L
    private fun poll(g:Int,isSms:Boolean){
        if(g!=epoch||source==null)return
        http.newCall(request(if(isSms)"phone/state?offset=100000" else "mail-center/list?folder=inbox")).enqueue(object:Callback{
            override fun onFailure(call:Call,e:java.io.IOException){done(null)}
            override fun onResponse(call:Call,response:Response){
                val data=runCatching{response.use{r->
                    if(!r.isSuccessful)return@use null
                    val src=r.body?.source()?:return@use null
                    if(src.request(3145729))return@use null
                    JSONObject(src.readUtf8()).optJSONArray(if(isSms)"messages" else "rows")
                }}.getOrNull()
                done(data)
            }
            fun done(rows:org.json.JSONArray?){main.post{
                if(g!=epoch)return@post
                val prev=if(isSms)smsStamp else mailStamp
                if(rows!=null){
                    var top=prev.coerceAtLeast(0)
                    var changed=false
                    for(i in 0 until rows.length()){
                        val r=rows.optJSONObject(i)?:continue
                        val ts=r.optLong("ts")
                        if(prev>=0&&ts>prev&&(if(isSms)r.optString("dir")=="in" else r.optInt("unread")==1||r.optBoolean("unread")))changed=true
                        top=maxOf(top,ts)
                    }
                    if(isSms)smsStamp=top else mailStamp=top
                    if(changed&&!nativeNotices){
                        val title=if(isSms)t("Новое SMS","New SMS") else t("Новое письмо","New mail")
                        alerts.notify(if(isSms)9214 else 9212,note("letters",title,android.R.drawable.ic_dialog_email).setAutoCancel(true).build())
                        emit(if(isSms)"""{"type":"changed"}""" else """{"type":"mailRefresh"}""")
                    }
                }
                if(isSms){
                    main.removeCallbacks(smsFallback)
                    main.postDelayed(smsFallback,if(rows==null)30000L else 120000L)
                } else main.postDelayed({poll(g,false)},if(rows==null)90000L else 45000L)
            }}
        })
    }
    override fun onDestroy(){
        epoch++;main.removeCallbacksAndMessages(null)
        ws?.cancel();ws=null;source=null;reply=null
        stopService(Intent(this,ConversationService::class.java));http.dispatcher.cancelAll()
        alerts.cancel(9211)
        super.onDestroy()
    }
}
