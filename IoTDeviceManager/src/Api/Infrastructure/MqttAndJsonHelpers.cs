using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace IoTDeviceManager.Api.Infrastructure;

public static class TopicMatcher
{
    private static readonly Regex ValidTopicChars = new(@"^[^\u0000]+$", RegexOptions.Compiled);

    public static bool IsValidConcreteTopic(string? topic, out string? error)
    {
        error = null;
        if (string.IsNullOrWhiteSpace(topic))
        {
            error = "Topic is required.";
            return false;
        }
        if (topic.Length > 256)
        {
            error = "Topic must be 256 characters or fewer.";
            return false;
        }
        if (!ValidTopicChars.IsMatch(topic))
        {
            error = "Topic contains invalid null characters.";
            return false;
        }
        if (topic.Contains('+') || topic.Contains('#'))
        {
            error = "Concrete device topics cannot contain wildcard characters (+ or #).";
            return false;
        }
        if (topic.StartsWith('$'))
        {
            error = "Topics starting with '$' are reserved by MQTT brokers.";
            return false;
        }
        return true;
    }

    public static bool IsValidSubscriptionFilter(string? filter, out string? error)
    {
        error = null;
        if (string.IsNullOrWhiteSpace(filter))
        {
            error = "Subscription filter is required.";
            return false;
        }
        if (filter.Length > 256 || !ValidTopicChars.IsMatch(filter))
        {
            error = "Subscription filter is invalid.";
            return false;
        }
        var levels = filter.Split('/');
        for (var i = 0; i < levels.Length; i++)
        {
            var lvl = levels[i];
            if (lvl.Contains('#'))
            {
                if (lvl != "#" || i != levels.Length - 1)
                {
                    error = "Multi-level wildcard '#' must occupy the entire last topic level.";
                    return false;
                }
            }
            if (lvl.Contains('+') && lvl != "+")
            {
                error = "Single-level wildcard '+' must occupy an entire topic level.";
                return false;
            }
        }
        return true;
    }

    public static bool Matches(string filter, string topic)
    {
        if (filter == topic) return true;
        var filterLevels = filter.Split('/');
        var topicLevels = topic.Split('/');

        if (topic.StartsWith('$') && (filterLevels[0] == "#" || filterLevels[0] == "+"))
            return false;

        for (var i = 0; i < filterLevels.Length; i++)
        {
            var fl = filterLevels[i];
            if (fl == "#") return true;
            if (i >= topicLevels.Length) return false;
            if (fl != "+" && fl != topicLevels[i]) return false;
        }

        return filterLevels.Length == topicLevels.Length;
    }

    public static bool IsTestTopic(string topic)
    {
        var lower = topic.ToLowerInvariant();
        return lower.StartsWith("test/", StringComparison.Ordinal) ||
               lower.StartsWith("sim/", StringComparison.Ordinal) ||
               lower.StartsWith("sandbox/", StringComparison.Ordinal) ||
               lower.Contains("/test/", StringComparison.Ordinal);
    }
}

public sealed record FieldMappingResult(
    bool IsValidJson,
    string? ParseError,
    string? ExtractedDeviceId,
    string? ExtractedStatus,
    DateTime? DeviceTimestampUtc,
    Dictionary<string, object?> MappedValues,
    List<string> UnmappedPaths,
    List<string> ConversionWarnings);

/// <summary>
/// Maps nested JSON payloads using dot-paths and array indexes (e.g., "data.tempC", "sensors[0].value").
/// Preserves distinction between false, 0, null, and missing fields.
/// </summary>
public static class JsonPathMapper
{
    public static FieldMappingResult Extract(string rawJson, IDictionary<string, string>? mappings)
    {
        var mapped = new Dictionary<string, object?>(StringComparer.Ordinal);
        var unmapped = new List<string>();
        var warnings = new List<string>();

        if (string.IsNullOrWhiteSpace(rawJson))
            return new(false, "Payload is empty.", null, null, null, mapped, unmapped, warnings);

        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(rawJson);
        }
        catch (JsonException ex)
        {
            return new(false, $"Invalid JSON: {ex.Message}", null, null, null, mapped, unmapped, warnings);
        }

        using (doc)
        {
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
                return new(false, "Payload root must be a JSON object.", null, null, null, mapped, unmapped, warnings);

            var allLeafPaths = new HashSet<string>(StringComparer.Ordinal);
            CollectLeafPaths(root, "", allLeafPaths);

            var consumedPaths = new HashSet<string>(StringComparer.Ordinal);
            var effectiveMappings = mappings is { Count: > 0 }
                ? new Dictionary<string, string>(mappings, StringComparer.Ordinal)
                : new Dictionary<string, string>(StringComparer.Ordinal);

            // Apply explicit mappings first
            foreach (var (targetField, path) in effectiveMappings)
            {
                if (string.IsNullOrWhiteSpace(targetField) || string.IsNullOrWhiteSpace(path))
                    continue;

                if (TryResolvePath(root, path, out var element))
                {
                    consumedPaths.Add(NormalizePath(path));
                    var val = ConvertElement(element, targetField, warnings);
                    mapped[targetField] = val;
                }
                // Missing fields are intentionally omitted (distinct from null)
            }

            // If no explicit mappings were defined, expose top-level primitive fields directly
            if (effectiveMappings.Count == 0)
            {
                foreach (var prop in root.EnumerateObject())
                {
                    if (prop.Value.ValueKind is JsonValueKind.Object or JsonValueKind.Array)
                        continue;
                    consumedPaths.Add(prop.Name);
                    mapped[prop.Name] = ConvertElement(prop.Value, prop.Name, warnings);
                }
            }

            foreach (var p in allLeafPaths)
            {
                if (!consumedPaths.Contains(p))
                    unmapped.Add(p);
            }

            // Extract deviceId
            string? extractedDeviceId = null;
            if (mapped.TryGetValue("deviceId", out var mappedId) && mappedId is not null)
                extractedDeviceId = mappedId.ToString();
            else if (TryResolvePath(root, "deviceId", out var idEl) && idEl.ValueKind == JsonValueKind.String)
                extractedDeviceId = idEl.GetString();

            // Extract status / pumpStatus
            string? extractedStatus = null;
            foreach (var candidate in new[] { "pumpStatus", "status", "state" })
            {
                if (mapped.TryGetValue(candidate, out var st) && st is not null)
                {
                    extractedStatus = st.ToString();
                    break;
                }
            }

            // Extract device timestamp separately from server receive time
            DateTime? deviceTs = null;
            object? rawTs = null;
            if (mapped.TryGetValue("timestamp", out var tsVal)) rawTs = tsVal;
            else if (TryResolvePath(root, "timestamp", out var tsEl)) rawTs = ConvertElement(tsEl, "timestamp", warnings);

            if (rawTs is string tsStr && !string.IsNullOrWhiteSpace(tsStr))
            {
                if (DateTimeOffset.TryParse(tsStr, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var dto))
                    deviceTs = dto.UtcDateTime;
                else
                    warnings.Add($"Could not parse timestamp '{tsStr}' as UTC date/time.");
            }
            else if (rawTs is long epochLong)
            {
                deviceTs = epochLong > 10_000_000_000L
                    ? DateTimeOffset.FromUnixTimeMilliseconds(epochLong).UtcDateTime
                    : DateTimeOffset.FromUnixTimeSeconds(epochLong).UtcDateTime;
            }
            else if (rawTs is double epochDbl && !double.IsNaN(epochDbl))
            {
                var asLong = (long)epochDbl;
                deviceTs = asLong > 10_000_000_000L
                    ? DateTimeOffset.FromUnixTimeMilliseconds(asLong).UtcDateTime
                    : DateTimeOffset.FromUnixTimeSeconds(asLong).UtcDateTime;
            }

            return new(true, null, extractedDeviceId, extractedStatus, deviceTs, mapped, unmapped, warnings);
        }
    }

    public static bool TryResolvePath(JsonElement root, string path, out JsonElement result)
    {
        result = root;
        var current = root;
        var segments = ParsePath(path);
        if (segments.Count == 0) return false;

        foreach (var (name, index) in segments)
        {
            if (name is not null)
            {
                if (current.ValueKind != JsonValueKind.Object || !current.TryGetProperty(name, out var next))
                    return false;
                current = next;
            }
            if (index.HasValue)
            {
                if (current.ValueKind != JsonValueKind.Array || index.Value < 0 || index.Value >= current.GetArrayLength())
                    return false;
                current = current[index.Value];
            }
        }

        result = current;
        return true;
    }

    private static List<(string? Name, int? Index)> ParsePath(string path)
    {
        var result = new List<(string? Name, int? Index)>();
        var parts = path.Split('.', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        foreach (var part in parts)
        {
            var bracketIdx = part.IndexOf('[');
            if (bracketIdx < 0)
            {
                result.Add((part, null));
                continue;
            }
            var propName = bracketIdx > 0 ? part[..bracketIdx] : null;
            var rest = part[bracketIdx..];
            var first = true;
            var matches = Regex.Matches(rest, @"\[(\d+)\]");
            if (matches.Count == 0) return [];
            foreach (Match m in matches)
            {
                if (!int.TryParse(m.Groups[1].Value, out var idx)) return [];
                result.Add((first ? propName : null, idx));
                first = false;
            }
        }
        return result;
    }

    private static string NormalizePath(string path) => path.Trim();

    private static object? ConvertElement(JsonElement el, string fieldName, List<string> warnings) => el.ValueKind switch
    {
        JsonValueKind.Null => null,
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        JsonValueKind.String => el.GetString(),
        JsonValueKind.Number => el.TryGetInt64(out var l) ? (object)l : el.GetDouble(),
        JsonValueKind.Array or JsonValueKind.Object => el.GetRawText(),
        _ => AddWarning(fieldName, warnings)
    };

    private static object? AddWarning(string field, List<string> warnings)
    {
        warnings.Add($"Unsupported JSON value kind for '{field}'.");
        return null;
    }

    private static void CollectLeafPaths(JsonElement el, string prefix, HashSet<string> paths)
    {
        switch (el.ValueKind)
        {
            case JsonValueKind.Object:
                foreach (var prop in el.EnumerateObject())
                {
                    var next = string.IsNullOrEmpty(prefix) ? prop.Name : $"{prefix}.{prop.Name}";
                    CollectLeafPaths(prop.Value, next, paths);
                }
                break;
            case JsonValueKind.Array:
                var i = 0;
                foreach (var item in el.EnumerateArray())
                {
                    CollectLeafPaths(item, $"{prefix}[{i}]", paths);
                    i++;
                    if (i >= 50) break;
                }
                break;
            default:
                if (!string.IsNullOrEmpty(prefix))
                    paths.Add(prefix);
                break;
        }
    }
}

/// <summary>
/// Prevents spreadsheet formula injection (CSV/Excel DDE) in exported CSV cells.
/// </summary>
public static class CsvSanitizer
{
    public static string Escape(object? value)
    {
        if (value is null) return "";
        var s = value switch
        {
            DateTime dt => dt.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture),
            bool b => b ? "true" : "false",
            double d => d.ToString(CultureInfo.InvariantCulture),
            float f => f.ToString(CultureInfo.InvariantCulture),
            decimal m => m.ToString(CultureInfo.InvariantCulture),
            _ => value.ToString() ?? ""
        };

        if (s.Length > 0 && (s[0] == '=' || s[0] == '+' || s[0] == '-' || s[0] == '@' || s[0] == '\t' || s[0] == '\r'))
            s = "'" + s;

        if (s.Contains(',') || s.Contains('"') || s.Contains('\n') || s.Contains('\r'))
            return $"\"{s.Replace("\"", "\"\"")}\"";

        return s;
    }
}
