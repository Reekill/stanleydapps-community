package com.stanleydapps.community

import android.os.Bundle
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import android.view.View
import android.view.WindowManager
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    protectRenderer(webView)
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        webView.evaluateJavascript(
          "window.dispatchEvent(new Event('sda-back', { cancelable: true }))"
        ) { unhandled ->
          if (unhandled == "true" && !isFinishing && !isDestroyed) moveTaskToBack(true)
        }
      }
    })
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // Drop the cached installer once a newer build has successfully started.
    val cached = java.io.File(cacheDir, "verified-update.apk")
    if (cached.isFile) kotlin.concurrent.thread {
      runCatching {
        val archive = packageManager.getPackageArchiveInfo(cached.path, 0)
        if (archive != null && archive.packageName == packageName && archive.versionName == packageManager.getPackageInfo(packageName, 0).versionName) {
          cached.delete()
        }
      }
    }
    val root = findViewById<View>(android.R.id.content)
    root.setBackgroundColor(android.graphics.Color.parseColor("#051719"))
    androidx.core.view.WindowCompat.getInsetsController(window,root).apply {
      isAppearanceLightStatusBars=false
      isAppearanceLightNavigationBars=false
    }
    ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
      val system = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      val edge = insets.getInsets(system or WindowInsetsCompat.Type.ime())
      view.setPadding(edge.left, edge.top, edge.right, edge.bottom)
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(root)
  }
}
