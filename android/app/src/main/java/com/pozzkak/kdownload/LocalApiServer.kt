package com.pozzkak.kdownload

import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Log
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import fi.iki.elonen.NanoHTTPD
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

class LocalApiServer(
    private val context: Context,
    port: Int = 0
) : NanoHTTPD("127.0.0.1", port) {

    companion object {
        private const val TAG = "LocalApiServer"
    }

    data class TaskState(
        val taskId: String,
        val url: String,
        val mode: String,
        val quality: String,
        @Volatile var status: String = "queued",
        @Volatile var progress: String = "0%",
        @Volatile var filename: String? = null,
        @Volatile var filepath: String? = null,
        @Volatile var error: String? = null,
        val createdAt: Long = System.currentTimeMillis()
    )

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val tasks = ConcurrentHashMap<String, TaskState>()
    private val historyFile = File(context.filesDir, "history.json")
    private val historyLock = Any()

    override fun serve(session: IHTTPSession): Response {
        val uri = session.uri ?: "/"
        val method = session.method

        if (method == Method.OPTIONS) {
            return withCors(newFixedLengthResponse(Response.Status.NO_CONTENT, MIME_PLAINTEXT, ""))
        }

        return try {
            val response = when {
                uri == "/health" -> jsonResponse(
                    JSONObject()
                        .put("ok", true)
                        .put("platform", "android")
                        .put("ready", KDownloadApp.engineReady.isCompleted)
                )

                uri == "/api/info" && method == Method.POST -> handleInfo(readJsonBody(session))
                uri == "/api/download" && method == Method.POST -> handleDownload(readJsonBody(session))
                uri.startsWith("/api/status/") && method == Method.GET -> {
                    val id = uri.removePrefix("/api/status/").trim('/')
                    handleStatus(id)
                }
                uri.startsWith("/api/file/") && method == Method.GET -> {
                    val id = uri.removePrefix("/api/file/").trim('/')
                    handleFile(id)
                }
                uri == "/api/transcript" && method == Method.POST -> handleTranscript(readJsonBody(session))
                uri == "/api/history" && method == Method.GET -> handleGetHistory()
                uri == "/api/history" && method == Method.DELETE -> handleClearHistory()
                uri == "/api/folder" && method == Method.GET -> jsonResponse(
                    JSONObject().put("folder", "Downloads/K-Download")
                )
                uri == "/api/folder" && method == Method.POST -> jsonResponse(
                    JSONObject().put("ok", true).put("folder", "Downloads/K-Download")
                )
                uri == "/api/browse_folder" && method == Method.POST -> jsonResponse(
                    JSONObject().put("folder", "Downloads/K-Download")
                )
                uri == "/api/thumb" && method == Method.GET -> {
                    val target = session.parameters["url"]?.firstOrNull()
                    handleThumbProxy(target)
                }
                uri == "/api/contact" && method == Method.POST -> jsonResponse(
                    JSONObject().put("ok", true).put("message", "Thank you for your feedback!")
                )
                else -> serveStaticAsset(uri)
            }
            withCors(response)
        } catch (e: Exception) {
            Log.e(TAG, "Error handling $method $uri", e)
            withCors(
                jsonResponse(
                    JSONObject().put("error", e.message ?: "Internal server error"),
                    Response.Status.INTERNAL_ERROR
                )
            )
        }
    }

    private fun readJsonBody(session: IHTTPSession): JSONObject {
        val map = HashMap<String, String>()
        session.parseBody(map)
        val raw = map["postData"] ?: "{}"
        return if (raw.isBlank()) JSONObject() else JSONObject(raw)
    }

    private fun handleInfo(body: JSONObject): Response {
        val url = body.optString("url", "").trim()
        if (url.isEmpty()) {
            return jsonResponse(JSONObject().put("error", "URL is required"), Response.Status.BAD_REQUEST)
        }

        val request = YoutubeDLRequest(url).apply {
            addOption("--dump-single-json")
            addOption("--no-warnings")
            addOption("--no-playlist")
            addOption("--skip-download")
        }

        return try {
            val res = YoutubeDL.getInstance().execute(request)
            val rawOut = res.out.trim()
            val jsonLine = rawOut.lines().lastOrNull { it.trim().startsWith("{") } ?: rawOut
            val info = JSONObject(jsonLine)

            val title = info.optString("title", "Untitled Video")
            val uploader = info.optString("uploader", info.optString("channel", ""))
            val durationSec = info.optDouble("duration", -1.0)
            val durationStr = if (durationSec >= 0) formatDuration(durationSec.toLong()) else "?"
            val thumbnail = info.optString("thumbnail", "")
            val extractor = info.optString("extractor_key", info.optString("extractor", "Online Video"))

            val out = JSONObject()
                .put("title", title)
                .put("uploader", uploader)
                .put("duration", durationStr)
                .put("thumbnail", thumbnail)
                .put("platform", extractor)
                .put("url", url)
                .put("can_preview", false)

            jsonResponse(out)
        } catch (e: Exception) {
            Log.e(TAG, "handleInfo failed for $url", e)
            val msg = cleanYtDlpError(e.message)
            jsonResponse(JSONObject().put("error", msg), Response.Status.BAD_REQUEST)
        }
    }

    private fun handleDownload(body: JSONObject): Response {
        val url = body.optString("url", "").trim()
        val mode = body.optString("mode", "video").lowercase()
        val quality = body.optString("quality", if (mode == "mp3") "0" else "best")

        if (url.isEmpty()) {
            return jsonResponse(JSONObject().put("error", "url is required"), Response.Status.BAD_REQUEST)
        }

        val taskId = UUID.randomUUID().toString().replace("-", "").take(12)
        val state = TaskState(
            taskId = taskId,
            url = url,
            mode = mode,
            quality = quality,
            status = "queued",
            progress = "0%"
        )
        tasks[taskId] = state
        upsertHistory(state)

        scope.launch {
            runDownloadTask(state)
        }

        return jsonResponse(JSONObject().put("task_id", taskId).put("status", "queued"))
    }

    private fun isYouTubeUrl(url: String): Boolean {
        val lower = url.lowercase()
        return lower.contains("youtube.com") || lower.contains("youtu.be")
    }

    private fun buildDownloadRequest(
        state: TaskState,
        outputTemplate: String,
        playerClient: String? = null,
        progressiveFallback: Boolean = false
    ): YoutubeDLRequest {
        return YoutubeDLRequest(state.url).apply {
            addOption("--no-playlist")
            addOption("--no-warnings")
            addOption("--restrict-filenames")
            addOption("--force-ipv4")
            addOption("--no-check-certificates")
            addOption("--retries", "3")
            addOption("--fragment-retries", "3")
            addOption("-o", outputTemplate)

            if (!playerClient.isNullOrBlank()) {
                addOption("--extractor-args", "youtube:player_client=$playerClient")
            }

            if (state.mode == "mp3") {
                addOption("-x")
                addOption("--audio-format", "mp3")
                addOption("--audio-quality", state.quality)
            } else if (progressiveFallback) {
                addOption("-f", "best[ext=mp4]/best")
                addOption("--merge-output-format", "mp4")
            } else {
                val formatExpr = when (state.quality) {
                    "1080" -> "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=1080]+bestaudio/best[height<=1080]/best"
                    "720" -> "bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=720]+bestaudio/best[height<=720]/best"
                    "480" -> "bestvideo[height<=480][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=480]+bestaudio/best[height<=480]/best"
                    "360" -> "bestvideo[height<=360][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=360]+bestaudio/best[height<=360]/best"
                    else -> "bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best[ext=mp4]/best"
                }
                addOption("-f", formatExpr)
                addOption("--merge-output-format", "mp4")
            }
        }
    }

    private fun runDownloadTask(state: TaskState) {
        val workDir = File(context.cacheDir, "dl_${state.taskId}")
        workDir.mkdirs()

        try {
            state.status = "downloading"
            state.progress = "0%"
            upsertHistory(state)

            val outputTemplate = File(workDir, "%(title).120B.%(ext)s").absolutePath
            val isYt = isYouTubeUrl(state.url)

            // For YouTube, try proven Android/VR/TV/Web-embedded clients automatically if 403 occurs
            val attempts: List<Pair<String?, Boolean>> = if (isYt) {
                listOf(
                    "android_vr,tv_embedded,web_embedded" to false,
                    "android,ios,mweb" to false,
                    null to false,
                    "android_vr,tv_embedded" to true
                )
            } else {
                listOf(null to false)
            }

            var lastError: Exception? = null
            var succeeded = false
            var triedYtDlpUpdate = false

            for ((idx, attempt) in attempts.withIndex()) {
                val (client, progFallback) = attempt
                try {
                    // Clean partial files between retries
                    workDir.listFiles()?.forEach { it.delete() }
                    if (idx > 0) {
                        state.progress = "Retrying stream..."
                    }
                    val req = buildDownloadRequest(state, outputTemplate, client, progFallback)
                    YoutubeDL.getInstance().execute(req, state.taskId) { progress, _, _ ->
                        if (progress >= 0f) {
                            val pct = progress.toInt().coerceIn(0, 99)
                            state.progress = "$pct%"
                        }
                    }
                    succeeded = true
                    break
                } catch (e: Exception) {
                    lastError = e
                    val msg = e.message.orEmpty()
                    Log.w(TAG, "Download attempt ${idx + 1} (client=$client) failed: $msg")

                    // On first 403/Forbidden error, update yt-dlp on-device before retrying
                    if (!triedYtDlpUpdate && (msg.contains("403", true) || msg.contains("Forbidden", true))) {
                        triedYtDlpUpdate = true
                        state.progress = "Updating yt-dlp engine..."
                        try {
                            YoutubeDL.getInstance().updateYoutubeDL(context, YoutubeDL.UpdateChannel.NIGHTLY)
                        } catch (_: Exception) {
                            try {
                                YoutubeDL.getInstance().updateYoutubeDL(context, YoutubeDL.UpdateChannel.STABLE)
                            } catch (_: Exception) {
                                // Ignore update failure and continue fallback clients
                            }
                        }
                    }
                }
            }

            if (!succeeded) {
                throw (lastError ?: IllegalStateException("Download failed."))
            }

            val produced = workDir.listFiles()
                ?.filter { it.isFile && !it.name.endsWith(".part") && !it.name.endsWith(".ytdl") }
                ?.maxByOrNull { it.length() }

            if (produced == null || !produced.exists()) {
                throw IllegalStateException("Download completed but output file was not found.")
            }

            state.progress = "Saving to Downloads/K-Download..."
            val savedPath = saveToPublicDownloads(produced, state.mode == "mp3")

            // Keep a local copy in cache briefly if /api/file/:id is requested, or point directly
            val cachedCopy = File(context.cacheDir, "done_${state.taskId}_${produced.name}")
            produced.copyTo(cachedCopy, overwrite = true)

            state.filename = produced.name
            state.filepath = savedPath ?: cachedCopy.absolutePath
            state.progress = "100%"
            state.status = "done"
            upsertHistory(state)
        } catch (e: Exception) {
            Log.e(TAG, "Download task ${state.taskId} failed", e)
            state.status = "error"
            state.error = cleanYtDlpError(e.message)
            upsertHistory(state)
        } finally {
            workDir.deleteRecursively()
        }
    }

    private fun saveToPublicDownloads(source: File, isAudio: Boolean): String? {
        val mime = when (source.extension.lowercase()) {
            "mp3" -> "audio/mpeg"
            "m4a" -> "audio/mp4"
            "webm" -> if (isAudio) "audio/webm" else "video/webm"
            "mkv" -> "video/x-matroska"
            else -> "video/mp4"
        }

        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, source.name)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/K-Download")
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val resolver = context.contentResolver
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                if (uri != null) {
                    resolver.openOutputStream(uri)?.use { out ->
                        FileInputStream(source).use { inp -> inp.copyTo(out) }
                    }
                    values.clear()
                    values.put(MediaStore.Downloads.IS_PENDING, 0)
                    resolver.update(uri, values, null, null)
                    "Downloads/K-Download/${source.name}"
                } else {
                    null
                }
            } else {
                @Suppress("DEPRECATION")
                val downloadsDir = File(
                    Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                    "K-Download"
                )
                downloadsDir.mkdirs()
                val dest = File(downloadsDir, source.name)
                source.copyTo(dest, overwrite = true)
                MediaScannerConnection.scanFile(context, arrayOf(dest.absolutePath), arrayOf(mime), null)
                dest.absolutePath
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed to save to public Downloads", e)
            null
        }
    }

    private fun handleStatus(id: String): Response {
        val state = tasks[id]
            ?: return jsonResponse(JSONObject().put("error", "Task not found"), Response.Status.NOT_FOUND)

        val json = JSONObject()
            .put("task_id", state.taskId)
            .put("status", state.status)
            .put("progress", state.progress)
        if (state.filename != null) json.put("filename", state.filename)
        if (state.filepath != null) json.put("filepath", state.filepath)
        if (state.error != null) json.put("error", state.error)

        return jsonResponse(json)
    }

    private fun handleFile(id: String): Response {
        val cached = context.cacheDir.listFiles()?.firstOrNull { it.name.startsWith("done_${id}_") }
            ?: return jsonResponse(
                JSONObject().put("error", "File already saved in Downloads/K-Download/"),
                Response.Status.NOT_FOUND
            )

        val displayName = cached.name.removePrefix("done_${id}_")
        val mime = guessMimeType(displayName)
        val resp = newFixedLengthResponse(Response.Status.OK, mime, FileInputStream(cached), cached.length())
        resp.addHeader("Content-Disposition", "attachment; filename=\"$displayName\"")
        return resp
    }

    private fun handleTranscript(body: JSONObject): Response {
        val url = body.optString("url", "").trim()
        val requestedLang = body.optString("lang", "").trim()
        if (url.isEmpty()) {
            return jsonResponse(JSONObject().put("error", "URL is required"), Response.Status.BAD_REQUEST)
        }

        val subDir = File(context.cacheDir, "sub_${UUID.randomUUID().toString().take(8)}")
        subDir.mkdirs()
        return try {
            val langArg = if (requestedLang.isNotEmpty()) requestedLang else "en,th,km,vi,ja,ko,zh"
            val req = YoutubeDLRequest(url).apply {
                addOption("--skip-download")
                addOption("--no-playlist")
                addOption("--no-warnings")
                addOption("--write-subs")
                addOption("--write-auto-subs")
                addOption("--sub-langs", langArg)
                addOption("--sub-format", "vtt")
                addOption("-o", File(subDir, "sub.%(ext)s").absolutePath)
            }
            YoutubeDL.getInstance().execute(req)

            val vttFile = subDir.listFiles()?.firstOrNull { it.extension.equals("vtt", ignoreCase = true) }
                ?: return jsonResponse(
                    JSONObject().put("error", "No captions or subtitles found for this video."),
                    Response.Status.NOT_FOUND
                )

            val segments = parseVtt(vttFile.readText())
            val detectedLang = vttFile.name.removePrefix("sub.").removeSuffix(".vtt").ifBlank { requestedLang.ifBlank { "auto" } }

            val out = JSONObject()
                .put("title", "Transcript")
                .put("language", detectedLang)
                .put("available_languages", JSONArray().put(detectedLang))
                .put("segments", segments)

            jsonResponse(out)
        } catch (e: Exception) {
            Log.e(TAG, "Transcript extraction failed", e)
            jsonResponse(JSONObject().put("error", cleanYtDlpError(e.message)), Response.Status.BAD_REQUEST)
        } finally {
            subDir.deleteRecursively()
        }
    }

    private fun parseVtt(content: String): JSONArray {
        val result = JSONArray()
        val lines = content.lines()
        var i = 0
        var lastText = ""
        val timeRegex = Regex("""(\d{2}:\d{2}:\d{2}\.\d{3}|\d{2}:\d{2}\.\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}\.\d{3}|\d{2}:\d{2}\.\d{3})""")

        while (i < lines.size) {
            val match = timeRegex.find(lines[i])
            if (match != null) {
                val startSec = parseVttTimestamp(match.groupValues[1])
                val endSec = parseVttTimestamp(match.groupValues[2])
                i++
                val textBuilder = StringBuilder()
                while (i < lines.size && lines[i].isNotBlank()) {
                    val cleaned = lines[i].replace(Regex("<[^>]+>"), "").trim()
                    if (cleaned.isNotEmpty()) {
                        if (textBuilder.isNotEmpty()) textBuilder.append(" ")
                        textBuilder.append(cleaned)
                    }
                    i++
                }
                val text = textBuilder.toString().trim()
                if (text.isNotEmpty() && text != lastText) {
                    lastText = text
                    result.put(
                        JSONObject()
                            .put("start", startSec)
                            .put("duration", (endSec - startSec).coerceAtLeast(1.0))
                            .put("timestamp", formatDuration(startSec.toLong()))
                            .put("text", text)
                    )
                }
            } else {
                i++
            }
        }
        return result
    }

    private fun parseVttTimestamp(ts: String): Double {
        val parts = ts.split(":")
        return when (parts.size) {
            3 -> parts[0].toDouble() * 3600 + parts[1].toDouble() * 60 + parts[2].toDouble()
            2 -> parts[0].toDouble() * 60 + parts[1].toDouble()
            else -> 0.0
        }
    }

    private fun handleThumbProxy(targetUrl: String?): Response {
        if (targetUrl.isNullOrBlank()) {
            return newFixedLengthResponse(Response.Status.BAD_REQUEST, MIME_PLAINTEXT, "")
        }
        return try {
            val conn = (URL(targetUrl).openConnection() as HttpURLConnection).apply {
                connectTimeout = 8000
                readTimeout = 8000
                setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36")
            }
            val ct = conn.contentType ?: "image/jpeg"
            val bytes = conn.inputStream.use { it.readBytes() }
            newFixedLengthResponse(Response.Status.OK, ct, bytes.inputStream(), bytes.size.toLong())
        } catch (e: Exception) {
            newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "")
        }
    }

    private fun handleGetHistory(): Response {
        synchronized(historyLock) {
            val arr = readHistoryArray()
            return jsonResponse(JSONObject().put("history", arr))
        }
    }

    private fun handleClearHistory(): Response {
        synchronized(historyLock) {
            if (historyFile.exists()) historyFile.delete()
        }
        return jsonResponse(JSONObject().put("ok", true))
    }

    private fun upsertHistory(state: TaskState) {
        synchronized(historyLock) {
            val arr = readHistoryArray()
            val updated = JSONArray()
            val entry = JSONObject()
                .put("task_id", state.taskId)
                .put("url", state.url)
                .put("mode", state.mode)
                .put("quality", state.quality)
                .put("status", state.status)
                .put("progress", state.progress)
                .put("filename", state.filename ?: JSONObject.NULL)
                .put("filepath", state.filepath ?: JSONObject.NULL)
                .put("error", state.error ?: JSONObject.NULL)
                .put("kind", "download")
                .put("created_at", state.createdAt)

            updated.put(entry)
            for (i in 0 until arr.length()) {
                val item = arr.optJSONObject(i) ?: continue
                if (item.optString("task_id") != state.taskId && updated.length() < 100) {
                    updated.put(item)
                }
            }
            historyFile.writeText(updated.toString())
        }
    }

    private fun readHistoryArray(): JSONArray {
        return try {
            if (historyFile.exists()) JSONArray(historyFile.readText()) else JSONArray()
        } catch (_: Exception) {
            JSONArray()
        }
    }

    private fun serveStaticAsset(uri: String): Response {
        val cleanPath = uri.trimStart('/').ifEmpty { "index.html" }
        val assetPath = "www/$cleanPath"
        val direct = openAssetOrNull(assetPath)
        val (stream, resolvedName) = if (direct != null) {
            direct to cleanPath
        } else {
            val fallback = openAssetOrNull("www/index.html")
                ?: return newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "Frontend bundle not found")
            fallback to "index.html"
        }
        return newChunkedResponse(Response.Status.OK, guessMimeType(resolvedName), stream)
    }

    private fun openAssetOrNull(path: String): InputStream? {
        return try {
            context.assets.open(path)
        } catch (_: Exception) {
            null
        }
    }

    private fun guessMimeType(filename: String): String {
        return when (filename.substringAfterLast('.', "").lowercase()) {
            "html" -> "text/html; charset=utf-8"
            "js", "mjs" -> "application/javascript; charset=utf-8"
            "css" -> "text/css; charset=utf-8"
            "json" -> "application/json; charset=utf-8"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "svg" -> "image/svg+xml"
            "ico" -> "image/x-icon"
            "webp" -> "image/webp"
            "woff2" -> "font/woff2"
            "mp4" -> "video/mp4"
            "mp3" -> "audio/mpeg"
            else -> "application/octet-stream"
        }
    }

    private fun formatDuration(totalSec: Long): String {
        val h = totalSec / 3600
        val m = (totalSec % 3600) / 60
        val s = totalSec % 60
        return if (h > 0) String.format("%d:%02d:%02d", h, m, s)
        else String.format("%d:%02d", m, s)
    }

    private fun cleanYtDlpError(msg: String?): String {
        if (msg.isNullOrBlank()) return "Download failed. Please check the URL and try again."
        val errorLine = msg.lines().lastOrNull { it.contains("ERROR:", ignoreCase = true) }
        return (errorLine ?: msg).replace(Regex("^.*ERROR:\\s*", RegexOption.IGNORE_CASE), "").take(220)
    }

    private fun jsonResponse(obj: JSONObject, status: Response.Status = Response.Status.OK): Response {
        return newFixedLengthResponse(status, "application/json; charset=utf-8", obj.toString())
    }

    private fun withCors(response: Response): Response {
        response.addHeader("Access-Control-Allow-Origin", "*")
        response.addHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
        response.addHeader("Access-Control-Allow-Headers", "Content-Type")
        return response
    }
}
