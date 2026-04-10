package dev.codeme.rider

import com.intellij.openapi.components.service
import com.intellij.openapi.startup.ProjectActivity
import com.intellij.openapi.project.Project

class CodeMeProjectActivity : ProjectActivity {
  override suspend fun execute(project: Project) {
    project.service<CodeMeSelectionBridge>().start()
  }
}
