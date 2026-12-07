using System.Text.Json;
using Xunit;

namespace Mamep.WinForm.Tests;

/// <summary>WebView2 字节桥协议纯逻辑的单元测试（不需要 WebView2 运行时）。</summary>
public sealed class BridgeProtocolInboundTests
{
    private const string Envelope = "\"channel\":\"mamep-transport\",\"v\":1,";

    [Fact]
    public void ValidRequest_IsAccepted_WithIdMethodAndClonedParams()
    {
        var json = "{" + Envelope + "\"type\":\"request\",\"id\":\"r-1\",\"method\":\"openTcp\"," +
                   "\"params\":{\"host\":\"127.0.0.1\",\"port\":502,\"connectTimeoutMs\":3000}}";

        var inbound = BridgeProtocol.ParseInbound(json);

        Assert.Equal(BridgeProtocol.Disposition.Accept, inbound.Disposition);
        Assert.Equal("r-1", inbound.Id);
        Assert.Equal("openTcp", inbound.Method);
        // 解析文档已释放，参数克隆后仍可读取。
        Assert.Equal(502, inbound.Params.GetProperty("port").GetInt32());
    }

    [Fact]
    public void MissingParams_IsAccepted_WithUndefinedParams()
    {
        var json = "{" + Envelope + "\"type\":\"request\",\"id\":\"r-2\",\"method\":\"close\"}";

        var inbound = BridgeProtocol.ParseInbound(json);

        Assert.Equal(BridgeProtocol.Disposition.Accept, inbound.Disposition);
        Assert.Equal(JsonValueKind.Undefined, inbound.Params.ValueKind);
    }

    [Theory]
    [InlineData("{not json")]
    [InlineData("[1,2,3]")]
    [InlineData("\"plain string\"")]
    public void NonEnvelopeJson_IsIgnored(string json)
    {
        Assert.Equal(BridgeProtocol.Disposition.Ignore, BridgeProtocol.ParseInbound(json).Disposition);
    }

    [Fact]
    public void OtherChannel_IsIgnored()
    {
        var json = "{\"channel\":\"some-other-script\",\"v\":1,\"type\":\"request\",\"id\":\"x\",\"method\":\"close\"}";

        Assert.Equal(BridgeProtocol.Disposition.Ignore, BridgeProtocol.ParseInbound(json).Disposition);
    }

    [Fact]
    public void UnsupportedVersion_IsIgnored()
    {
        var json = "{\"channel\":\"mamep-transport\",\"v\":2,\"type\":\"request\",\"id\":\"x\",\"method\":\"close\"}";

        Assert.Equal(BridgeProtocol.Disposition.Ignore, BridgeProtocol.ParseInbound(json).Disposition);
    }

    [Fact]
    public void ResponseType_IsIgnored_BecauseHostOnlyAcceptsRequests()
    {
        var json = "{" + Envelope + "\"type\":\"response\",\"id\":\"x\",\"ok\":true}";

        Assert.Equal(BridgeProtocol.Disposition.Ignore, BridgeProtocol.ParseInbound(json).Disposition);
    }

    [Fact]
    public void MissingId_IsIgnored_BecauseNoReplyIsPossible()
    {
        var json = "{" + Envelope + "\"type\":\"request\",\"method\":\"close\"}";

        Assert.Equal(BridgeProtocol.Disposition.Ignore, BridgeProtocol.ParseInbound(json).Disposition);
    }

    [Fact]
    public void EmptyId_IsIgnored_BecauseNoReplyIsPossible()
    {
        var json = "{" + Envelope + "\"type\":\"request\",\"id\":\"\",\"method\":\"close\"}";

        Assert.Equal(BridgeProtocol.Disposition.Ignore, BridgeProtocol.ParseInbound(json).Disposition);
    }

    [Fact]
    public void IdLongerThanLimit_IsIgnored()
    {
        var longId = new string('a', BridgeProtocol.MaxIdLength + 1);
        var json = "{" + Envelope + "\"type\":\"request\",\"id\":\"" + longId + "\",\"method\":\"close\"}";

        Assert.Equal(BridgeProtocol.Disposition.Ignore, BridgeProtocol.ParseInbound(json).Disposition);
    }

    [Fact]
    public void MissingMethod_IsRejected_SoThePageGetsAnErrorForItsId()
    {
        var json = "{" + Envelope + "\"type\":\"request\",\"id\":\"r-3\"}";

        var inbound = BridgeProtocol.ParseInbound(json);

        Assert.Equal(BridgeProtocol.Disposition.Reject, inbound.Disposition);
        Assert.Equal("r-3", inbound.Id);
        Assert.False(string.IsNullOrWhiteSpace(inbound.Reason));
    }

    [Fact]
    public void NonStringMethod_IsRejected()
    {
        var json = "{" + Envelope + "\"type\":\"request\",\"id\":\"r-4\",\"method\":42}";

        Assert.Equal(BridgeProtocol.Disposition.Reject, BridgeProtocol.ParseInbound(json).Disposition);
    }
}

public sealed class BridgeProtocolParameterTests
{
    private static JsonElement Json(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }

    [Fact]
    public void OpenTcp_ValidParams_AreParsed()
    {
        var parameters = Json("{\"host\":\"192.168.1.10\",\"port\":502,\"connectTimeoutMs\":3000}");

        var ok = BridgeProtocol.TryParseOpenTcp(parameters, out var args);

        Assert.True(ok);
        Assert.Equal(new BridgeProtocol.OpenTcpArgs("192.168.1.10", 502, 3000), args);
    }

    [Theory]
    [InlineData(1, 1)]
    [InlineData(65535, 600000)]
    public void OpenTcp_BoundaryValues_AreAccepted(int port, int timeoutMs)
    {
        var parameters = Json($"{{\"host\":\"h\",\"port\":{port},\"connectTimeoutMs\":{timeoutMs}}}");

        Assert.True(BridgeProtocol.TryParseOpenTcp(parameters, out _));
    }

    [Theory]
    [InlineData(0, 3000)]
    [InlineData(65536, 3000)]
    [InlineData(502, 0)]
    [InlineData(502, 600001)]
    public void OpenTcp_OutOfRange_IsRejected(int port, int timeoutMs)
    {
        var parameters = Json($"{{\"host\":\"h\",\"port\":{port},\"connectTimeoutMs\":{timeoutMs}}}");

        Assert.False(BridgeProtocol.TryParseOpenTcp(parameters, out _));
    }

    [Fact]
    public void OpenTcp_EmptyHost_IsRejected()
    {
        var parameters = Json("{\"host\":\"\",\"port\":502,\"connectTimeoutMs\":3000}");

        Assert.False(BridgeProtocol.TryParseOpenTcp(parameters, out _));
    }

    [Fact]
    public void OpenTcp_HostLongerThanLimit_IsRejected()
    {
        var host = new string('h', BridgeProtocol.MaxHostLength + 1);
        var parameters = Json($"{{\"host\":\"{host}\",\"port\":502,\"connectTimeoutMs\":3000}}");

        Assert.False(BridgeProtocol.TryParseOpenTcp(parameters, out _));
    }

    [Theory]
    [InlineData("{\"host\":\"h\",\"port\":\"502\",\"connectTimeoutMs\":3000}")]
    [InlineData("{\"host\":\"h\",\"port\":502.5,\"connectTimeoutMs\":3000}")]
    [InlineData("{\"host\":\"h\",\"port\":502}")]
    public void OpenTcp_WrongTypesOrMissingFields_AreRejected(string json)
    {
        Assert.False(BridgeProtocol.TryParseOpenTcp(Json(json), out _));
    }

    [Fact]
    public void OpenTcp_UndefinedParams_AreRejected()
    {
        Assert.False(BridgeProtocol.TryParseOpenTcp(default, out _));
    }

    [Fact]
    public void Write_ValidBase64_IsDecoded()
    {
        var ok = BridgeProtocol.TryParseWrite(Json("{\"data\":\"AQM=\"}"), out var bytes);

        Assert.True(ok);
        Assert.Equal(new byte[] { 0x01, 0x03 }, bytes);
    }

    [Theory]
    [InlineData("{\"data\":\"!!!\"}")]
    [InlineData("{\"data\":\"\"}")]
    [InlineData("{\"data\":42}")]
    [InlineData("{}")]
    public void Write_InvalidData_IsRejected(string json)
    {
        Assert.False(BridgeProtocol.TryParseWrite(Json(json), out _));
    }

    [Fact]
    public void Write_DataLongerThanLimit_IsRejected()
    {
        var data = new string('A', BridgeProtocol.MaxWriteBase64Length + 1);

        Assert.False(BridgeProtocol.TryParseWrite(Json($"{{\"data\":\"{data}\"}}"), out _));
    }

    [Theory]
    [InlineData("{\"enabled\":true}", true)]
    [InlineData("{\"enabled\":false}", false)]
    public void Enabled_BooleanValues_AreAccepted(string json, bool expected)
    {
        Assert.True(BridgeProtocol.TryParseEnabled(Json(json), out var enabled));
        Assert.Equal(expected, enabled);
    }

    [Theory]
    [InlineData("{\"enabled\":\"true\"}")]
    [InlineData("{\"enabled\":1}")]
    [InlineData("{\"enabled\":null}")]
    [InlineData("{}")]
    public void Enabled_NonBoolean_IsRejected(string json)
    {
        Assert.False(BridgeProtocol.TryParseEnabled(Json(json), out _));
    }
}

public sealed class BridgeProtocolMessageTests
{
    private static JsonElement ParseRoot(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }

    [Fact]
    public void BuildOk_ProducesVersionedSuccessResponse()
    {
        var root = ParseRoot(BridgeProtocol.BuildOk("r-1"));

        Assert.Equal("mamep-transport", root.GetProperty("channel").GetString());
        Assert.Equal(1, root.GetProperty("v").GetInt32());
        Assert.Equal("response", root.GetProperty("type").GetString());
        Assert.Equal("r-1", root.GetProperty("id").GetString());
        Assert.True(root.GetProperty("ok").GetBoolean());
        Assert.False(root.TryGetProperty("error", out _));
    }

    [Fact]
    public void BuildError_ProducesFailureWithStableCodeAndMessage()
    {
        var root = ParseRoot(BridgeProtocol.BuildError("r-2", "NOT_OPEN", "tcp connection is not open"));

        Assert.False(root.GetProperty("ok").GetBoolean());
        Assert.Equal("NOT_OPEN", root.GetProperty("error").GetProperty("code").GetString());
        Assert.Equal("tcp connection is not open", root.GetProperty("error").GetProperty("message").GetString());
    }

    [Fact]
    public void BuildError_EscapesQuotesInMessage()
    {
        const string message = "he said \"hi\" and\nleft";

        var root = ParseRoot(BridgeProtocol.BuildError("r-3", "UNKNOWN", message));

        Assert.Equal(message, root.GetProperty("error").GetProperty("message").GetString());
    }

    [Fact]
    public void BuildEvent_ProducesNamedEventWithPayload()
    {
        var root = ParseRoot(BridgeProtocol.BuildEvent("data", new { data = "AQM=", bytes = 2 }));

        Assert.Equal("event", root.GetProperty("type").GetString());
        Assert.Equal("data", root.GetProperty("event").GetString());
        Assert.Equal("AQM=", root.GetProperty("payload").GetProperty("data").GetString());
        Assert.Equal(2, root.GetProperty("payload").GetProperty("bytes").GetInt32());
    }
}

/// <summary>错误码与 TS 侧 `ANDROID_NATIVE_ERROR_CODES` / 桥错误码同源；此处固定，防止两端漂移。</summary>
public sealed class BridgeContractCodeTests
{
    [Fact]
    public void ErrorCodes_MatchTheSharedAndroidCompatibleVocabulary()
    {
        Assert.Equal("TCP_CONNECT_FAILED", TcpLink.ConnectFailed);
        Assert.Equal("WRITE_FAILED", TcpLink.WriteFailed);
        Assert.Equal("REMOTE_CLOSED", TcpLink.RemoteClosed);
        Assert.Equal("CONNECTION_RESET", TcpLink.ConnectionReset);
        Assert.Equal("NOT_OPEN", BridgeProtocol.ErrorNotOpen);
        Assert.Equal("BRIDGE_PAYLOAD_INVALID", BridgeProtocol.ErrorPayloadInvalid);
        Assert.Equal("UNSUPPORTED_METHOD", BridgeProtocol.ErrorUnsupportedMethod);
        Assert.Equal("KEEP_AWAKE_FAILED", BridgeProtocol.ErrorKeepAwakeFailed);
        Assert.Equal("UNKNOWN", BridgeProtocol.ErrorUnknown);
    }

    [Fact]
    public void Envelope_MatchesTheTypeScriptProtocol()
    {
        Assert.Equal("mamep-transport", BridgeProtocol.Channel);
        Assert.Equal(1, BridgeProtocol.Version);
    }
}
