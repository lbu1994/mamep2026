export const enPlugins = {
  plugins: {
    name: "Name",
    version: "Version",
    enabled: "Enabled",
    loadErrors: "Load errors",
    empty: "No plugins installed.",
    listCount_one: "{{count}} plugin",
    listCount_other: "{{count}} plugins",
    enableNamed: "Enable {{name}}",
    // panels 贡献示例插件：插件自带翻译优先（方案 A），本键作 i18n 兜底。
    author: "Author",
    platform: "Platform",
    permissions: "Permissions",
    platformWeb: "Web",
    platformNode: "Node",
    platformSupported: "Supported",
    platformUnavailable: "Unsupported",
    platformWebTooltip: "Runs in the browser (Web platform).",
    platformNodeTooltip: "Requires the Node.js platform.",
    // 可执行化：apiVersion / 能力要求 / entry 展示。
    apiVersion: "API Version",
    requiredCapabilities: "Required capabilities",
    entry: "Entry",
    entryWeb: "Web",
    entryNode: "Node",
    entryNotExecuted: "Declared only (not executed)",
    // 贡献点占位：交互内容随插件 runtime 提供。
    panelPlaceholder: "Plugin panel content will be provided by the plugin runtime.",
    settingsPlaceholder: "Plugin settings will be provided by the plugin runtime.",
    commandUnavailable: "The active connection or plugin cannot execute this command.",
    permission: {
      uiPanel: "UI Panel",
      communication: "Communication",
      deviceWrite: "Device Write",
      workspaceRead: "Workspace Read",
      workspaceWrite: "Workspace Write",
      fileRead: "File Read",
      fileWrite: "File Write",
      network: "Network",
      storage: "Private storage",
      uiContribution: "UI Contribution",
      theme: "Theme",
    },
    // 地址变换注册。
    transformAlreadyRegistered: "Address transform already registered.",
    dataTypeAlreadyRegistered: "This data type is already registered.",
    // 插件安装入口（PRD §8.3 P1）。
    install: "Install Plugin",
    installUnsupported: "Plugin installation is not supported in this environment.",
    cleanupUnsupported: "Clean up unsupported plugins",
    cleanupUnsupportedTitle: "Clean up unsupported plugin records?",
    cleanupUnsupportedWarning:
      "{{count}} installed plugin record(s) cannot be parsed by the current version. They will be removed from storage; other plugins are kept.",
    cleanupUnsupportedConfirm: "Clean up",
    cleanupUnsupportedSuccess_one: "Removed {{count}} unsupported plugin record.",
    cleanupUnsupportedSuccess_other: "Removed {{count}} unsupported plugin records.",
    confirmPermissions: "Review Permissions",
    reloadHost: "Reload on Host",
    hostStage: {
      loading: "Host: loading",
      activating: "Host: activating",
      active: "Host: active",
      failed: "Host: failed",
      disabled: "Host: disabled",
      unsupported: "Host: no execution",
    },
    installConfirmTitle: "Install this plugin?",
    installConfirmWarning:
      "You are about to install an untrusted third-party plugin. It may access the device or file capabilities declared in its manifest. Only continue if you trust its source.",
    installConfirmOk: "Install",
    installSuccess: "Plugin installed.",
    installedTag: "Installed",
    // 插件卸载：仅 installed 可卸载。
    uninstall: "Uninstall",
    uninstallConfirmTitle: "Uninstall this plugin?",
    uninstallConfirmWarning:
      "This will remove the plugin and its contributions from this environment. This cannot be undone.",
    uninstallConfirmOk: "Uninstall",
    uninstallSuccess: "Plugin uninstalled.",
    actionSucceeded: "Plugin action completed.",
    notification: "{{detail}}",
    // 单文件 JS 可执行插件（插件一律手动安装）。
    executableUnsupported: "Executable plugins are not supported in this environment.",
    // 执行模式：默认隔离线程；同进程需用户显式授权（插件与应用同权限）。
    //桌面端同进程 = 在宿主进程（Electron 主进程 / 扩展宿主）内执行（完整 Node 环境）。
    executionModeWarning:
      "Same-process execution grants the plugin the application's own privileges: in the browser/webview it runs in the UI process, and on desktop hosts (Electron main process / VS Code extension host) it runs in the host process with full Node.js access (file system, network, subprocesses). This plugin requires same-process execution. Authorize it only if you fully trust the plugin.",
    authorizeSameProcess: "Authorize same-process execution and install",
    executionReason: "Plugin-provided reason: {{reason}}",
    entryIsolated: "Isolated worker",
    executionMode: "Execution mode",
    sameProcess: "Same-process",
    bundleInstallConfirmTitle: "Install {{total}} plugins?",
    bundleInstallConfirmWarning:
      "You are about to install untrusted third-party plugins from one bundle. They may access the device or file capabilities declared in their manifests. Only continue if you trust the source of every listed plugin.",
    bundleExecutionModeWarning:
      "{{total}} plugin(s) in this bundle require same-process execution. Same-process execution grants the application's own privileges, including full Node.js access on desktop hosts. Authorize only if you fully trust every listed plugin.",
    bundleInstallConfirmSkipped: "{{skipped}} already-installed plugin(s) will be skipped.",
    bundleInstallOk: "Install all",
    bundleAuthorizeSameProcess: "Authorize same-process execution and install all",
    bundleInstallNone: "All {{total}} plugins in this bundle are already installed.",
    bundleInstallSuccess:
      "Installed {{installed}} plugin(s); skipped {{skipped}} already installed.",
    bundleInstallFailed: "Failed to install {{name}}: {{reason}}",
  },
};
