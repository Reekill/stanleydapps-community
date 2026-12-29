package com.stanleydapps.community

import android.graphics.Bitmap
import android.webkit.*
import android.view.ViewGroup

// Keep all
// navigation, local protocol and IPC callbacks on that same instance.
internal class RecoveryClient(
    private val original: WebViewClient,
    private val lost: (WebView) -> Unit
) : WebViewClient() {
    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) =
        original.shouldInterceptRequest(view, request)
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
        original.shouldOverrideUrlLoading(view, request)
    override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) =
        original.onPageStarted(view, url, favicon)
    override fun onPageFinished(view: WebView, url: String) =
        original.onPageFinished(view, url)
    override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) =
        original.doUpdateVisitedHistory(view, url, isReload)
    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) =
        original.onReceivedError(view, request, error)
    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        lost(view)
        return true
    }
}

// Install during attachment, after Wry sets its navigation client but before
// the renderer can deliver the first load callbacks to the next UI turn.
internal fun MainActivity.protectRenderer(view: WebView) {
    fun install() {
        if (isFinishing || isDestroyed || view.webViewClient is RecoveryClient) return
        view.webViewClient = RecoveryClient(view.webViewClient) { damaged ->
            (damaged.parent as? ViewGroup)?.removeView(damaged)
            damaged.destroy()
            if (!isDestroyed && !isFinishing) {
                // Never reuse the dead WebView or replay the last request.
                startActivity(android.content.Intent(this, RendererRecoveryActivity::class.java))
                finish()
            }
        }
    }
    if (view.isAttachedToWindow) install()
    else view.addOnAttachStateChangeListener(object : android.view.View.OnAttachStateChangeListener {
        override fun onViewAttachedToWindow(v: android.view.View) {
            v.removeOnAttachStateChangeListener(this)
            install()
        }
        override fun onViewDetachedFromWindow(v: android.view.View) = Unit
    })
}

// This private, native-only activity can outlive Wry's process teardown.
// It owns the retry counter. No credentials or pending operations are passed.
class RendererRecoveryActivity : android.app.Activity() {
    private var attempted = false
    private var auto = false
    private val retry = Runnable { reopen() }

    private fun reopen() {
        if (attempted || isFinishing || isDestroyed) return
        attempted = true
        startActivity(android.content.Intent(this, MainActivity::class.java).apply {
            addFlags(android.content.Intent.FLAG_ACTIVITY_CLEAR_TOP)
        })
        finish()
    }

    override fun onCreate(state: android.os.Bundle?) {
        super.onCreate(state)
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        val prefs = getSharedPreferences("rendererRecovery", MODE_PRIVATE)
        val now = android.os.SystemClock.elapsedRealtime()
        val previous = prefs.getLong("last", -1L)
        auto = state == null && (previous < 0 || now < previous || now - previous > 90000L)
        if (!prefs.edit().putLong("last", now).commit()) auto = false
        val ru = resources.configuration.locales[0].language == "ru"
        fun t(a:String,b:String) = if (ru) a else b
        val column = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.VERTICAL
            gravity = android.view.Gravity.CENTER
            setBackgroundColor(0xff081727.toInt())
            val pad = (28 * resources.displayMetrics.density).toInt()
            setPadding(pad,pad,pad,pad)
        }
        fun label(message: String, size: Float) {
            column.addView(android.widget.TextView(this).apply {
                text = message
                textSize = size
                gravity = android.view.Gravity.CENTER
                setTextColor(0xffeff6ff.toInt())
                setPadding(0,16,0,24)
            })
        }
        label(getString(applicationInfo.labelRes), 24f)
        if (auto) {
            column.addView(android.widget.ProgressBar(this))
            label(t("Восстанавливаем приложение…","Recovering the app…"), 18f)
        } else {
            label(t("Окно снова закрылось. Обновите Android System WebView и Chrome. Перед повтором операции проверьте последние изменения.",
                "The window stopped again. Update Android System WebView and Chrome. Check your last changes before repeating an operation."),17f)
            column.addView(android.widget.Button(this).apply {
                text=t("Открыть заново","Reopen")
                setOnClickListener { reopen() }
            })
            column.addView(android.widget.Button(this).apply {
                text=t("Закрыть","Close")
                setOnClickListener { finishAndRemoveTask() }
            })
        }
        setContentView(column)
    }
    override fun onResume() {
        super.onResume()
        if (auto) window.decorView.postDelayed(retry, 1600L)
    }
    override fun onPause() {
        window.decorView.removeCallbacks(retry)
        super.onPause()
    }
}
