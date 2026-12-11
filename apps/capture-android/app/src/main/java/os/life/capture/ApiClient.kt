package os.life.capture

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** Life OS API 호출 (쿠키 없이 Authorization: Bearer 기기 토큰). 네트워크 스레드에서만 호출한다 */
class ApiClient(serverUrl: String, private val token: String? = null) {
    private val base = serverUrl.trim().trimEnd('/') + "/api/v1"

    class ApiException(val status: Int, val code: String?, message: String) : IOException(message)

    data class EnrollResult(val token: String, val workspaceName: String)
    data class SendResult(val accepted: Int, val duplicates: Int, val created: Int, val noAmount: Int, val ignored: Int)

    fun enroll(code: String, deviceName: String): EnrollResult {
        val body = JSONObject().put("code", code).put("deviceName", deviceName)
        val res = request("POST", "/capture/enroll", body)
        return EnrollResult(res.getString("token"), res.getString("workspaceName"))
    }

    fun status(): Pair<String, String> {
        val res = request("GET", "/capture/device", null)
        return res.getString("deviceName") to res.getString("workspaceName")
    }

    fun send(items: List<QueuedCapture>): SendResult {
        val arr = JSONArray()
        for (i in items) {
            arr.put(
                JSONObject()
                    .put("dedupKey", i.dedupKey)
                    .put("packageName", i.packageName.take(200))
                    .put("appName", i.appName.take(60))
                    .put("title", i.title?.take(200) ?: JSONObject.NULL)
                    .put("text", i.text.take(1000))
                    .put("postedAt", i.postedAt),
            )
        }
        val res = request("POST", "/capture/notifications", JSONObject().put("items", arr))
        return SendResult(res.getInt("accepted"), res.getInt("duplicates"), res.getInt("created"), res.getInt("noAmount"), res.getInt("ignored"))
    }

    private fun request(method: String, path: String, body: JSONObject?): JSONObject {
        val conn = URL(base + path).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 10_000
            conn.readTimeout = 15_000
            conn.setRequestProperty("Accept", "application/json")
            if (token != null) conn.setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (status !in 200..299) {
                val err = runCatching { JSONObject(text).getJSONObject("error") }.getOrNull()
                throw ApiException(status, err?.optString("code"), err?.optString("message") ?: "서버 오류 ($status)")
            }
            return if (text.isBlank()) JSONObject() else JSONObject(text)
        } finally {
            conn.disconnect()
        }
    }
}
