package com.angel.app

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionService
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Log

/** A pretend speech engine for the emulator check. It "hears" fixed lines in the way each scene describes. */
class FakeSpeech : RecognitionService() {
    private val h = Handler(Looper.getMainLooper())
    private var call: Callback? = null
    private var long = false
    private val lines = listOf("I went to", "the market today", "and bought mangoes", "remind me to call Mom tomorrow")

    private fun words(t: String) = Bundle().apply { putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION, arrayListOf(t)) }

    override fun onStartListening(i: Intent, c: Callback) {
        val notes = getSharedPreferences("fake", MODE_PRIVATE)
        val scene = notes.getString("scene", "").orEmpty()
        val line = notes.getInt("line", 0)
        val wantsLong = i.hasExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION)
        val offline = i.getBooleanExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, false)
        Log.i("FakeSpeech", "start scene=$scene long=$wantsLong offline=$offline line=$line lang=${i.getStringExtra(RecognizerIntent.EXTRA_LANGUAGE)}")
        call = c
        long = false
        c.readyForSpeech(Bundle())
        fun later(ms: Long, f: () -> Unit) = h.postDelayed({ if (call === c) f() }, ms)
        when (scene) {
            // one long session with pauses inside it
            "long" -> if (wantsLong && Build.VERSION.SDK_INT >= 33) {
                long = true
                lines.forEachIndexed { n, t ->
                    later(300L + n * 1200) { c.partialResults(words(t.substringBefore(' '))) }
                    later(900L + n * 1200) { c.segmentResults(words(t)) }
                }
            } else later(200) { c.error(SpeechRecognizer.ERROR_CLIENT) }
            // an engine that has never heard of long sessions: stops at every pause
            "short" -> if (line < lines.size) {
                val t = lines[line]
                notes.edit().putInt("line", line + 1).commit()
                later(200) { c.partialResults(words(t.substringBefore(' '))) }
                later(500) { c.partialResults(words("")) }
                later(600) { c.results(words(t)) }
            } else later(700) { c.error(SpeechRecognizer.ERROR_NO_MATCH) }
            // refuses the long session, works without it
            "refuse" -> if (wantsLong) later(200) { c.error(SpeechRecognizer.ERROR_CLIENT) } else later(500) { c.results(words("it works anyway")) }
            // no internet, but the offline pack is there
            "offline" -> if (!offline) later(300) { c.error(SpeechRecognizer.ERROR_NETWORK) } else later(500) { c.results(words("offline works")) }
            // no internet and no pack: says it's ready every time, then fails
            "dead" -> later(300) { c.error(SpeechRecognizer.ERROR_NETWORK) }
            // sound, never words
            "mumble" -> {
                later(100) { c.rmsChanged(8f) }
                later(400) { c.error(SpeechRecognizer.ERROR_NO_MATCH) }
            }
            // the last words only arrive after Done
            "late" -> later(300) { c.partialResults(words("these are my last")) }
        }
    }

    override fun onStopListening(c: Callback) {
        val scene = getSharedPreferences("fake", MODE_PRIVATE).getString("scene", "")
        call = null
        h.postDelayed({
            try {
                if (scene == "late") c.results(words("these are my last words"))
                else if (long && Build.VERSION.SDK_INT >= 33) c.endOfSegmentedSession()
                else c.error(SpeechRecognizer.ERROR_NO_MATCH)
            } catch (e: Exception) {
                Log.i("FakeSpeech", "already gone")
            }
        }, 400)
    }

    override fun onCancel(c: Callback) {
        call = null
    }
}
