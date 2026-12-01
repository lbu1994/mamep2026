// These files also run once through their owning packages in the unit step.
export const BUSINESS_TEST_PLAN = [
  {
    package: "application",
    directory: "packages/application",
    files: [
      "src/basic-table-flows.test.ts",
      "src/rtu-session-host.test.ts",
      "src/tcp-session-host.test.ts",
      "src/reconnect-coordinator.test.ts",
    ],
  },
  {
    package: "communication",
    directory: "packages/communication",
    files: [
      "src/basic-tables-codec.test.ts",
      "src/coordinators.test.ts",
      "src/polling-coordinator.test.ts",
      "src/request-scheduler.test.ts",
      "src/session-tcp.test.ts",
      "src/session-multi.test.ts",
    ],
  },
  {
    package: "workspace",
    directory: "packages/workspace",
    files: [
      "src/schema.test.ts",
      "src/exchange.test.ts",
      "src/migrations.test.ts",
    ],
  },
  {
    package: "ui",
    directory: "packages/ui",
    files: [
      "src/MamepApp.business.test.tsx",
      "src/MamepApp.test.tsx",
      "src/components/RegisterTable.business.test.tsx",
      "src/components/RegisterTable.test.tsx",
      "src/components/SheetMenu.test.tsx",
      "src/components/SettingsDrawer.test.tsx",
      "src/components/BottomPanel.test.tsx",
      "src/components/ReadAllResultMessage.test.tsx",
      "src/app-store.test.ts",
      "src/app-store.clipboard.test.ts",
      "src/app-store-sheet-removal.test.ts",
      "src/keyboard/useGlobalShortcuts.test.tsx",
      "src/keyboard/guards.test.ts",
      "src/keyboard/shortcuts.test.ts",
    ],
  },
  {
    package: "web",
    directory: "apps/web",
    files: ["src/host-assembly.test.ts"],
  },
  {
    package: "electron",
    directory: "apps/electron",
    files: ["src/main/session-host.test.ts", "src/main/ipc.test.ts"],
  },
  {
    package: "vscode-extension",
    directory: "apps/vscode-extension",
    files: ["src/session-host.test.ts", "src/ipc.test.ts"],
  },
];
