package org.fommd.client

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException

data class MediaItem(
    val id: String,
    val filename: String,
    val mediaKind: String,
    val sizeBytes: Long,
    val contentType: String,
    val isPublic: Boolean,
    val thumbnailUrl: String?,
    val downloadUrl: String,
)

class FommApiClient(
    var serverUrl: String,
    var accessToken: String? = null,
) {
    private val http = OkHttpClient()

    private fun base(): String = serverUrl.trimEnd('/')

    private fun reqBuilder(path: String): Request.Builder {
        val b = Request.Builder().url("${base()}$path")
        accessToken?.let { b.addHeader("Authorization", "Bearer $it") }
        return b
    }

    fun login(email: String, password: String): String {
        val payload = JSONObject().put("email", email).put("password", password).toString()
        val req = Request.Builder()
            .url("${base()}/api/v1/auth/login")
            .post(payload.toRequestBody("application/json".toMediaType()))
            .build()
        http.newCall(req).execute().use { resp ->
            val body = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) throw IOException("Sign-in failed (${resp.code}): $body")
            val token = JSONObject(body).getString("access_token")
            accessToken = token
            return token
        }
    }

    fun logout() {
        val req = reqBuilder("/api/v1/auth/logout").post("".toRequestBody(null)).build()
        runCatching { http.newCall(req).execute().close() }
        accessToken = null
    }

    fun listMedia(search: String = ""): List<MediaItem> {
        val qs = if (search.isNotBlank()) "?search=${java.net.URLEncoder.encode(search, "UTF-8")}" else ""
        val req = reqBuilder("/api/v1/media$qs").get().build()
        http.newCall(req).execute().use { resp ->
            val body = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) throw IOException("Failed to load media (${resp.code})")
            val arr = JSONObject(body).getJSONArray("items")
            return (0 until arr.length()).map { idx ->
                val obj = arr.getJSONObject(idx)
                MediaItem(
                    id = obj.getString("id"),
                    filename = obj.getString("filename"),
                    mediaKind = obj.getString("media_kind"),
                    sizeBytes = obj.getLong("size_bytes"),
                    contentType = obj.getString("content_type"),
                    isPublic = obj.getBoolean("is_public"),
                    thumbnailUrl = obj.optString("thumbnail_url").takeIf { it.isNotBlank() && it != "null" },
                    downloadUrl = obj.getString("download_url"),
                )
            }
        }
    }

    fun uploadFile(filename: String, mimeType: String, bytes: ByteArray) {
        val body = MultipartBody.Builder()
            .setType(MultipartBody.FORM)
            .addFormDataPart("file", filename, bytes.toRequestBody(mimeType.toMediaType()))
            .build()
        val req = reqBuilder("/api/v1/media/upload").post(body).build()
        http.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IOException("Upload failed (${resp.code}): ${resp.body?.string().orEmpty()}")
            }
        }
    }

    fun fetchPreviewBitmap(item: MediaItem): Bitmap? {
        val path = item.thumbnailUrl ?: return null
        val req = reqBuilder(path).get().build()
        http.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) return null
            val bytes = resp.body?.bytes() ?: return null
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        }
    }

    fun downloadBytes(item: MediaItem): ByteArray {
        val req = reqBuilder(item.downloadUrl).get().build()
        http.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) throw IOException("Download failed (${resp.code})")
            return resp.body?.bytes() ?: ByteArray(0)
        }
    }
}
