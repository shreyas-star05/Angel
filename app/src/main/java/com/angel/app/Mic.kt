package com.angel.app

import android.Manifest
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Log
import android.view.WindowManager
import androidx.core.content.ContextCompat
import org.json.JSONObject

/**
 * Speech to text with the phone's own speech engine (the same kind as the Google keyboard mic).
 *
 * - On Android 13 and newer one long session is asked for, so a pause to think doesn't end it and no words
 *   are lost while it starts again. Engines that can't do that are simply started again after each pause.
 * - If an engine fails, the next way is tried: without the long session, offline only, then the other
 *   engines on the phone. Only when nothing is left does the page get an error.
 * - The screen stays on while listening, because Android silences the mic when it goes off.
 *
 * Every message carries the page's session number, so news from an old session can't touch a new one.
 * Call from the main thread.
 */
class Mic(private val act: MainActivity) {
    /** One way of listening: which engine, and what is asked of it. */
    private class Way(val name: String, val offline: Boolean, val long: Boolean, val make: () -> SpeechRecognizer)

    private val handler = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var ways: List<Way> = emptyList()
    private var way = 0
    private var wanted = false
    private var finished = true
    private var session = 0
    private var lang = "en-IN"
    private var partial = ""
    private var gotWords = false
    private var failures = 0
    private var quietEnds = 0
    private var loudest = -100f
    private var hinted = false
    private var lastProblem = 0
    private var lastLevelAt = 0L

    /** Answers from an engine that has since been replaced are ignored. */
    private var generation = 0

    /** Set by the automatic check in the test build only: a pretend speech engine. */
    var testEngine: ComponentName? = null

    val listening: Boolean get() = !finished

    fun available(): Boolean = try {
        SpeechRecognizer.isRecognitionAvailable(act)
    } catch (e: Exception) {
        false
    }

    private fun onDevice(): Boolean = try {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && SpeechRecognizer.isOnDeviceRecognitionAvailable(act)
    } catch (e: Exception) {
        false
    }

    private fun waysToListen(): List<Way> {
        val long = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
        val out = mutableListOf<Way>()
        fun engine(name: String, make: () -> SpeechRecognizer) {
            if (long) out += Way(name, offline = false, long = true, make = make)
            out += Way(name, offline = false, long = false, make = make)
            out += Way("$name, offline", offline = true, long = false, make = make)
        }
        val test = testEngine
        if (test != null) {
            engine("test") { SpeechRecognizer.createSpeechRecognizer(act, test) }
            return out
        }
        if (available()) engine("phone") { SpeechRecognizer.createSpeechRecognizer(act) }
        if (onDevice()) out += Way("on-device", offline = true, long = true) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) SpeechRecognizer.createOnDeviceSpeechRecognizer(act)
            else SpeechRecognizer.createSpeechRecognizer(act)
        }
        // Some phones point "the phone's engine" at one that only serves their own assistant. Google's is a safe second.
        val google = act.packageManager.queryIntentServices(Intent(android.speech.RecognitionService.SERVICE_INTERFACE), 0)
            .map { ComponentName(it.serviceInfo.packageName, it.serviceInfo.name) }
            .filter { it.packageName == "com.google.android.googlequicksearchbox" || it.packageName == "com.google.android.tts" }
        for (g in google) out += Way(g.packageName, offline = false, long = false) { SpeechRecognizer.createSpeechRecognizer(act, g) }
        return out
    }

    fun start(language: String, sessionId: Int) {
        if (!finished) {
            wanted = false
            finish(null)
        }
        session = sessionId
        lang = language.ifBlank { "en-IN" }
        if (ContextCompat.checkSelfPermission(act, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            act.askMic { granted ->
                if (granted) start(lang, sessionId) else {
                    send("error", "message" to "Microphone permission is off. Allow it in Settings > Apps > Angel > Permissions.")
                    state("stopped")
                }
            }
            return
        }
        ways = waysToListen()
        way = 0
        if (ways.isEmpty()) {
            send("error", "message" to "This phone has no speech engine. Use the mic on your keyboard instead.")
            state("stopped")
            return
        }
        wanted = true
        finished = false
        gotWords = false
        failures = 0
        quietEnds = 0
        loudest = -100f
        hinted = false
        lastProblem = 0
        partial = ""
        act.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        state("listening")
        connect()
    }

    fun stop() {
        if (finished) return
        wanted = false
        try {
            recognizer?.stopListening()
        } catch (e: Exception) {
            // already stopped
        }
        handler.postDelayed({ finish(null) }, 1500)
    }

    /** Makes the engine for the current way, moving on if it can't even be created. */
    private fun connect() {
        drop()
        while (way < ways.size) {
            val r = try {
                ways[way].make()
            } catch (e: Exception) {
                Log.w(TAG, "engine ${ways[way].name} unavailable: ${e.message}")
                null
            }
            if (r != null) {
                r.setRecognitionListener(listener(generation))
                recognizer = r
                listen()
                return
            }
            way++
        }
        finish(explain())
    }

    private fun drop() {
        generation++
        recognizer?.let { r ->
            try {
                r.cancel()
                r.destroy()
            } catch (e: Exception) {
                // already gone
            }
        }
        recognizer = null
    }

    private fun intent() = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        val w = ways[way]
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, act.packageName)
        if (w.offline) putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            // full stops, commas and capitals from the engine, where it can
            putExtra(RecognizerIntent.EXTRA_ENABLE_FORMATTING, RecognizerIntent.FORMATTING_OPTIMIZE_QUALITY)
            putExtra(RecognizerIntent.EXTRA_HIDE_PARTIAL_TRAILING_PUNCTUATION, true)
            if (w.long) {
                putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS)
                putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 20_000L)
            }
        }
    }

    private fun listen() {
        if (!wanted || finished) return
        try {
            recognizer?.startListening(intent())
        } catch (e: Exception) {
            Log.w(TAG, "startListening: ${e.message}")
            failed(SpeechRecognizer.ERROR_CLIENT)
        }
    }

    private fun give(text: String?) {
        val t = text?.trim().orEmpty()
        partial = ""
        if (t.isEmpty()) return
        words()
        send("piece", "text" to t)
    }

    /** Only words prove that an engine works. "Ready" doesn't: one without internet says that too, then fails. */
    private fun words() {
        gotWords = true
        failures = 0
        quietEnds = 0
    }

    private fun ended() {
        if (partial.isNotEmpty()) give(partial)
        if (wanted) handler.postDelayed({ listen() }, 60) else finish(null)
    }

    private fun finish(problem: String?) {
        if (finished) return
        finished = true
        Log.i(TAG, "listening ended${if (problem != null) ": $problem" else ""}")
        handler.removeCallbacksAndMessages(null)
        if (partial.isNotEmpty()) give(partial)
        drop()
        act.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (problem != null) send("error", "message" to problem)
        state("stopped")
    }

    private fun state(s: String) = send("state", "state" to s)

    private fun send(kind: String, vararg kv: Pair<String, Any>) {
        val o = JSONObject().put("kind", kind).put("session", session)
        for ((k, v) in kv) o.put(k, v)
        act.emit("speech", o.toString())
    }

    private fun failed(error: Int) {
        if (partial.isNotEmpty()) give(partial)
        if (!wanted) {
            finish(null)
            return
        }
        if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
            finish("Microphone permission is off. Allow it in Settings > Apps > Angel > Permissions.")
            return
        }
        if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
            quietEnds++
            if (!gotWords && quietEnds >= 2 && !hinted) {
                hinted = true
                send("hint", "message" to if (loudest > 4f) "I hear sound but no words. Check the language, or speak a little closer." else "I can't hear you yet. Speak closer to the phone's bottom edge.")
            }
            handler.postDelayed({ listen() }, 60)
            return
        }
        Log.w(TAG, "speech error $error with ${ways[way].name}, long ${ways[way].long}")
        lastProblem = error
        failures++
        val busy = error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY || error == 10 /* too many requests */ || error == 11 /* engine restarted */
        val network = error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT || error == SpeechRecognizer.ERROR_SERVER
        when {
            busy && failures < 4 -> handler.postDelayed({ if (wanted && !finished) connect() }, 500L)
            // one more try with the same way when it worked a moment ago
            gotWords && failures < 2 -> handler.postDelayed({ if (wanted && !finished) connect() }, 300L)
            else -> {
                val from = ways[way]
                way++
                // without internet, only an offline way can help
                if (network) while (way < ways.size && !ways[way].offline) way++
                // the long session isn't the trouble when the language is missing
                else if (error == 12 || error == 13) while (way < ways.size && ways[way].name == from.name) way++
                failures = 0
                if (way < ways.size) handler.postDelayed({ if (wanted && !finished) connect() }, 200L) else finish(explain())
            }
        }
    }

    private fun explain(): String {
        val saved = if (gotWords) " Your words so far are kept." else ""
        return when (lastProblem) {
            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER ->
                "Voice typing needs internet, or your phone's offline speech pack. Get it in Angel Settings > Voice.$saved"
            12, 13 -> "Your phone's speech engine doesn't have this language yet. Get it in Angel Settings > Voice, or pick another language.$saved"
            SpeechRecognizer.ERROR_AUDIO -> "The mic is being used by another app. Close it and try again.$saved"
            else -> "The speech engine on this phone stopped.$saved"
        }
    }

    private fun first(b: Bundle?) = b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()

    private fun listener(gen: Int) = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {}
        override fun onBeginningOfSpeech() {}

        override fun onRmsChanged(rmsdB: Float) {
            if (gen != generation) return
            loudest = maxOf(loudest, rmsdB)
            val now = SystemClock.uptimeMillis()
            if (now - lastLevelAt > 90) {
                lastLevelAt = now
                send("level", "level" to rmsdB.toDouble())
            }
        }

        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {}
        override fun onEvent(eventType: Int, params: Bundle?) {}

        override fun onPartialResults(partialResults: Bundle?) {
            if (gen != generation) return
            val t = first(partialResults)
            if (t.isBlank()) return // some engines send an empty one just before the final words
            partial = t
            words()
            send("partial", "text" to partial)
        }

        override fun onResults(results: Bundle?) {
            if (gen != generation) return
            val t = first(results)
            if (t.isNotBlank()) give(t)
            ended()
        }

        override fun onSegmentResults(segmentResults: Bundle) {
            if (gen != generation) return
            val t = first(segmentResults)
            give(t.ifBlank { partial })
        }

        override fun onEndOfSegmentedSession() {
            if (gen == generation) ended()
        }

        override fun onError(error: Int) {
            if (gen == generation) failed(error)
        }
    }

    private companion object {
        const val TAG = "Angel"
    }

    /** Asks the phone to download its offline speech pack for this language (Android 13+). */
    fun downloadPack(language: String): String {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return "On this phone, open Settings, search \"offline speech\" and download your language."
        }
        return try {
            if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(act)) {
                "This phone can't fetch it from here. Open Settings and search \"offline speech\"."
            } else {
                val r = SpeechRecognizer.createOnDeviceSpeechRecognizer(act)
                r.triggerModelDownload(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE, language))
                handler.postDelayed({
                    try {
                        r.destroy()
                    } catch (e: Exception) {
                        // already gone
                    }
                }, 8000)
                "Asked your phone to download the offline pack. It can take a few minutes on Wi-Fi."
            }
        } catch (e: Exception) {
            "Couldn't start the download. Open Settings and search \"offline speech\"."
        }
    }
}
