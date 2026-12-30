package com.stanleydapps.community

import android.app.Activity
import android.content.Intent
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class CommunityShareArgs { lateinit var text: String }

@InvokeArg
class UpdateArgs { lateinit var version: String }

@TauriPlugin
class CommunitySharePlugin(private val host: Activity) : Plugin(host) {
    private val reception by lazy { ReceptionBridge(host) }

    // The system grants read access only to the number the user selects.
    @Command
    fun pickPhone(invoke: Invoke) {
        try {
            val pick = Intent(Intent.ACTION_PICK, android.provider.ContactsContract.CommonDataKinds.Phone.CONTENT_URI)
            startActivityForResult(invoke, pick, "phoneResult")
        } catch (_: Exception) { invoke.reject("Phone picker unavailable") }
    }

    @app.tauri.annotation.ActivityCallback
    fun phoneResult(invoke: Invoke, result: androidx.activity.result.ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) {
            invoke.resolve(JSObject())
            return
        }
        try {
            val uri = requireNotNull(result.data?.data)
            require(uri.scheme == "content" && uri.authority == android.provider.ContactsContract.AUTHORITY)
            val phone = android.provider.ContactsContract.CommonDataKinds.Phone.NUMBER
            val normalized = android.provider.ContactsContract.CommonDataKinds.Phone.NORMALIZED_NUMBER
            val value = host.contentResolver.query(uri, arrayOf(phone, normalized), null, null, null)?.use {
                check(it.moveToFirst())
                val raw = it.getString(0).orEmpty()
                val e164 = it.getString(1).orEmpty()
                if (e164.matches(Regex("[+][1-9][0-9]{6,14}"))) e164 else raw
            }.orEmpty()
            require(value.length in 1..64 && value.matches(Regex("[+0-9() .-]+")))
            val number = value.filter { it.isDigit() || it == '+' }
            require(number.matches(Regex("[+]?[0-9]{1,15}")))
            invoke.resolve(JSObject().apply { put("number", number) })
        } catch (_: Exception) { invoke.reject("Cannot read this number") }
    }
    @Command
    fun reception(invoke: Invoke) { reception.run(invoke) }

    @Command
    fun beginConversation(invoke: Invoke) {
        try {
            if (host.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                invoke.reject("Microphone permission required")
                return
            }
            host.startForegroundService(android.content.Intent(host, ConversationService::class.java))
            invoke.resolve(app.tauri.plugin.JSObject())
        } catch (_: Exception) { invoke.reject("Could not start call service") }
    }

    @Command
    fun endConversation(invoke: Invoke) {
        host.stopService(android.content.Intent(host, ConversationService::class.java))
        invoke.resolve(app.tauri.plugin.JSObject())
    }

    @Command
    fun allowUpdate(invoke: Invoke) {
        try {
            val ready = host.packageManager.canRequestPackageInstalls()
            if (!ready) {
                host.startActivity(Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    android.net.Uri.parse("package:" + host.packageName)))
            }
            invoke.resolve(JSObject().apply { put("ready", ready) })
        } catch (_: Exception) { invoke.reject("permission") }
    }

    @Suppress("DEPRECATION")
    @Command
    fun installUpdate(invoke: Invoke) {
        val expected = invoke.parseArgs(UpdateArgs::class.java).version
        kotlin.concurrent.thread {
            try {
                val pm = host.packageManager
                val file = java.io.File(host.cacheDir, "verified-update.apk")
                require(file.isFile && pm.canRequestPackageInstalls())
                val modern = android.os.Build.VERSION.SDK_INT >= 28
                val flags = if (modern) android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES
                    else android.content.pm.PackageManager.GET_SIGNATURES
                val current = pm.getPackageInfo(host.packageName, flags)
                val next = requireNotNull(pm.getPackageArchiveInfo(file.path, flags))
                require(next.packageName == host.packageName && next.versionName == expected)
                fun certs(info: android.content.pm.PackageInfo) =
                    requireNotNull(if (android.os.Build.VERSION.SDK_INT >= 28)
                        info.signingInfo?.apkContentsSigners else info.signatures).toSet()
                val trusted = certs(current)
                require(trusted.isNotEmpty() && trusted == certs(next))
                require(if (android.os.Build.VERSION.SDK_INT >= 28)
                    next.longVersionCode > current.longVersionCode else next.versionCode > current.versionCode)
                val uri = androidx.core.content.FileProvider.getUriForFile(host, host.packageName + ".fileprovider", file)
                val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                host.startActivity(intent)
                invoke.resolve(JSObject().apply { put("ready", true) })
            } catch (_: Exception) { invoke.reject("install") }
        }
    }


    @Command
    fun backup(invoke:Invoke){
        if(android.os.Build.VERSION.SDK_INT<29){invoke.resolve(JSObject());return}
        val name=invoke.parseArgs(CommunityShareArgs::class.java).text
        kotlin.concurrent.thread {
            val resolver=host.contentResolver
            var pending:android.net.Uri?=null
            try{
                require(Regex("backup-[a-f0-9]{32}[.]sdab").matches(name))
                val src=java.io.File(host.cacheDir,name)
                require(src.length() in 58L..17825792L)
                src.inputStream().use { val magic=ByteArray(13);java.io.DataInputStream(it).readFully(magic);require(String(magic)=="SDA-BACKUP-1\n") }
                val stamp=java.text.SimpleDateFormat("yyyyMMdd-HHmmss",java.util.Locale.US).format(java.util.Date())
                val label="Workspace-"+stamp+"-"+name.substring(7,13)+".sdab"
                val values=android.content.ContentValues().apply{
                    put("_display_name",label)
                    put("mime_type","application/octet-stream")
                    put("is_pending",1)
                }
                val uri=checkNotNull(resolver.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI,values))
                pending=uri
                val copied=src.inputStream().use{input->checkNotNull(resolver.openOutputStream(uri,"w")).use{output->input.copyTo(output)}}
                require(copied==src.length() && copied>0L)
                values.clear()
                values.put("is_pending",0)
                check(resolver.update(uri,values,null,null)==1)
                pending=null
                invoke.resolve(JSObject().apply{put("name","Downloads/"+label)})
            }catch(e:Exception){
                pending?.let{runCatching{resolver.delete(it,null,null)}}
                invoke.reject("Failed to save encrypted copy")
            }
        }
    }
    @Command
    fun compose(invoke:Invoke){
        val kind=invoke.parseArgs(CommunityShareArgs::class.java).text
        host.runOnUiThread {
            try {
                val intent=when(kind){
                    "mail"->Intent(Intent.ACTION_SENDTO, android.net.Uri.parse("mailto:"))
                    "phone"->Intent(Intent.ACTION_DIAL)
                    else->error("Unsupported target")
                }
                host.startActivity(intent)
                invoke.resolve(JSObject())
            } catch(e:Exception){invoke.reject("App unavailable")}
        }
    }
    @Command
    fun share(invoke: Invoke) {
        val args = invoke.parseArgs(CommunityShareArgs::class.java)
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, args.text)
        }
        host.runOnUiThread {
            try {
                host.startActivity(Intent.createChooser(send, "Share with Stanley Assist"))
                invoke.resolve(JSObject())
            } catch (error: Exception) {
                invoke.reject("No share target is available.")
            }
        }
    }
}
