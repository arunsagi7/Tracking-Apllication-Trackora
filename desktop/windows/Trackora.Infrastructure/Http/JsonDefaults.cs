using System.Text.Json;
using System.Text.Json.Serialization;

namespace Trackora.Infrastructure.Http;

public static class JsonDefaults
{
    /// <summary>Backend JSON is snake_case; enums are UPPER_SNAKE (NOT_CLOCKED_IN).</summary>
    public static readonly JsonSerializerOptions Options = Build();

    private static JsonSerializerOptions Build()
    {
        var o = new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
            PropertyNameCaseInsensitive = true,
            DefaultIgnoreCondition = JsonIgnoreCondition.Never,
        };
        o.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.SnakeCaseUpper));
        return o;
    }
}
