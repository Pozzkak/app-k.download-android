package com.pozzkak.kdownload

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.URLEncoder

class MainActivity : AppCompatActivity() {

    private val uiScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var server: LocalApiServer? = null
    private lateinit var webView: WebView
    private lateinit var splashOverlay: LinearLayout
    private lateinit var statusLabel: TextView
    private var pendingSharedUrl: String? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        pendingSharedUrl = extractSharedUrl(intent)
        requestRuntimePermissions()

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#09090B"))
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#09090B"))
            visibility = View.INVISIBLE
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = true
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            }
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    splashOverlay.visibility = View.GONE
                    visibility = View.VISIBLE
                }
            }
            setDownloadListener { _, _, _, _, _ ->
                Toast.makeText(
                    this@MainActivity,
                    "Saved to Downloads/K-Download/",
                    Toast.LENGTH_LONG
                ).show()
            }
        }

        splashOverlay = buildSplashOverlay()
        root.addView(webView, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ))
        root.addView(splashOverlay, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ))

        setContentView(root)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    finish()
                }
            }
        })

        bootApp()
    }

    private fun buildSplashOverlay(): LinearLayout {
        val density = resources.displayMetrics.density
        val logoSize = (96 * density).toInt()
        val pad = (24 * density).toInt()

        val logo = ImageView(this).apply {
            setImageResource(R.drawable.app_logo)
            layoutParams = LinearLayout.LayoutParams(logoSize, logoSize).apply {
                bottomMargin = (20 * density).toInt()
            }
        }

        val title = TextView(this).apply {
            text = "K-Download"
            textSize = 24f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
        }

        statusLabel = TextView(this).apply {
            text = "Starting on-device download engine..."
            textSize = 13f
            setTextColor(Color.parseColor("#A1A1AA"))
            gravity = Gravity.CENTER
            setPadding(0, (8 * density).toInt(), 0, (20 * density).toInt())
        }

        val spinner = ProgressBar(this).apply {
            isIndeterminate = true
        }

        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#09090B"))
            setPadding(pad, pad, pad, pad)
            addView(logo)
            addView(title)
            addView(statusLabel)
            addView(spinner)
        }
    }

    private fun bootApp() {
        uiScope.launch {
            val initResult = KDownloadApp.engineReady.await()
            if (initResult.isFailure) {
                statusLabel.text = "Engine init error: ${initResult.exceptionOrNull()?.message}"
                Toast.makeText(
                    this@MainActivity,
                    "Failed to initialize yt-dlp engine: ${initResult.exceptionOrNull()?.message}",
                    Toast.LENGTH_LONG
                ).show()
                return@launch
            }

            val port = withContext(Dispatchers.IO) {
                val srv = LocalApiServer(applicationContext, 0)
                srv.start()
                server = srv
                srv.listeningPort
            }

            val baseUrl = "http://127.0.0.1:$port/"
            val finalUrl = pendingSharedUrl?.let { shared ->
                "$baseUrl?url=${URLEncoder.encode(shared, "UTF-8")}"
            } ?: baseUrl
            webView.loadUrl(finalUrl)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val shared = extractSharedUrl(intent) ?: return
        val port = server?.listeningPort ?: return
        val encoded = URLEncoder.encode(shared, "UTF-8")
        webView.loadUrl("http://127.0.0.1:$port/?url=$encoded")
    }

    private fun extractSharedUrl(intent: Intent?): String? {
        if (intent?.action != Intent.ACTION_SEND) return null
        val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return null
        val match = Regex("https?://\\S+").find(text)
        return match?.value
    }

    private fun requestRuntimePermissions() {
        val perms = mutableListOf<String>()
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                != PackageManager.PERMISSION_GRANTED
            ) {
                perms.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                perms.add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
        if (perms.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, perms.toTypedArray(), 1001)
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        uiScope.cancel()
        server?.stop()
        server = null
    }
}
