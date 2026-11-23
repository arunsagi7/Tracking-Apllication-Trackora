using System.Text.RegularExpressions;
using Microsoft.Extensions.Logging;

namespace Trackora.Infrastructure.Logging;

/// <summary>Masks anything that looks like a secret before it reaches a log file.</summary>
public static partial class LogRedactor
{
    [GeneratedRegex(@"eyJ[A-Za-z0-9_\-]{5,}\.[A-Za-z0-9_\-]{5,}\.[A-Za-z0-9_\-]*")]
    private static partial Regex Jwt();
    [GeneratedRegex(@"(?i)(bearer\s+)[A-Za-z0-9._~+/\-]+=*")]
    private static partial Regex Bearer();
    [GeneratedRegex(@"(?i)(""?(?:password|access_token|refresh_token|token)""?\s*[:=]\s*)""?[^"",\s}&]+""?")]
    private static partial Regex Field();

    public static string Redact(string text)
    {
        if (string.IsNullOrEmpty(text)) return text;
        text = Jwt().Replace(text, "[redacted-token]");
        text = Bearer().Replace(text, "$1[redacted]");
        return Field().Replace(text, "$1[redacted]");
    }
}

public sealed class FileLoggerProvider : ILoggerProvider
{
    private readonly string _directory;
    private readonly object _lock = new();

    public FileLoggerProvider(string? directory = null) =>
        _directory = directory ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Trackora", "logs");

    public ILogger CreateLogger(string categoryName) => new FileLogger(this, categoryName);
    public void Dispose() { }

    internal void Write(string line)
    {
        try
        {
            lock (_lock)
            {
                Directory.CreateDirectory(_directory);
                File.AppendAllText(Path.Combine(_directory, $"trackora-{DateTime.UtcNow:yyyyMMdd}.log"), line + Environment.NewLine);
            }
        }
        catch (IOException) { /* logging must never crash the app */ }
        catch (UnauthorizedAccessException) { }
    }

    private sealed class FileLogger : ILogger
    {
        private readonly FileLoggerProvider _owner;
        private readonly string _category;
        public FileLogger(FileLoggerProvider owner, string category) { _owner = owner; _category = category; }
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => logLevel >= LogLevel.Information;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            if (!IsEnabled(logLevel)) return;
            var message = formatter(state, exception);
            // Only the exception type is written, never its message or stack (they may echo request data).
            if (exception is not null) message += $" [{exception.GetType().Name}]";
            _owner.Write($"{DateTime.UtcNow:O} {logLevel,-11} {_category} {LogRedactor.Redact(message)}");
        }
    }
}
