package org.fommd.client

import android.content.Context
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.text.InputType
import android.view.View
import android.widget.*
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import kotlinx.coroutines.*
import java.io.File

class MainActivity : AppCompatActivity() {
    private val scope = CoroutineScope(Dispatchers.Main + SupervisorJob())
    private lateinit var api: FommApiClient
    private lateinit var prefs: android.content.SharedPreferences

    private lateinit var rootContainer: LinearLayout
    private lateinit var statusText: TextView
    private lateinit var mediaListView: ListView
    private var currentItems: List<MediaItem> = emptyList()

    private val filePicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) uploadSelectedUri(uri)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = getSharedPreferences("fomm_client_prefs", Context.MODE_PRIVATE)
        val savedServer = prefs.getString("server_url", "http://10.0.2.2:8000") ?: "http://10.0.2.2:8000"
        val savedToken = prefs.getString("access_token", null)
        api = FommApiClient(savedServer, savedToken)

        rootContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(36, 36, 36, 36)
        }
        setContentView(rootContainer)
        renderCurrentScreen()
    }

    override fun onDestroy() {
        super.onDestroy()
        scope.cancel()
    }

    private fun renderCurrentScreen() {
        rootContainer.removeAllViews()

        // Top bar with Settings button
        val topRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val title = TextView(this).apply {
            text = "FOMM-D Media"
            textSize = 20f
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val settingsBtn = Button(this).apply {
            text = "Server"
            setOnClickListener { showServerSettingsDialog() }
        }
        topRow.addView(title)
        topRow.addView(settingsBtn)
        rootContainer.addView(topRow)

        statusText = TextView(this).apply {
            text = "Server: ${api.serverUrl}"
            textSize = 12f
            setPadding(0, 8, 0, 16)
        }
        rootContainer.addView(statusText)

        if (api.accessToken == null) {
            renderLoginView()
        } else {
            renderLibraryView()
        }
    }

    private fun showServerSettingsDialog() {
        val input = EditText(this).apply {
            setText(api.serverUrl)
            hint = "http://192.168.1.50:8000"
        }
        AlertDialog.Builder(this)
            .setTitle("Self-Hosted Server URL")
            .setView(input)
            .setPositiveButton("Save") { _, _ ->
                val url = input.text.toString().trim().trimEnd('/')
                if (url.isNotEmpty()) {
                    val changed = url != api.serverUrl
                    api.serverUrl = url
                    val editor = prefs.edit().putString("server_url", url)
                    if (changed) {
                        api.accessToken = null
                        currentItems = emptyList()
                        editor.remove("access_token")
                    }
                    editor.apply()
                    renderCurrentScreen()
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun renderLoginView() {
        val emailInput = EditText(this).apply {
            hint = "Email address"
            inputType = InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
        }
        val passInput = EditText(this).apply {
            hint = "Password"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        }
        val signInBtn = Button(this).apply {
            text = "Sign In"
            setOnClickListener {
                statusText.text = "Signing in..."
                scope.launch {
                    try {
                        val token = withContext(Dispatchers.IO) {
                            api.login(emailInput.text.toString().trim(), passInput.text.toString())
                        }
                        prefs.edit().putString("access_token", token).apply()
                        renderCurrentScreen()
                    } catch (e: Exception) {
                        statusText.text = "Error: ${e.message}"
                    }
                }
            }
        }
        rootContainer.addView(emailInput)
        rootContainer.addView(passInput)
        rootContainer.addView(signInBtn)
    }

    private fun renderLibraryView() {
        val searchRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val searchInput = EditText(this).apply {
            hint = "Search files..."
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val searchBtn = Button(this).apply {
            text = "Go"
            setOnClickListener { loadMedia(searchInput.text.toString()) }
        }
        searchRow.addView(searchInput)
        searchRow.addView(searchBtn)
        rootContainer.addView(searchRow)

        val actionRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val uploadBtn = Button(this).apply {
            text = "Upload"
            setOnClickListener { filePicker.launch(arrayOf("*/*")) }
        }
        val logoutBtn = Button(this).apply {
            text = "Sign Out"
            setOnClickListener {
                scope.launch(Dispatchers.IO) { api.logout() }
                prefs.edit().remove("access_token").apply()
                renderCurrentScreen()
            }
        }
        actionRow.addView(uploadBtn)
        actionRow.addView(logoutBtn)
        rootContainer.addView(actionRow)

        mediaListView = ListView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
            setOnItemClickListener { _, _, position, _ ->
                currentItems.getOrNull(position)?.let { showMediaDetailDialog(it) }
            }
        }
        rootContainer.addView(mediaListView)
        loadMedia("")
    }

    private fun loadMedia(search: String) {
        statusText.text = "Loading media..."
        scope.launch {
            try {
                val items = withContext(Dispatchers.IO) { api.listMedia(search) }
                currentItems = items
                val labels = items.map { "${it.filename} (${it.mediaKind}, ${it.sizeBytes / 1024} KB)" }
                mediaListView.adapter = ArrayAdapter(this@MainActivity, android.R.layout.simple_list_item_1, labels)
                statusText.text = "Loaded ${items.size} media files from ${api.serverUrl}"
            } catch (e: Exception) {
                statusText.text = "Error: ${e.message}"
            }
        }
    }

    private fun uploadSelectedUri(uri: Uri) {
        statusText.text = "Uploading..."
        scope.launch {
            try {
                val filename = queryFilename(uri) ?: "upload.bin"
                val mime = contentResolver.getType(uri) ?: "application/octet-stream"
                val bytes = withContext(Dispatchers.IO) {
                    contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: ByteArray(0)
                }
                withContext(Dispatchers.IO) { api.uploadFile(filename, mime, bytes) }
                statusText.text = "Uploaded $filename"
                loadMedia("")
            } catch (e: Exception) {
                statusText.text = "Upload error: ${e.message}"
            }
        }
    }

    private fun showMediaDetailDialog(item: MediaItem) {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(36, 24, 36, 24)
        }
        val preview = ImageView(this).apply { visibility = View.GONE }
        val info = TextView(this).apply {
            text = "${item.filename}\nType: ${item.contentType}\nSize: ${item.sizeBytes} bytes\nAccess: ${if (item.isPublic) "Public" else "Private"}"
        }
        layout.addView(preview)
        layout.addView(info)

        scope.launch {
            val bmp = withContext(Dispatchers.IO) { api.fetchPreviewBitmap(item) }
            if (bmp != null) {
                preview.setImageBitmap(bmp)
                preview.visibility = View.VISIBLE
            }
        }

        AlertDialog.Builder(this)
            .setTitle("Media Preview")
            .setView(layout)
            .setPositiveButton("Download") { _, _ ->
                scope.launch {
                    try {
                        val bytes = withContext(Dispatchers.IO) { api.downloadBytes(item) }
                        val dir = getExternalFilesDir(null)
                        val outFile = uniqueOutputFile(dir, item.filename)
                        withContext(Dispatchers.IO) { outFile.writeBytes(bytes) }
                        Toast.makeText(this@MainActivity, "Saved to ${outFile.absolutePath}", Toast.LENGTH_LONG).show()
                    } catch (e: Exception) {
                        Toast.makeText(this@MainActivity, "Download failed: ${e.message}", Toast.LENGTH_LONG).show()
                    }
                }
            }
            .setNegativeButton("Close", null)
            .show()
    }

    private fun uniqueOutputFile(dir: File?, rawName: String): File {
        val safeName = File(rawName).name.ifBlank { "download.bin" }
        var candidate = File(dir, safeName)
        if (!candidate.exists()) return candidate
        val dot = safeName.lastIndexOf('.')
        val stem = if (dot > 0) safeName.substring(0, dot) else safeName
        val ext = if (dot > 0) safeName.substring(dot) else ""
        var idx = 1
        while (candidate.exists()) {
            candidate = File(dir, "$stem ($idx)$ext")
            idx++
        }
        return candidate
    }

    private fun queryFilename(uri: Uri): String? {
        contentResolver.query(uri, null, null, null, null)?.use { cursor ->
            val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (idx >= 0 && cursor.moveToFirst()) return cursor.getString(idx)
        }
        return null
    }
}
