using System.Buffers.Binary;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace AutoCatalog.Records;

public static class Wire
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        AllowDuplicateProperties = false,
        PropertyNameCaseInsensitive = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectRequiredConstructorParameters = true,
        RespectNullableAnnotations = true,
        NumberHandling = JsonNumberHandling.Strict,
        MaxDepth = 12
    };
    public static bool OriginAllowed(string origin, string[] origins) =>
        Regex.IsMatch(origin, @"\Achrome-extension://[a-p]{32}/\z") && origins.Contains(origin);

    public static byte[]? Read(Stream stream)
    {
        Span<byte> header = stackalloc byte[4];
        if (stream.Read(header[..1]) == 0) return null;
        stream.ReadExactly(header[1..]);
        var size = BinaryPrimitives.ReadInt32LittleEndian(header);
        if (size <= 0 || size > Settings.Default.Transport.MaxBytes) throw new InvalidDataException();
        var bytes = new byte[size];
        stream.ReadExactly(bytes);
        return bytes;
    }

    public static void Write(Stream output, object response)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(response, Json);
        if (bytes.Length > Settings.Default.Transport.MaxBytes) throw new InvalidDataException();
        output.Write(BitConverter.GetBytes(bytes.Length));
        output.Write(bytes);
        output.Flush();
    }

    public static Message? Parse(byte[] bytes)
    {
        try
        {
            var m = JsonSerializer.Deserialize<Message>(bytes, Json);
            if (m == null || m.Version != Settings.Default.Transport.Version || m.Epoch < 0 || m.Epoch > 9007199254740991 ||
               !Regex.IsMatch(m.RequestId, @"\A[a-zA-Z0-9_-]{1,64}\z") ||
               m.Scope.ValueKind != JsonValueKind.Object || m.Payload.ValueKind != JsonValueKind.Object) return null;
            return m.Operation switch
            {
                "hello" when !m.Scope.EnumerateObject().Any() && !m.Payload.EnumerateObject().Any() => m,
                "readRecords" or "setAnnotation" or "savePosition" or "savePreferences" => m,
                _ => null
            };
        }
        catch (JsonException) { return null; }
    }
}
