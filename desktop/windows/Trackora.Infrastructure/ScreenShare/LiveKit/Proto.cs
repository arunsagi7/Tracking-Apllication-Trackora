using System.Text;

namespace Trackora.Infrastructure.ScreenShare.LiveKit;

/// <summary>
/// Minimal protobuf (proto2) writer for the few LiveKit FFI messages this app sends.
/// Hand-written so the app needs no extra package; covered by NativePublisherTests and the live LiveKit test.
/// </summary>
internal sealed class ProtoWriter
{
    private readonly MemoryStream _buf = new();

    public byte[] ToArray() => _buf.ToArray();

    private void Tag(int field, int wireType) => Varint((ulong)((field << 3) | wireType));

    private void Varint(ulong v)
    {
        while (v >= 0x80) { _buf.WriteByte((byte)(v | 0x80)); v >>= 7; }
        _buf.WriteByte((byte)v);
    }

    public ProtoWriter UInt64(int field, ulong v) { Tag(field, 0); Varint(v); return this; }
    public ProtoWriter Int64(int field, long v) { Tag(field, 0); Varint(unchecked((ulong)v)); return this; }
    public ProtoWriter UInt32(int field, uint v) => UInt64(field, v);
    public ProtoWriter Enum(int field, int v) { Tag(field, 0); Varint(unchecked((ulong)(long)v)); return this; }
    public ProtoWriter Bool(int field, bool v) => UInt64(field, v ? 1UL : 0UL);

    public ProtoWriter Double(int field, double v)
    {
        Tag(field, 1);
        Span<byte> b = stackalloc byte[8];
        BitConverter.TryWriteBytes(b, v);
        if (!BitConverter.IsLittleEndian) b.Reverse();
        _buf.Write(b);
        return this;
    }

    public ProtoWriter Bytes(int field, ReadOnlySpan<byte> v) { Tag(field, 2); Varint((ulong)v.Length); _buf.Write(v); return this; }
    public ProtoWriter String(int field, string v) => Bytes(field, Encoding.UTF8.GetBytes(v));
    public ProtoWriter Message(int field, ProtoWriter inner) => Bytes(field, inner.ToArray());
    public ProtoWriter Message(int field, Action<ProtoWriter> build) { var w = new ProtoWriter(); build(w); return Message(field, w); }
}

/// <summary>A decoded protobuf message: field number → raw values (varints as ulong, length-delimited as byte[]).</summary>
internal sealed class ProtoMessage
{
    private readonly Dictionary<int, List<object>> _fields = new();

    public static ProtoMessage Parse(ReadOnlySpan<byte> data)
    {
        var m = new ProtoMessage();
        var i = 0;
        while (i < data.Length)
        {
            var key = ReadVarint(data, ref i);
            var field = (int)(key >> 3);
            object value = (int)(key & 7) switch
            {
                0 => ReadVarint(data, ref i),
                1 => Fixed(data, ref i, 8),
                2 => Length(data, ref i),
                5 => Fixed(data, ref i, 4),
                var wt => throw new FormatException($"Unsupported wire type {wt}"),
            };
            if (!m._fields.TryGetValue(field, out var list)) m._fields[field] = list = new List<object>(1);
            list.Add(value);
        }
        return m;
    }

    private static ulong ReadVarint(ReadOnlySpan<byte> d, ref int i)
    {
        ulong v = 0;
        for (var shift = 0; shift < 64; shift += 7)
        {
            if (i >= d.Length) throw new FormatException("Truncated varint");
            var b = d[i++];
            v |= (ulong)(b & 0x7F) << shift;
            if ((b & 0x80) == 0) return v;
        }
        throw new FormatException("Varint too long");
    }

    private static byte[] Length(ReadOnlySpan<byte> d, ref int i)
    {
        var len = (int)ReadVarint(d, ref i);
        if (len < 0 || i + len > d.Length) throw new FormatException("Truncated field");
        var v = d.Slice(i, len).ToArray();
        i += len;
        return v;
    }

    private static byte[] Fixed(ReadOnlySpan<byte> d, ref int i, int n)
    {
        if (i + n > d.Length) throw new FormatException("Truncated fixed field");
        var v = d.Slice(i, n).ToArray();
        i += n;
        return v;
    }

    public bool Has(int field) => _fields.ContainsKey(field);
    public ulong UInt64(int field) => _fields.TryGetValue(field, out var l) && l[^1] is ulong v ? v : 0;
    public bool Bool(int field) => UInt64(field) != 0;
    public string? String(int field) => _fields.TryGetValue(field, out var l) && l[^1] is byte[] b ? Encoding.UTF8.GetString(b) : null;
    public ProtoMessage? Message(int field) => _fields.TryGetValue(field, out var l) && l[^1] is byte[] b ? Parse(b) : null;
    public IEnumerable<ProtoMessage> Messages(int field) =>
        _fields.TryGetValue(field, out var l) ? l.OfType<byte[]>().Select(b => Parse(b)) : Enumerable.Empty<ProtoMessage>();

    /// <summary>Follow a path of nested message fields, e.g. Path(3, 1, 1) = result.room.handle.</summary>
    public ProtoMessage? Path(params int[] fields)
    {
        ProtoMessage? m = this;
        foreach (var f in fields) { m = m?.Message(f); if (m is null) return null; }
        return m;
    }
}
