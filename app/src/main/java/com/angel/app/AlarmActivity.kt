package com.angel.app

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.text.format.DateFormat
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import java.lang.ref.WeakReference
import java.util.Date

/** Full-screen "ringing" page shown over the lock screen when an alarm goes off. */
class AlarmActivity : ComponentActivity() {

    companion object {
        @Volatile
        private var current: WeakReference<AlarmActivity>? = null

        fun closeFor(id: String) {
            val a = current?.get() ?: return
            if (a.alarmId == id) a.runOnUiThread { a.finish() }
        }
    }

    private var alarmId: String = ""
    private val ink = Color.parseColor("#1C1A3A")
    private var wobble: ObjectAnimator? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        current = WeakReference(this)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        show(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        show(intent)
    }

    private fun show(i: Intent?) {
        val id = i?.getStringExtra("id")
        val r = id?.let { AlarmStore.get(this, it) }
        if (id == null || r == null) {
            finish()
            return
        }
        alarmId = id
        setContentView(build(r))
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun build(r: AlarmRec): View {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#FFD23F"))
            setPadding(dp(28), dp(56), dp(28), dp(48))
        }

        val bellBox = FrameLayout(this).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.WHITE)
                setStroke(dp(3), ink)
            }
            elevation = dp(2).toFloat()
        }
        bellBox.addView(
            ImageView(this).apply { setImageResource(R.drawable.ic_bell) },
            FrameLayout.LayoutParams(dp(64), dp(64), Gravity.CENTER),
        )
        root.addView(bellBox, LinearLayout.LayoutParams(dp(124), dp(124)).apply { bottomMargin = dp(22) })
        wobble = ObjectAnimator.ofFloat(bellBox, "rotation", 0f, -14f, 12f, -8f, 5f, 0f, 0f).apply {
            duration = 1100
            repeatCount = ValueAnimator.INFINITE
            start()
        }

        root.addView(label(DateFormat.getTimeFormat(this).format(Date()), 54f, bold = true))
        root.addView(label(r.title.ifBlank { "Angel alarm" }, 28f, bold = true), wrap(top = 10))
        if (r.body.isNotBlank()) root.addView(label(r.body, 17f, bold = false).apply { alpha = 0.85f }, wrap(top = 8))

        root.addView(button("Mark done", filled = true) {
            Alarms.done(this, alarmId)
            finish()
        }, full(top = 40))
        root.addView(button("Snooze 10 min", filled = false) {
            Alarms.snooze(this, alarmId)
            finish()
        }, full(top = 14))
        root.addView(label("Stop ringing", 16f, bold = true).apply {
            setPadding(dp(16), dp(14), dp(16), dp(14))
            isClickable = true
            isFocusable = true
            setOnClickListener {
                Alarms.stop(this@AlarmActivity, alarmId)
                finish()
            }
        }, wrap(top = 14))
        return root
    }

    private fun label(s: String, size: Float, bold: Boolean): TextView = TextView(this).apply {
        text = s
        textSize = size
        setTextColor(ink)
        gravity = Gravity.CENTER
        if (bold) typeface = Typeface.DEFAULT_BOLD
    }

    private fun button(caption: String, filled: Boolean, onClick: () -> Unit): TextView = TextView(this).apply {
        text = caption
        textSize = 19f
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        setTextColor(if (filled) Color.WHITE else ink)
        background = GradientDrawable().apply {
            cornerRadius = dp(20).toFloat()
            setColor(if (filled) ink else Color.WHITE)
            setStroke(dp(3), ink)
        }
        isClickable = true
        isFocusable = true
        setOnClickListener { onClick() }
    }

    private fun wrap(top: Int) = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT,
    ).apply { topMargin = dp(top) }

    private fun full(top: Int) = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(62)).apply {
        topMargin = dp(top)
    }

    override fun onDestroy() {
        wobble?.cancel()
        if (current?.get() === this) current = null
        super.onDestroy()
    }
}
