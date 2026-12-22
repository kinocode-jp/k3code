package expo.modules.t3agentnotifications

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener

private fun replyTask() =
  HeadlessJsTaskConfig("K3NotificationReply", Arguments.createMap(), 90_000L, true)

class AgentReplyService : HeadlessJsTaskService() {
  override fun getTaskConfig(intent: Intent?) = replyTask()
}

// 通知操作による起動許可が切れた後も、通信が戻れば OS が送信待ちの返信を再処理する。
class AgentReplyJob : JobService(), ReactInstanceEventListener, HeadlessJsTaskEventListener {
  companion object {
    private const val ID = 73002

    fun schedule(context: Context) {
      val scheduler = context.getSystemService(JobScheduler::class.java)
      try {
        if (scheduler.getPendingJob(ID) != null) return
        val job = JobInfo.Builder(ID, ComponentName(context, AgentReplyJob::class.java))
          .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
          .setMinimumLatency(30_000L)
          .setPersisted(true)
          .build()
        scheduler.schedule(job)
      } catch (_: IllegalStateException) {
        // ジョブの登録上限に達していても、通知からの即時送信は続行する。
      }
    }

    fun cancel(context: Context) {
      context.getSystemService(JobScheduler::class.java).cancel(ID)
    }
  }

  private var running: JobParameters? = null
  private var host: ReactHost? = null
  private var tasks: HeadlessJsTaskContext? = null
  private var taskId: Int? = null
  private val handler = Handler(Looper.getMainLooper())
  private val timeout = Runnable { finish() }

  override fun onStartJob(params: JobParameters): Boolean {
    if (AgentNotifications.pendingReplies(this).isEmpty()) return false
    running = params
    handler.postDelayed(timeout, 120_000L)
    val reactHost = (application as ReactApplication).reactHost
    if (reactHost == null) {
      handler.post(timeout)
    } else {
      host = reactHost
      // 既存の ReactContext でも初期化中なら完了通知を待つ。
      reactHost.addReactInstanceEventListener(this)
      val current = reactHost.currentReactContext
      if (current != null && current.hasActiveReactInstance()) {
        onReactContextInitialized(current)
      } else {
        reactHost.start()
      }
    }
    return true
  }

  override fun onReactContextInitialized(context: ReactContext) {
    if (running == null || tasks != null) return
    val instance = HeadlessJsTaskContext.getInstance(context)
    tasks = instance
    instance.addTaskEventListener(this)
    taskId = instance.startTask(replyTask())
  }

  override fun onHeadlessJsTaskStart(taskId: Int) = Unit

  override fun onHeadlessJsTaskFinish(taskId: Int) {
    if (this.taskId == taskId) finish()
  }

  private fun release() {
    handler.removeCallbacks(timeout)
    host?.removeReactInstanceEventListener(this)
    tasks?.removeTaskEventListener(this)
    host = null
    tasks = null
    taskId = null
    running = null
  }

  private fun finish() {
    val params = running ?: return
    release()
    jobFinished(params, AgentNotifications.pendingReplies(this).isNotEmpty())
  }

  override fun onStopJob(params: JobParameters): Boolean {
    release()
    return AgentNotifications.pendingReplies(this).isNotEmpty()
  }
}
