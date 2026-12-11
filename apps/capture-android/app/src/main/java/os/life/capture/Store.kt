package os.life.capture

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/** 연결 설정 (앱 전용 저장소. 기기 토큰은 다른 앱이 읽을 수 없다) */
class Settings(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("capture", Context.MODE_PRIVATE)

    var serverUrl: String?
        get() = prefs.getString("serverUrl", null)
        set(v) = prefs.edit().putString("serverUrl", v).apply()
    var token: String?
        get() = prefs.getString("token", null)
        set(v) = prefs.edit().putString("token", v).apply()
    var deviceName: String?
        get() = prefs.getString("deviceName", null)
        set(v) = prefs.edit().putString("deviceName", v).apply()
    var workspaceName: String?
        get() = prefs.getString("workspaceName", null)
        set(v) = prefs.edit().putString("workspaceName", v).apply()
    var lastResult: String?
        get() = prefs.getString("lastResult", null)
        set(v) = prefs.edit().putString("lastResult", v).apply()

    val connected: Boolean get() = !serverUrl.isNullOrBlank() && !token.isNullOrBlank()

    /** 보내지 않을 앱 (예: 대화 앱에서 "2만원 입금해줘" 같은 메시지가 잡힐 때) */
    var excludedPackages: Set<String>
        get() = prefs.getStringSet("excluded", emptySet())!!.toSet()
        set(v) = prefs.edit().putStringSet("excluded", v).apply()

    /** 결제처럼 보이는 알림을 보낸 적 있는 앱 (패키지 → 이름). 제외 설정 화면에 보여준다 */
    fun seenApps(): Map<String, String> =
        prefs.getStringSet("seen", emptySet())!!.mapNotNull { e -> e.split('\t', limit = 2).takeIf { it.size == 2 }?.let { it[0] to it[1] } }.toMap()

    fun markSeen(pkg: String, label: String) {
        val current = prefs.getStringSet("seen", emptySet())!!.filterNot { it.startsWith("$pkg\t") }.toMutableSet()
        current.add("$pkg\t$label")
        prefs.edit().putStringSet("seen", current).apply()
    }

    fun disconnect() {
        prefs.edit().remove("token").remove("workspaceName").apply()
    }
}

data class QueuedCapture(
    val id: Long,
    val dedupKey: String,
    val packageName: String,
    val appName: String,
    val title: String?,
    val text: String,
    val postedAt: String,
)

/** 보낼 알림 대기열 (네트워크가 없어도 잃어버리지 않도록 SQLite에 저장, 같은 키는 1건) */
class CaptureQueue(context: Context) : SQLiteOpenHelper(context.applicationContext, "queue.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """CREATE TABLE queue (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                dedup_key TEXT NOT NULL UNIQUE,
                package_name TEXT NOT NULL,
                app_name TEXT NOT NULL,
                title TEXT,
                text TEXT NOT NULL,
                posted_at TEXT NOT NULL
            )""",
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

    fun add(item: QueuedCapture) {
        val values = ContentValues().apply {
            put("dedup_key", item.dedupKey)
            put("package_name", item.packageName)
            put("app_name", item.appName)
            put("title", item.title)
            put("text", item.text)
            put("posted_at", item.postedAt)
        }
        writableDatabase.insertWithOnConflict("queue", null, values, SQLiteDatabase.CONFLICT_IGNORE)
    }

    fun peek(limit: Int): List<QueuedCapture> =
        readableDatabase.rawQuery("SELECT id, dedup_key, package_name, app_name, title, text, posted_at FROM queue ORDER BY id LIMIT $limit", null).use { c ->
            buildList {
                while (c.moveToNext()) {
                    add(QueuedCapture(c.getLong(0), c.getString(1), c.getString(2), c.getString(3), c.getString(4), c.getString(5), c.getString(6)))
                }
            }
        }

    fun remove(ids: List<Long>) {
        if (ids.isEmpty()) return
        writableDatabase.execSQL("DELETE FROM queue WHERE id IN (${ids.joinToString(",")})")
    }

    fun count(): Long = readableDatabase.rawQuery("SELECT COUNT(*) FROM queue", null).use { c -> if (c.moveToFirst()) c.getLong(0) else 0 }
}
