export const enCommon = {
  app: {
    title: "Mamep2026",
    /** 启动骨架文案：Host 按运行时平台动态加载期间显示。 */
    loading: "Starting…",
  },
  topbar: {
    findTab: "Find open tabs",
    noTabsFound: "No matching tabs",
    connectionSettings: "Connection Settings",
    connect: "Connect",
    disconnect: "Disconnect",
    reconnect: "Reconnect",
    settings: "Settings",
    help: "Help",
    about: "About",
    more: "More",
    readAll: "Read All",
    toggleSidebar: "Toggle sidebar",
    mock: "MOCK",
  },
  sidebar: {
    workspace: "Workspace",
    registerTables: "Register tables",
    trace: "Trace",
    pluginFeatures: "Plugin features",
    resetWidth: "Restore default sidebar width",
    workbench: "Modbus workbench",
    tableOptions: "Table list options",
    pluginTableOptions: "Plugin table options",
    groupByType: "Group by Table Type",
    flatList: "Show Flat List",
    currentConnection: "Current connection",
    mockDevice: "Simulated device",
    newTable: "New Table",
    toggleGroup: "Click to expand/collapse",
    // 分组标题统一由 table.tableType.* 提供（列语义泛化）：侧边栏不再持有分组文案。
  },
  // 移动布局：抽屉入口。
  mobile: {
    openTables: "Open table list",
    switchTab: "Switch tab",
    openPanel: "Open panel",
    panelTitle: "Activity",
  },
};
