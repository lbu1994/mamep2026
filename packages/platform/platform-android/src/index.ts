/**
 * Android 平台包：Capacitor 原生通信适配。
 *
 * 注意：`./capacitor-bridge` **不在此导出**（改用子路径 `@mamep2026/platform-android/capacitor`），
 * 使浏览器 / Electron / VSCode 构建不被迫加载 `@capacitor/core`。
 */
export * from "./capabilities/android-capabilities";
export * from "./capabilities/android-defaults";
export * from "./transport/android-platform-host";
export * from "./transport/android-text-file-host";
export * from "./bridge/file-bridge-contract";
export * from "./bridge/bridge";
export * from "./bridge/bridge-contract";
export * from "./transport/capacitor-tcp-transport";
export * from "./transport/capacitor-usb-serial-transport";
export * from "./transport/clock";
export * from "./capabilities/detect-android";
export * from "./bridge/error-mapping";
export * from "./capabilities/serial-parameters";
