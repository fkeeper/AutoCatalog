using System.Text;
using AutoCatalog.Records;
using Xunit;
namespace AutoCatalog.Tests;

public class HandshakeTests
{
    [Theory]
    [InlineData(1, "hello", true)]
    [InlineData(2, "hello", false)]
    [InlineData(1, "unlisted", false)]
    public void StrictHandshake(int version, string operation, bool expected)
    {
        var message = new { version, requestId = "r1", epoch = 1, operation, scope = new { }, payload = new { } };
        var raw = System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(message);
        Assert.Equal(expected, Wire.Parse(raw) != null);
        Assert.Null(Wire.Parse(Encoding.UTF8.GetBytes(Encoding.UTF8.GetString(raw).Replace("\"payload\":{}", "\"payload\":{\"title\":\"SECRET\"}"))));
    }
    [Fact]
    public void RejectPartialFramesAndInvalidOrigins()
    {
        Assert.False(Wire.OriginAllowed("chrome-extension://bad/", ["chrome-extension://other/"]));
        Assert.Throws<EndOfStreamException>(() => Wire.Read(new MemoryStream([7, 0, 0, 0, 123])));
        Assert.Throws<InvalidDataException>(() => Wire.Read(new MemoryStream([0, 0, 8, 0])));
        Assert.Null(Wire.Read(new MemoryStream()));
    }
}
