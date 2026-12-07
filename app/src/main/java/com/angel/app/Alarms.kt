package com.angel.app

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** One alarm for one task. [req] is a stable number Android uses to tell alarms apart. */
data class AlarmRec(
    val id: String,
    val req: Int,
    val at: Long,
    val title: String,
    val body: String,
    val fired: Boolean = false,
)

/**
 * Alarms live in device-protected storage, so they can be put back after a restart even
 * before the phone is unlocked. Only times and task titles are kept here.
 */
object AlarmStore {
    private val lock = Any()

    private fun dir(ctx: Context): File = ctx.createDeviceProtectedStorageContext().filesDir
    private fun file(ctx: Context) = File(dir(ctx), "alarms.json")
    private fun actionsFile(ctx: Context) = File(dir(ctx), "alarm-actions.json")

    private fun readAll(ctx: Context): LinkedHashMap<String, AlarmRec> {
        val out = LinkedHashMap<String, AlarmRec>()
        val f = file(ctx)
        if (!f.exists()) return out
        try {
            val arr = JSONArray(f.readText())
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                val r = AlarmRec(
                    id = o.getString("id"),
                    req = o.getInt("req"),
                    at = o.getLong("at"),
                    title = o.optString("title", ""),
                    body = o.optString("body", ""),
                    fired = o.optBoolean("fired", false),
                )
                out[r.id] = r
            }
        } catch (e: Exception) {
            Log.w("Angel", "alarm store unreadable", e)
        }
        return out
    }

    private fun writeAll(ctx: Context, m: Map<String, AlarmRec>) {
        val arr = JSONArray()
        for (r in m.values) {
            arr.put(
                JSONObject().put("id", r.id).put("req", r.req).put("at", r.at)
                    .put("title", r.title).put("body", r.body).put("fired", r.fired),
            )
        }
        atomicWrite(file(ctx), arr.toString())
    }

    fun all(ctx: Context): List<AlarmRec> = synchronized(lock) { readAll(ctx).values.toList() }

    fun get(ctx: Context, id: String): AlarmRec? = synchronized(lock) { readAll(ctx)[id] }

    fun put(ctx: Context, id: String, at: Long, title: String, body: String): AlarmRec = synchronized(lock) {
        val m = readAll(ctx)
        val req = m[id]?.req ?: ((m.values.maxOfOrNull { it.req } ?: 999) + 1)
        val r = AlarmRec(id, req, at, title, body, false)
        m[id] = r
        writeAll(ctx, m)
        r
    }

    fun update(ctx: Context, r: AlarmRec) = synchronized(lock) {
        val m = readAll(ctx)
        m[r.id] = r
        writeAll(ctx, m)
    }

    fun remove(ctx: Context, id: String): AlarmRec? = synchronized(lock) {
        val m = readAll(ctx)
        val r = m.remove(id)
        if (r != null) writeAll(ctx, m)
        r
    }

    /** Things done from the notification while the app was closed; the app picks them up later. */
    fun addAction(ctx: Context, type: String, id: String, until: Long = 0L) = synchronized(lock) {
        val f = actionsFile(ctx)
        val arr = try {
            if (f.exists()) JSONArray(f.readText()) else JSONArray()
        } catch (e: Exception) {
            JSONArray()
        }
        val o = JSONObject().put("type", type).put("id", id).put("at", System.currentTimeMillis())
        if (until > 0) o.put("until", until)
        arr.put(o)
        atomicWrite(f, arr.toString())
    }

    fun takeActions(ctx: Context): String = synchronized(lock) {
        val f = actionsFile(ctx)
        val s = try {
            if (f.exists()) f.readText() else "[]"
        } catch (e: Exception) {
            "[]"
        }
        f.delete()
        s
    }

    private fun atomicWrite(f: File, text: String) {
        f.parentFile?.mkdirs()
        val tmp = File(f.parentFile, f.name + ".tmp")
        tmp.writeText(text)
        if (!tmp.renameTo(f)) {
            f.delete()
            tmp.renameTo(f)
        }
    }
}

object Alarms {
    const val CHANNEL = "angel_alarms_v1"
    const val ACTION_FIRE = "com.angel.app.action.FIRE"
    const val ACTION_DONE = "com.angel.app.action.DONE"
    const val ACTION_SNOOZE = "com.angel.app.action.SNOOZE"
    const val ACTION_STOP = "com.angel.app.action.STOP"
    private const val SNOOZE_MS = 10 * 60_000L
    private const val TAG = "Angel"

    private val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

    private fun firePI(ctx: Context, r: AlarmRec): PendingIntent = PendingIntent.getBroadcast(
        ctx, r.req, Intent(ctx, AlarmReceiver::class.java).setAction(ACTION_FIRE).putExtra("id", r.id), FLAGS,
    )

    private fun actionPI(ctx: Context, r: AlarmRec, action: String): PendingIntent = PendingIntent.getBroadcast(
        ctx, r.req, Intent(ctx, ActionReceiver::class.java).setAction(action).putExtra("id", r.id), FLAGS,
    )

    private fun openPI(ctx: Context, r: AlarmRec): PendingIntent = PendingIntent.getActivity(
        ctx, r.req,
        Intent(ctx, MainActivity::class.java).putExtra("task", r.id).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        FLAGS,
    )

    private fun fullPI(ctx: Context, r: AlarmRec): PendingIntent = PendingIntent.getActivity(
        ctx, r.req,
        Intent(ctx, AlarmActivity::class.java).putExtra("id", r.id)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION),
        FLAGS,
    )

    fun canExact(ctx: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.S || ctx.getSystemService(AlarmManager::class.java).canScheduleExactAlarms()

    /** Returns false if Android only allowed an inexact alarm. */
    fun schedule(ctx: Context, id: String, at: Long, title: String, body: String): Boolean {
        val r = AlarmStore.put(ctx, id, at, title, body)
        NotificationManagerCompat.from(ctx).cancel(r.req)
        return arm(ctx, r)
    }

    private fun arm(ctx: Context, r: AlarmRec): Boolean {
        val am = ctx.getSystemService(AlarmManager::class.java)
        val pi = firePI(ctx, r)
        return try {
            if (canExact(ctx)) {
                // Alarm-clock alarms ring on time even in deep sleep and show the alarm icon.
                am.setAlarmClock(AlarmManager.AlarmClockInfo(r.at, openPI(ctx, r)), pi)
                true
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, r.at, pi)
                false
            }
        } catch (e: SecurityException) {
            Log.w(TAG, "exact alarm refused", e)
            try {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, r.at, pi)
            } catch (e2: Exception) {
                Log.w(TAG, "alarm refused", e2)
            }
            false
        }
    }

    fun cancel(ctx: Context, id: String) {
        val r = AlarmStore.remove(ctx, id) ?: return
        ctx.getSystemService(AlarmManager::class.java).cancel(firePI(ctx, r))
        NotificationManagerCompat.from(ctx).cancel(r.req)
        AlarmActivity.closeFor(id)
    }

    fun fire(ctx: Context, id: String) {
        val r = AlarmStore.get(ctx, id) ?: return
        if (r.fired) return
        AlarmStore.update(ctx, r.copy(fired = true))
        Log.i(TAG, "alarm ringing: $id")
        ring(ctx, r)
        MainActivity.onAlarm(id)
    }

    fun ensureChannel(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL) != null) return
        val ch = NotificationChannel(CHANNEL, ctx.getString(R.string.channel_alarms), NotificationManager.IMPORTANCE_HIGH)
        ch.description = ctx.getString(R.string.channel_alarms_desc)
        val sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        ch.setSound(
            sound,
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build(),
        )
        ch.enableVibration(true)
        ch.vibrationPattern = longArrayOf(0, 700, 500, 700, 500, 700)
        ch.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        ch.setBypassDnd(true)
        nm.createNotificationChannel(ch)
    }

    private fun ring(ctx: Context, r: AlarmRec) {
        ensureChannel(ctx)
        val text = r.body.ifBlank { "It's time for this task." }
        val n = NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_angel)
            .setColor(0xFFFFD23F.toInt())
            .setContentTitle(r.title.ifBlank { "Angel alarm" })
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(openPI(ctx, r))
            .setFullScreenIntent(fullPI(ctx, r), true)
            .setDeleteIntent(actionPI(ctx, r, ACTION_STOP))
            .addAction(0, "Done", actionPI(ctx, r, ACTION_DONE))
            .addAction(0, "Snooze 10 min", actionPI(ctx, r, ACTION_SNOOZE))
            .setAutoCancel(true)
            .setTimeoutAfter(10 * 60_000L)
            .build()
        // Keep the sound going until the alarm is handled (or 10 minutes pass).
        n.flags = n.flags or Notification.FLAG_INSISTENT
        try {
            NotificationManagerCompat.from(ctx).notify(r.req, n)
        } catch (e: SecurityException) {
            Log.w(TAG, "notifications are blocked", e)
        }
    }

    fun done(ctx: Context, id: String) {
        val r = AlarmStore.remove(ctx, id)
        if (r != null) NotificationManagerCompat.from(ctx).cancel(r.req)
        AlarmStore.addAction(ctx, "done", id)
        AlarmActivity.closeFor(id)
        MainActivity.onAlarmHandled(id)
    }

    fun snooze(ctx: Context, id: String) {
        val r = AlarmStore.get(ctx, id) ?: return
        NotificationManagerCompat.from(ctx).cancel(r.req)
        val next = r.copy(at = System.currentTimeMillis() + SNOOZE_MS, fired = false)
        AlarmStore.update(ctx, next)
        arm(ctx, next)
        AlarmStore.addAction(ctx, "snooze", id, next.at)
        AlarmActivity.closeFor(id)
        MainActivity.onAlarmHandled(id)
    }

    fun stop(ctx: Context, id: String) {
        val r = AlarmStore.remove(ctx, id)
        if (r != null) NotificationManagerCompat.from(ctx).cancel(r.req)
        AlarmStore.addAction(ctx, "stop", id)
        AlarmActivity.closeFor(id)
        MainActivity.onAlarmHandled(id)
    }

    /** After a restart, an app update or a clock change: Android forgets alarms, so put them back. */
    fun rescheduleAll(ctx: Context, reason: String) {
        Log.i(TAG, "rescheduling alarms: $reason")
        val now = System.currentTimeMillis()
        for (r in AlarmStore.all(ctx)) {
            when {
                r.fired && now - r.at > 86_400_000L -> AlarmStore.remove(ctx, r.id)
                r.fired -> Unit
                r.at > now -> arm(ctx, r)
                now - r.at < 2 * 3_600_000L -> fire(ctx, r.id) // missed while the phone was off: ring now
                else -> AlarmStore.remove(ctx, r.id)
            }
        }
    }
}

class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra("id") ?: return
        if (intent.action == Alarms.ACTION_FIRE) Alarms.fire(context, id)
    }
}

class ActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra("id") ?: return
        when (intent.action) {
            Alarms.ACTION_DONE -> Alarms.done(context, id)
            Alarms.ACTION_SNOOZE -> Alarms.snooze(context, id)
            Alarms.ACTION_STOP -> Alarms.stop(context, id)
        }
    }
}

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_LOCKED_BOOT_COMPLETED,
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED,
            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED,
            -> Alarms.rescheduleAll(context, intent.action ?: "")
        }
    }
}
