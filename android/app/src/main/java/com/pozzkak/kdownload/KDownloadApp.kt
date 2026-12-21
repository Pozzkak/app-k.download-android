package com.pozzkak.kdownload

import android.app.Application
import android.util.Log
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class KDownloadApp : Application() {

    companion object {
        private const val TAG = "KDownloadApp"
        val engineReady = CompletableDeferred<Result<Unit>>()
    }

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onCreate() {
        super.onCreate()
        appScope.launch {
            try {
                YoutubeDL.getInstance().init(this@KDownloadApp)
                FFmpeg.getInstance().init(this@KDownloadApp)
                Log.i(TAG, "YoutubeDL and FFmpeg initialized successfully")
                engineReady.complete(Result.success(Unit))

                // Silently update yt-dlp binary in the background so YouTube never hits 403
                try {
                    val status = YoutubeDL.getInstance().updateYoutubeDL(
                        this@KDownloadApp,
                        YoutubeDL.UpdateChannel.NIGHTLY
                    )
                    Log.i(TAG, "yt-dlp nightly update status: $status")
                } catch (e: Exception) {
                    Log.w(TAG, "yt-dlp nightly update failed, trying stable: ${e.message}")
                    try {
                        val status = YoutubeDL.getInstance().updateYoutubeDL(
                            this@KDownloadApp,
                            YoutubeDL.UpdateChannel.STABLE
                        )
                        Log.i(TAG, "yt-dlp stable update status: $status")
                    } catch (e2: Exception) {
                        Log.w(TAG, "yt-dlp stable update skipped: ${e2.message}")
                    }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Failed to initialize download engine", e)
                engineReady.complete(Result.failure(e))
            }
        }
    }
}
