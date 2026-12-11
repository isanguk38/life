package os.life.capture

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import java.io.IOException
import java.time.LocalTime
import java.time.format.DateTimeFormatter

/**
 * 대기열을 50건씩 서버로 보낸다. 네트워크가 연결됐을 때만 실행되고,
 * 실패하면 JobScheduler의 지수 백오프로 다시 시도한다. 같은 알림은 서버가 dedupKey로 한 번만 반영한다.
 */
class SendJobService : JobService() {
    @Volatile private var worker: Thread? = null

    override fun onStartJob(params: JobParameters): Boolean {
        worker = Thread {
            val retry = runCatching { sendAll(this) }.getOrElse { true }
            jobFinished(params, retry)
        }.also { it.start() }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        worker?.interrupt()
        return true
    }

    companion object {
        private const val JOB_ID = 1001
        private const val BATCH = 50
        private val TIME = DateTimeFormatter.ofPattern("HH:mm")

        fun schedule(context: Context) {
            val scheduler = context.getSystemService(JobScheduler::class.java)
            val job = JobInfo.Builder(JOB_ID, ComponentName(context, SendJobService::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setBackoffCriteria(30_000, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .build()
            scheduler.schedule(job)
        }

        private val lock = Any()

        /** @return 다시 시도해야 하면 true. 알림 서비스와 작업이 동시에 보내지 않도록 직렬화한다 */
        fun sendAll(context: Context): Boolean = synchronized(lock) { sendAllLocked(context) }

        private fun sendAllLocked(context: Context): Boolean {
            val settings = Settings(context)
            val server = settings.serverUrl
            val token = settings.token
            if (server.isNullOrBlank() || token.isNullOrBlank()) return false
            val queue = CaptureQueue(context)
            val api = ApiClient(server, token)
            var created = 0
            var sent = 0
            while (!Thread.currentThread().isInterrupted) {
                val batch = queue.peek(BATCH)
                if (batch.isEmpty()) break
                try {
                    val r = api.send(batch)
                    queue.remove(batch.map { it.id })
                    created += r.created
                    sent += batch.size
                } catch (e: ApiClient.ApiException) {
                    when {
                        e.status == 401 -> {
                            // 웹에서 연결을 해제했거나 토큰이 무효: 대기열은 남겨 두고 다시 연결하게 한다
                            settings.disconnect()
                            settings.lastResult = "${now()} 연결이 해제되었습니다. 다시 연결하세요"
                            return false
                        }
                        e.status == 400 -> {
                            // 형식 오류는 다시 보내도 실패하므로 버린다
                            queue.remove(batch.map { it.id })
                            settings.lastResult = "${now()} 일부 알림을 보낼 수 없어 건너뛰었습니다 (${e.message})"
                        }
                        else -> {
                            settings.lastResult = "${now()} 전송 실패: ${e.message}. 잠시 후 다시 시도합니다"
                            return true
                        }
                    }
                } catch (e: IOException) {
                    settings.lastResult = "${now()} 서버에 연결할 수 없습니다. 잠시 후 다시 시도합니다"
                    return true
                }
            }
            // 보낼 것이 없었으면 마지막 결과를 그대로 둔다 (빈 실행이 앞선 결과를 덮지 않게)
            if (sent > 0) settings.lastResult = "${now()} 알림 ${sent}건 전송 완료 (새 거래 ${created}건)"
            return false
        }

        private fun now(): String = LocalTime.now().format(TIME)
    }
}
