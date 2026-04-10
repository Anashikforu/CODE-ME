package dev.codeme.rider

import com.intellij.openapi.Disposable
import com.intellij.openapi.components.Service
import com.intellij.openapi.diagnostic.Logger
import com.intellij.openapi.editor.EditorFactory
import com.intellij.openapi.editor.event.SelectionEvent
import com.intellij.openapi.editor.event.SelectionListener
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.FileEditorManagerEvent
import com.intellij.openapi.fileEditor.FileEditorManagerListener
import com.intellij.openapi.project.Project
import com.intellij.util.concurrency.AppExecutorUtil
import java.io.IOException
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardOpenOption
import java.util.concurrent.ExecutorService
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.locks.ReentrantLock
import kotlin.math.max

@Service(Service.Level.PROJECT)
class CodeMeSelectionBridge(
  private val project: Project
) : Disposable {
  private val logger = Logger.getInstance(CodeMeSelectionBridge::class.java)
  private val executor: ExecutorService =
    AppExecutorUtil.createBoundedApplicationPoolExecutor(
      "CODE-ME Rider Bridge",
      1
    )
  private val syncRequested = AtomicBoolean(false)
  private val syncLock = ReentrantLock()

  @Volatile
  private var started = false

  @Volatile
  private var lastSnapshot: String? = null

  fun start() {
    if (!started) {
      started = true

      val connection = project.messageBus.connect(this)
      connection.subscribe(
        FileEditorManagerListener.FILE_EDITOR_MANAGER,
        object : FileEditorManagerListener {
          override fun fileOpened(source: FileEditorManager, file: com.intellij.openapi.vfs.VirtualFile) {
            scheduleSync()
          }

          override fun fileClosed(source: FileEditorManager, file: com.intellij.openapi.vfs.VirtualFile) {
            scheduleSync()
          }

          override fun selectionChanged(event: FileEditorManagerEvent) {
            scheduleSync()
          }
        }
      )

      EditorFactory.getInstance().eventMulticaster.addSelectionListener(
        object : SelectionListener {
          override fun selectionChanged(event: SelectionEvent) {
            scheduleSync()
          }
        },
        this
      )
    }

    scheduleSync()
  }

  override fun dispose() {
    executor.shutdownNow()
  }

  private fun scheduleSync() {
    if (project.isDisposed) {
      return
    }

    syncRequested.set(true)
    executor.execute {
      if (!syncLock.tryLock()) {
        return@execute
      }

      try {
        while (syncRequested.getAndSet(false)) {
          syncSelectionNow()
        }
      } finally {
        syncLock.unlock()
      }
    }
  }

  private fun syncSelectionNow() {
    val contextPath = resolveContextPath() ?: return
    val snapshot = buildSnapshot()
    if (snapshot == lastSnapshot) {
      return
    }

    try {
      if (snapshot == null) {
        Files.deleteIfExists(contextPath)
      } else {
        Files.createDirectories(contextPath.parent)
        Files.writeString(
          contextPath,
          snapshot + "\n",
          StandardOpenOption.CREATE,
          StandardOpenOption.TRUNCATE_EXISTING,
          StandardOpenOption.WRITE
        )
      }
      lastSnapshot = snapshot
    } catch (error: IOException) {
      logger.warn("Failed to sync CODE-ME editor context.", error)
    }
  }

  private fun buildSnapshot(): String? {
    val editor = FileEditorManager.getInstance(project).selectedTextEditor
      ?: return null
    val file = FileDocumentManager.getInstance().getFile(editor.document)
      ?: return null
    val selectionModel = editor.selectionModel

    if (!selectionModel.hasSelection()) {
      return null
    }

    val startOffset = selectionModel.selectionStart
    val endOffsetExclusive = selectionModel.selectionEnd
    val endOffsetInclusive = max(startOffset, endOffsetExclusive - 1)
    val selectionStart = editor.offsetToLogicalPosition(startOffset)
    val selectionEnd = editor.offsetToLogicalPosition(endOffsetInclusive)
    val caret = editor.caretModel.logicalPosition
    val payload = mapOf(
      "editor" to "rider",
      "file" to file.path,
      "cursorLine" to (caret.line + 1),
      "cursorColumn" to (caret.column + 1),
      "selectionStartLine" to (selectionStart.line + 1),
      "selectionStartColumn" to (selectionStart.column + 1),
      "selectionEndLine" to (selectionEnd.line + 1),
      "selectionEndColumn" to (selectionEnd.column + 1),
      "selectedText" to (selectionModel.selectedText ?: "")
    )

    return buildJson(payload)
  }

  private fun resolveContextPath(): Path? {
    val basePath = project.basePath ?: return null
    val projectPath = Path.of(basePath)
    val configPath = projectPath.resolve(CONFIG_FILE_NAME)
    val configuredPath = readConfiguredContextPath(configPath)
    return projectPath.resolve(configuredPath ?: DEFAULT_CONTEXT_PATH).normalize()
  }

  private fun readConfiguredContextPath(configPath: Path): String? {
    if (!Files.exists(configPath)) {
      return null
    }

    return try {
      val rawConfig = Files.readString(configPath)
      val match = EDITOR_CONTEXT_PATH_REGEX.find(rawConfig) ?: return null
      decodeJsonString(match.groupValues[1]).trim().ifEmpty { null }
    } catch (error: IOException) {
      logger.warn("Failed to read ${configPath.fileName}. Falling back to default CODE-ME context path.", error)
      null
    } catch (error: IllegalArgumentException) {
      logger.warn("Invalid editorContextPath in ${configPath.fileName}. Falling back to default CODE-ME context path.", error)
      null
    }
  }

  private fun buildJson(values: Map<String, Any>): String {
    val lines = mutableListOf<String>()
    lines.add("{")
    values.entries.forEachIndexed { index, entry ->
      val suffix = if (index == values.size - 1) "" else ","
      val renderedValue = when (val value = entry.value) {
        is Number -> value.toString()
        else -> "\"${escapeJson(value.toString())}\""
      }
      lines.add("  \"${entry.key}\": $renderedValue$suffix")
    }
    lines.add("}")
    return lines.joinToString("\n")
  }

  private fun escapeJson(value: String): String {
    val out = StringBuilder(value.length + 16)
    value.forEach { char ->
      when (char) {
        '\\' -> out.append("\\\\")
        '"' -> out.append("\\\"")
        '\b' -> out.append("\\b")
        '\u000C' -> out.append("\\f")
        '\n' -> out.append("\\n")
        '\r' -> out.append("\\r")
        '\t' -> out.append("\\t")
        else -> {
          if (char.code < 0x20) {
            out.append("\\u")
            out.append(char.code.toString(16).padStart(4, '0'))
          } else {
            out.append(char)
          }
        }
      }
    }
    return out.toString()
  }

  private fun decodeJsonString(value: String): String {
    val out = StringBuilder(value.length)
    var index = 0

    while (index < value.length) {
      val char = value[index]
      if (char != '\\') {
        out.append(char)
        index += 1
        continue
      }

      if (index + 1 >= value.length) {
        throw IllegalArgumentException("Invalid JSON escape sequence.")
      }

      when (val escaped = value[index + 1]) {
        '"', '\\', '/' -> out.append(escaped)
        'b' -> out.append('\b')
        'f' -> out.append('\u000C')
        'n' -> out.append('\n')
        'r' -> out.append('\r')
        't' -> out.append('\t')
        'u' -> {
          if (index + 6 > value.length) {
            throw IllegalArgumentException("Invalid unicode escape sequence.")
          }
          val hex = value.substring(index + 2, index + 6)
          out.append(hex.toInt(16).toChar())
          index += 4
        }
        else -> throw IllegalArgumentException("Unsupported JSON escape sequence: \\$escaped")
      }

      index += 2
    }

    return out.toString()
  }

  companion object {
    private const val CONFIG_FILE_NAME = "codeme.config.json"
    private const val DEFAULT_CONTEXT_PATH = ".codeme/editor-context.json"
    private val EDITOR_CONTEXT_PATH_REGEX = Regex(
      "\"editorContextPath\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\""
    )
  }
}
