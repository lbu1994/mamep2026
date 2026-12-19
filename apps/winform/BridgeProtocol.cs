using System.Text.Json;

namespace Mamep.WinForm;

/// <summary>
/// WebView2 字节传输桥的协议纯逻辑（不依赖 WebView2 控件，便于单元测试）。
/// 信封与 packages/platform/platform-winform/src/bridge/webview2-protocol.ts 同源：
/// <c>{ channel: "mamep-transport", v: 0, type: "request" | "response" | "event", ... }</c>。
/// 入站逐字段校验；校验失败不静默吞掉（能回包的一律回 BRIDGE_PAYLOAD_INVALID）。
/// </summary>
internal static class BridgeProtocol
{
    internal const string Channel = "mamep-transport";
    internal const int Version = 0;

    internal const int MaxIdLength = 128;
    internal const int MaxMethodLength = 64;
    internal const int MaxHostLength = 255;
    internal const int MaxWriteBase64Length = 256 * 1024;
    internal const int MinPort = 1;
    internal const int MaxPort = 65535;
    internal const int MinConnectTimeoutMs = 1;
    internal const int MaxConnectTimeoutMs = 600000;

    internal const string ErrorPayloadInvalid = "BRIDGE_PAYLOAD_INVALID";
    internal const string ErrorUnsupportedMethod = "UNSUPPORTED_METHOD";
    internal const string ErrorNotOpen = "NOT_OPEN";
    internal const string ErrorKeepAwakeFailed = "KEEP_AWAKE_FAILED";
    internal const string ErrorUnknown = "UNKNOWN";

    /// <summary>入站消息的处置结果。</summary>
    internal enum Disposition
    {
        /// <summary>不属于本桥或无法关联 id：忽略（无法回包）。</summary>
        Ignore,

        /// <summary>属于本桥且能关联 id，但结构非法：回 BRIDGE_PAYLOAD_INVALID。</summary>
        Reject,

        /// <summary>合法请求：分发到对应方法。</summary>
        Accept,
    }

    /// <summary>解析结果。<see cref="Params"/> 为克隆后的元素，可在解析文档释放后使用。</summary>
    internal readonly struct Inbound
    {
        internal Disposition Disposition { get; }
        internal string Id { get; }
        internal string Method { get; }
        internal JsonElement Params { get; }
        internal string Reason { get; }

        private Inbound(Disposition disposition, string id, string method, JsonElement parameters, string reason)
        {
            Disposition = disposition;
            Id = id;
            Method = method;
            Params = parameters;
            Reason = reason;
        }

        internal static Inbound Ignored() => new(Disposition.Ignore, string.Empty, string.Empty, default, string.Empty);

        internal static Inbound Rejected(string id, string reason) => new(Disposition.Reject, id, string.Empty, default, reason);

        internal static Inbound Accepted(string id, string method, JsonElement parameters) => new(Disposition.Accept, id, method, parameters, string.Empty);
    }

    /// <summary>解析页面发来的一条 WebMessageAsJson。</summary>
    internal static Inbound ParseInbound(string json)
    {
        using var document = TryParse(json);
        if (document is null)
        {
            return Inbound.Ignored();
        }

        var root = document.RootElement;
        if (!IsEnvelope(root, "request") || !TryGetString(root, "id", 1, MaxIdLength, out var id))
        {
            return Inbound.Ignored();
        }
        if (!TryGetString(root, "method", 1, MaxMethodLength, out var method))
        {
            return Inbound.Rejected(id, "request method is missing or invalid");
        }

        // 克隆参数：文档释放后仍可读取。缺省 params 时为 Undefined（由各方法的参数解析判定）。
        var parameters = root.TryGetProperty("params", out var value) ? value.Clone() : default;
        return Inbound.Accepted(id, method, parameters);
    }

    /// <summary>openTcp 入参：host / port / connectTimeoutMs。</summary>
    internal readonly struct OpenTcpArgs
    {
        internal string Host { get; }
        internal int Port { get; }
        internal int ConnectTimeoutMs { get; }

        internal OpenTcpArgs(string host, int port, int connectTimeoutMs)
        {
            Host = host;
            Port = port;
            ConnectTimeoutMs = connectTimeoutMs;
        }
    }

    internal static bool TryParseOpenTcp(JsonElement parameters, out OpenTcpArgs args)
    {
        args = default;
        if (!TryGetString(parameters, "host", 1, MaxHostLength, out var host)
            || !TryGetInt(parameters, "port", MinPort, MaxPort, out var port)
            || !TryGetInt(parameters, "connectTimeoutMs", MinConnectTimeoutMs, MaxConnectTimeoutMs, out var timeoutMs))
        {
            return false;
        }
        args = new OpenTcpArgs(host, port, timeoutMs);
        return true;
    }

    /// <summary>write 入参：base64 编码的字节。非法 base64 返回 false。</summary>
    internal static bool TryParseWrite(JsonElement parameters, out byte[] bytes)
    {
        bytes = [];
        if (!TryGetString(parameters, "data", 1, MaxWriteBase64Length, out var data))
        {
            return false;
        }
        try
        {
            bytes = Convert.FromBase64String(data);
            return true;
        }
        catch (FormatException)
        {
            return false;
        }
    }

    /// <summary>setKeepScreenOn 入参：enabled 必须为 JSON 布尔值。</summary>
    internal static bool TryParseEnabled(JsonElement parameters, out bool enabled)
    {
        enabled = false;
        if (parameters.ValueKind != JsonValueKind.Object || !parameters.TryGetProperty("enabled", out var element))
        {
            return false;
        }
        if (element.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
        {
            return false;
        }
        enabled = element.GetBoolean();
        return true;
    }

    /// <summary>应答（成功）。</summary>
    internal static string BuildOk(string id) =>
        JsonSerializer.Serialize(new { channel = Channel, v = Version, type = "response", id, ok = true });

    /// <summary>应答（失败）：携带稳定错误码与技术消息。</summary>
    internal static string BuildError(string id, string code, string message) =>
        JsonSerializer.Serialize(new
        {
            channel = Channel,
            v = Version,
            type = "response",
            id,
            ok = false,
            error = new { code, message },
        });

    /// <summary>宿主事件（data / closed / error）。</summary>
    internal static string BuildEvent(string name, object payload) =>
        JsonSerializer.Serialize(new { channel = Channel, v = Version, type = "event", @event = name, payload });

    private static JsonDocument? TryParse(string json)
    {
        try
        {
            return JsonDocument.Parse(json);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static bool IsEnvelope(JsonElement root, string type)
    {
        return root.ValueKind == JsonValueKind.Object
            && TryGetString(root, "channel", 1, 64, out var channel) && channel == Channel
            && TryGetInt(root, "v", Version, Version, out _)
            && TryGetString(root, "type", 1, 16, out var kind) && kind == type;
    }

    private static bool TryGetString(JsonElement obj, string name, int minLength, int maxLength, out string value)
    {
        value = string.Empty;
        if (obj.ValueKind != JsonValueKind.Object
            || !obj.TryGetProperty(name, out var element)
            || element.ValueKind != JsonValueKind.String)
        {
            return false;
        }
        var text = element.GetString();
        if (text is null || text.Length < minLength || text.Length > maxLength)
        {
            return false;
        }
        value = text;
        return true;
    }

    private static bool TryGetInt(JsonElement obj, string name, int min, int max, out int value)
    {
        value = 0;
        if (obj.ValueKind != JsonValueKind.Object
            || !obj.TryGetProperty(name, out var element)
            || element.ValueKind != JsonValueKind.Number
            || !element.TryGetInt32(out var number)
            || number < min
            || number > max)
        {
            return false;
        }
        value = number;
        return true;
    }
}
