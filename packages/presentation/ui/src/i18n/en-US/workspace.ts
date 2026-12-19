export const enWorkspace = {
  workspace: {
    import: "Import Workspace",
    export: "Export Workspace",
    importHint: "Import a workspace file and replace the current workspace.",
    exportHint: "Export the current workspace to a JSON file.",
    importConfirmTitle: "Import Workspace",
    importConfirmContent:
      "This will replace the current workspace with the imported file. It is recommended to disconnect before importing. Continue?",
    importOk: "Replace Workspace",
    importSuccess: "Workspace imported.",
    importCancelled: "Import cancelled.",
    importFailed: "Import failed.",
    exportSuccess: "Workspace exported.",
    exportCancelled: "Export cancelled.",
    exportFailed: "Export failed.",
    previewName: "Workspace",
    previewSheets: "Sheets",
    previewRows: "Rows",
    previewConnections: "Connections",
    importUnsupportedConnections:
      "Some connections cannot be used on this platform. Import keeps their original values. Change the unsupported settings before connecting.",
    previewSchemaVersion: "Format version",
  },
  save: {
    idle: "Not saved yet",
    saving: "Saving…",
    saved: "Saved",
    failed: "Save failed",
  },
  // ---- 崩溃后状态恢复（PRD §8.3）----
  recovery: {
    pending: "Workspace recovery needs confirmation. Changes are not being saved.",
    archived: "The original data is archived. Review the backup before replacing it.",
    archiveFailed:
      "The original could not be archived. Saving and reset are blocked. Retry after fixing storage access.",
    review: "Review Recovery",
    retry: "Reload Preview",
    exportOriginal: "Export Original Data",
    confirm: "Restore This Backup",
    confirmDescription:
      "Confirm to replace the damaged stored workspace and discard temporary edits made in this session. Cancel keeps the original and backup unchanged. Recovery does not connect to devices.",
    noBackup:
      "No valid backup is available. Export the original data first. You can explicitly reset the workspace in Settings after archiving succeeds.",
    backupTime: "Backup time",
    unknownTime: "Unknown",
    exportDescription:
      "The export includes the source and capture time. File bytes are preserved as Base64; IndexedDB records keep their stored JSON values. Keep this file for recovery; it is not a workspace import file.",
    exportUnsupported:
      "File export is not available on this platform. The original remains in local storage.",
    actionFailed: "Recovery action failed: {{detail}}",

    recoveredBackup: "Workspace recovered from backup ({{time}}). Some recent changes may be lost.",
    recoveredFresh: "Workspace restore failed; started with an empty workspace.",
  },
  messages: {
    appStarted: "Application started.",
    connected: "Connected via {{port}}.",
    connectFailed: "Connection failed: {{detail}}",
    disconnected: "Disconnected.",
    deviceDisconnected: "Serial device disconnected.",
    reconnectFailed: "Auto-reconnect failed after multiple attempts.",
    writeSucceeded: "Write succeeded ({{address}}).",
    writeFailed: "Write failed: {{detail}}",
    writeVerifyMatched: "Write verified: read-back matches ({{address}}).",
    writeVerifyMismatch:
      "Write succeeded but read-back differs ({{address}}): expected {{expected}}, read {{read}}.",
    readAllFailed: "Read All failed: {{detail}}",
    requestRouteProtocolSkipped:
      "Requests skipped for tables using unsupported protocol(s): {{protocols}}.",
    clipboardWriteFailed: "System clipboard write failed: {{detail}}",
    pasteIssues: "{{count}} pasted row(s) contain invalid data.",
    clipboardTypeMismatch: "Copy/paste between different table types is not allowed.",
    saveFailed: "Workspace save failed.",
    workspaceReset: "Workspace reset.",
    resetFailed: "Workspace reset failed: {{detail}}",
    loadFailed: "Workspace restore failed: {{detail}}",
    hostLoadFailed: "Application host failed to load: {{detail}}",
    startupTimeout: "Startup is taking longer than expected; the workspace may still be loading.",
    pluginLoadFailed: "Plugin load error: {{detail}}",
  },
  rowStatus: {
    readSuccess: "Read successful",
    writeSuccess: "Write successful",
    dirty: "Edited, not synced to device",
  },
};
