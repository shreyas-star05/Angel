package com.angel.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.Context
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.util.Base64
import android.util.Log
import android.view.HapticFeedbackConstants
import android.view.View
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.lang.ref.WeakReference
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Angel's screens are a web page (in assets/www) shown in a WebView. This activity hosts it and
 * gives the page what a browser can't: alarms that ring with the app closed, the phone's speech
 * recogniser, the camera and gallery, saving backup files, haptics and the back button.
 * The app has no internet permission; the page is served from inside the APK.
 */
class MainActivity : ComponentActivity() {

    companion object {
        private const val TAG = "Angel"
        private const val HOST = "appassets.androidplatform.net"

        @Volatile
        private var current: WeakReference<MainActivity>? = null

        @Volatile
        private var onScreen = false

        /** An alarm went off: if Angel is on screen, show the in-app ringing card too. */
        fun onAlarm(id: String) {
            val a = current?.get() ?: return
            if (onScreen) a.emit("alarm", JSONObject().put("id", id).toString())
        }

        /** Done / Snooze / Stop was pressed outside the app. */
        fun onAlarmHandled(id: String) {
            val a = current?.get() ?: return
            a.emit("alarmclear", JSONObject().put("id", id).toString())
            if (onScreen) a.emit("resume", "{}")
        }
    }

    private lateinit var root: FrameLayout
    private lateinit var web: WebView
    @Volatile
    private var pageReady = false
    private val mic by lazy { Mic(this) }
    private var launch = JSONObject()

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var cameraUri: Uri? = null
    private var micAnswer: ((Boolean) -> Unit)? = null
    @Volatile
    private var saveTmp: File? = null
    @Volatile
    private var saveName = "Angel backup.json"

    private val askMicLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        micAnswer?.invoke(ok)
        micAnswer = null
    }
    private val askNotifLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        emit("permissions", "{}")
    }
    private val pickImages = registerForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(30)) { uris ->
        deliverFiles(if (uris.isEmpty()) null else uris.toTypedArray())
    }
    private val pickDoc = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        deliverFiles(uri?.let { arrayOf(it) })
    }
    private val takePhoto = registerForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val u = cameraUri
        deliverFiles(if (ok && u != null) arrayOf(u) else null)
    }
    private val createDoc = registerForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        finishSaveTo(uri)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        current = WeakReference(this)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false

        root = FrameLayout(this)
        root.setBackgroundColor(startColor())
        web = WebView(this)
        root.addView(web, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        setContentView(root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            WindowInsetsCompat.CONSUMED
        }
        val light = !isNight()
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = light
            isAppearanceLightNavigationBars = light
        }

        setupWeb()
        readLaunch(intent)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (!pageReady) {
                    moveTaskToBack(true)
                    return
                }
                web.evaluateJavascript("(window.Angel&&window.Angel.back)?window.Angel.back():false") { r ->
                    if (r != "true") moveTaskToBack(true)
                }
            }
        })
        Alarms.ensureChannel(this)
        web.loadUrl("https://$HOST/index.html")
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWeb() {
        val loader = WebViewAssetLoader.Builder()
            .setDomain(HOST)
            .addPathHandler("/", AppAssets(this))
            .build()
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            setSupportMultipleWindows(false)
            textZoom = (resources.configuration.fontScale * 100).toInt().coerceIn(90, 125)
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
            WebSettingsCompat.setAlgorithmicDarkeningAllowed(web.settings, false)
        }
        web.overScrollMode = View.OVER_SCROLL_NEVER
        web.isVerticalScrollBarEnabled = false
        web.isHorizontalScrollBarEnabled = false
        web.setBackgroundColor(startColor())
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        web.addJavascriptInterface(Bridge(), "AngelNative")

        web.webViewClient = object : WebViewClientCompat() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.host == HOST) return false
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, request.url))
                } catch (e: Exception) {
                    Log.w(TAG, "no app for link", e)
                }
                return true
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams,
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = filePathCallback
                val accept = fileChooserParams.acceptTypes.joinToString(",").lowercase()
                val images = accept.contains("image")
                try {
                    when {
                        images && fileChooserParams.isCaptureEnabled -> {
                            val dir = File(cacheDir, "camera").apply { mkdirs() }
                            dir.listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 86_400_000L }?.forEach { it.delete() }
                            val f = File(dir, "photo_${System.currentTimeMillis()}.jpg")
                            val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.files", f)
                            cameraUri = uri
                            takePhoto.launch(uri)
                        }
                        images -> pickImages.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                        else -> pickDoc.launch(arrayOf("*/*"))
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "picker failed", e)
                    deliverFiles(null)
                }
                return true
            }

            override fun onConsoleMessage(consoleMessage: ConsoleMessage): Boolean {
                Log.d("AngelWeb", "${consoleMessage.messageLevel()} ${consoleMessage.message()} @${consoleMessage.sourceId()}:${consoleMessage.lineNumber()}")
                return true
            }
        }
    }

    private fun deliverFiles(uris: Array<Uri>?) {
        fileCallback?.onReceiveValue(uris)
        fileCallback = null
    }

    fun askMic(answer: (Boolean) -> Unit) {
        micAnswer = answer
        askMicLauncher.launch(Manifest.permission.RECORD_AUDIO)
    }

    /** Sends an event to the page: window.Angel.onNative(type, json). */
    fun emit(type: String, json: String) {
        if (!pageReady) return
        val js = "window.Angel&&window.Angel.onNative&&window.Angel.onNative(${JSONObject.quote(type)},${JSONObject.quote(json)})"
        runOnUiThread {
            try {
                web.evaluateJavascript(js, null)
            } catch (e: Exception) {
                Log.w(TAG, "emit failed", e)
            }
        }
    }

    private fun isNight(): Boolean =
        (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    private fun startColor(): Int = Color.parseColor(if (isNight()) "#1B1A49" else "#CBE5FF")

    private fun readLaunch(i: Intent?) {
        if (i == null) return
        i.getStringExtra("task")?.let { launch.put("task", it) }
        if (BuildConfig.DEBUG) {
            // Only the test build: sample data and screens for the automatic emulator check.
            if (i.getBooleanExtra("demo", false)) launch.put("demo", true)
            i.getStringExtra("screen")?.let { launch.put("screen", it) }
            i.getStringExtra("fake_speech")?.let {
                mic.testEngine = ComponentName(this, "com.angel.app.FakeSpeech")
                getSharedPreferences("fake", MODE_PRIVATE).edit().putString("scene", it).putInt("line", 0).commit()
            }
            val s = i.getIntExtra("test_alarm", 0)
            if (s > 0) Alarms.schedule(this, "test", System.currentTimeMillis() + s * 1000L, "Test alarm", "Ringing from the automatic check")
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        readLaunch(intent)
        if (pageReady && launch.length() > 0) {
            val o = launch
            launch = JSONObject()
            emit("open", o.toString())
        }
    }

    override fun onResume() {
        super.onResume()
        onScreen = true
        emit("resume", "{}")
    }

    override fun onPause() {
        emit("pause", "{}")
        onScreen = false
        super.onPause()
    }

    override fun onStop() {
        // Android gives an app it can't see silence instead of the mic, so listening on would only lose words
        if (mic.listening) mic.stop()
        super.onStop()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        web.settings.textZoom = (newConfig.fontScale * 100).toInt().coerceIn(90, 125)
        emit("theme", JSONObject().put("night", isNight()).toString())
    }

    override fun onDestroy() {
        if (current?.get() === this) current = null
        try {
            mic.stop()
            web.destroy()
        } catch (e: Exception) {
            Log.w(TAG, "cleanup", e)
        }
        super.onDestroy()
    }

    private fun <T> onMain(block: () -> T): T? {
        if (Looper.myLooper() == Looper.getMainLooper()) return block()
        val latch = CountDownLatch(1)
        var result: T? = null
        runOnUiThread {
            try {
                result = block()
            } finally {
                latch.countDown()
            }
        }
        latch.await(3, TimeUnit.SECONDS)
        return result
    }

    private fun alarmStatus(): String {
        val nm = getSystemService(NotificationManager::class.java)
        val full = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) nm.canUseFullScreenIntent() else true
        val pm = getSystemService(PowerManager::class.java)
        val unrestricted = pm.isIgnoringBatteryOptimizations(packageName)
        val brand = (Build.MANUFACTURER + " " + Build.BRAND).lowercase()
        val strict = listOf("xiaomi", "redmi", "poco", "oppo", "realme", "vivo", "iqoo", "oneplus", "huawei", "honor", "meizu", "asus", "tecno", "infinix")
            .any { brand.contains(it) }
        return JSONObject()
            .put("notifications", NotificationManagerCompat.from(this).areNotificationsEnabled())
            .put("exact", Alarms.canExact(this))
            .put("fullScreen", full)
            .put("battery", unrestricted || !strict)
            .put("brand", Build.MANUFACTURER)
            .toString()
    }

    private fun requestAlarmPermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            askNotifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            return
        }
        if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) {
            openSettingsFor("notifications")
            return
        }
        if (!Alarms.canExact(this)) openSettingsFor("exact")
    }

    @SuppressLint("BatteryLife")
    private fun openSettingsFor(which: String) {
        val pkg = Uri.parse("package:$packageName")
        val tries = mutableListOf<Intent>()
        when (which) {
            "notifications" -> tries += Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
            "exact" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) tries += Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, pkg)
            "fullscreen" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) tries += Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, pkg)
            "battery" -> {
                tries += Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkg)
                tries += Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
            }
        }
        tries += Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg)
        for (i in tries) {
            try {
                startActivity(i)
                return
            } catch (e: Exception) {
                Log.w(TAG, "settings screen not available: ${i.action}")
            }
        }
    }

    private fun finishSaveTo(uri: Uri?) {
        val f = saveTmp
        if (uri == null || f == null) {
            emit("saved", JSONObject().put("ok", false).put("message", "Backup not saved.").toString())
            return
        }
        Thread {
            val ok = try {
                contentResolver.openOutputStream(uri)?.use { out -> f.inputStream().use { it.copyTo(out) } } ?: throw IOException("no stream")
                true
            } catch (e: Exception) {
                Log.w(TAG, "backup write failed", e)
                false
            } finally {
                f.delete()
                saveTmp = null
            }
            emit("saved", JSONObject().put("ok", ok).put("message", if (ok) "Backup saved." else "Could not write the file.").toString())
        }.start()
    }

    /** Everything the page can call, as window.AngelNative.*. Runs on a background thread. */
    inner class Bridge {
        @JavascriptInterface
        fun ready(): String {
            pageReady = true
            val o = JSONObject()
                .put("inApp", true)
                .put("version", BuildConfig.VERSION_NAME)
                .put("sdk", Build.VERSION.SDK_INT)
                .put("night", isNight())
            val keys = launch.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                o.put(k, launch.get(k))
            }
            launch = JSONObject()
            return o.toString()
        }

        @JavascriptInterface
        fun haptic(kind: String) = runOnUiThread {
            val c = when (kind) {
                "confirm" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
                "reject" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
                else -> HapticFeedbackConstants.CLOCK_TICK
            }
            web.performHapticFeedback(c)
        }

        @JavascriptInterface
        fun setBars(color: String, lightBackground: Boolean) = runOnUiThread {
            try {
                root.setBackgroundColor(Color.parseColor(color))
                WindowCompat.getInsetsController(window, window.decorView).apply {
                    isAppearanceLightStatusBars = lightBackground
                    isAppearanceLightNavigationBars = lightBackground
                }
            } catch (e: Exception) {
                Log.w(TAG, "bad colour $color")
            }
        }

        @JavascriptInterface
        fun scheduleAlarm(id: String, at: Double, title: String, body: String): Boolean =
            Alarms.schedule(this@MainActivity, id, at.toLong(), title, body)

        @JavascriptInterface
        fun cancelAlarm(id: String) = Alarms.cancel(this@MainActivity, id)

        @JavascriptInterface
        fun dismissAlarm(id: String) = Alarms.cancel(this@MainActivity, id)

        @JavascriptInterface
        fun alarmStatus(): String = this@MainActivity.alarmStatus()

        @JavascriptInterface
        fun requestAlarmPermissions() = runOnUiThread { this@MainActivity.requestAlarmPermissions() }

        @JavascriptInterface
        fun openSettings(which: String) = runOnUiThread { openSettingsFor(which) }

        @JavascriptInterface
        fun takeActions(): String = AlarmStore.takeActions(this@MainActivity)

        @JavascriptInterface
        fun speechAvailable(): Boolean = mic.available()

        @JavascriptInterface
        fun startListening(lang: String, session: Int) = runOnUiThread { mic.start(lang, session) }

        @JavascriptInterface
        fun stopListening() = runOnUiThread { mic.stop() }

        @JavascriptInterface
        fun downloadVoicePack(lang: String): String = onMain { mic.downloadPack(lang) } ?: "Try again in a moment."

        @JavascriptInterface
        fun beginSave(name: String, mime: String) {
            saveName = name.ifBlank { "Angel backup.json" }
            val f = File(cacheDir, "save.tmp")
            f.delete()
            saveTmp = f
        }

        @JavascriptInterface
        fun appendSave(b64: String) {
            val f = saveTmp ?: return
            FileOutputStream(f, true).use { it.write(Base64.decode(b64, Base64.DEFAULT)) }
        }

        @JavascriptInterface
        fun finishSave() = runOnUiThread {
            try {
                createDoc.launch(saveName)
            } catch (e: Exception) {
                finishSaveTo(null)
            }
        }

        @JavascriptInterface
        fun exitApp() = runOnUiThread { moveTaskToBack(true) }
    }
}

/** Serves the page from assets/www with the right file types (needed for JavaScript modules). */
class AppAssets(private val ctx: Context) : WebViewAssetLoader.PathHandler {
    override fun handle(path: String): WebResourceResponse? {
        val clean = path.trimStart('/').ifEmpty { "index.html" }
        if (clean.contains("..")) return null
        return try {
            val input = ctx.assets.open("www/$clean")
            val mime = when (clean.substringAfterLast('.', "").lowercase()) {
                "html" -> "text/html"
                "js", "mjs" -> "text/javascript"
                "css" -> "text/css"
                "json" -> "application/json"
                "svg" -> "image/svg+xml"
                "png" -> "image/png"
                "jpg", "jpeg" -> "image/jpeg"
                "woff2" -> "font/woff2"
                else -> "application/octet-stream"
            }
            val text = mime.startsWith("text/") || mime == "application/json" || mime == "image/svg+xml"
            WebResourceResponse(mime, if (text) "utf-8" else null, input).apply {
                responseHeaders = mapOf("Cache-Control" to "no-cache")
            }
        } catch (e: IOException) {
            null
        }
    }
}
