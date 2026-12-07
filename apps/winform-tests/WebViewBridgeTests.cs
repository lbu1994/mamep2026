using Xunit;

namespace Mamep.WinForm.Tests;

public sealed class WebViewBridgeTests
{
    [Theory]
    [InlineData("https://app.example/index.html", true)]
    [InlineData("https://app.example:443/nested", true)]
    [InlineData("http://app.example/index.html", false)]
    [InlineData("https://app.example:8443", false)]
    [InlineData("https://app.example.other/", false)]
    [InlineData("https://app.example@other.example/", false)]
    [InlineData("about:blank", false)]
    public void BridgeRequiresConfiguredOrigin(string source, bool allowed)
    {
        Assert.Equal(allowed, WebViewBridge.IsTrustedSource(new Uri("https://app.example/"), source));
    }
}
