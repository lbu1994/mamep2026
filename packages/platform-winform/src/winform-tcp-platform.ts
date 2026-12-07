/**
 * WinForm 的 TCP 传输打开：与 Android 同一 `CapacitorTcpTransport`（只负责打开 / 写字节 / 读字节 / 关闭），
 * 桥经 `createWebView2TransportBridge` 映射到 WebView2 消息。帧编码、CRC、超时重试全部在共享 JS 层。
 */
import {
  createTcpConnectionProfile,
  fail,
  ok,
  type Result,
  type TcpConnectionProfile,
} from "@mamep2026/domain";
import type { TransportPort } from "@mamep2026/communication";
import {
  CapacitorTcpTransport,
  type MamepTransportBridge,
} from "@mamep2026/platform-android";

export class WinFormTcpPlatform {
  private readonly bridge: MamepTransportBridge;

  constructor(bridge: MamepTransportBridge) {
    this.bridge = bridge;
  }

  async openTcpTransport(
    profile: TcpConnectionProfile,
  ): Promise<Result<TransportPort>> {
    const validation = createTcpConnectionProfile(profile);
    if (!validation.ok) return fail(validation.error);
    return ok(
      new CapacitorTcpTransport({
        bridge: this.bridge,
        host: profile.host,
        port: profile.port,
        connectTimeoutMs: profile.connectTimeoutMs,
      }),
    );
  }
}
