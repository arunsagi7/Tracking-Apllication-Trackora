using Trackora.Core.Activity;

namespace Trackora.Tests;

internal sealed class FakeDomains : IBrowserDomainProvider
{
    public string? Value { get; set; }
    public int Calls { get; private set; }
    public string? GetDomain(ForegroundApp app) { Calls++; return Value; }
}

public class WebDomainTests
{
    [Theory]
    [InlineData("mail.google.com", "mail.google.com")]
    [InlineData("github.com/arun/repo?tab=1#x", "github.com")]
    [InlineData("https://www.Example.com:8080/private/path?q=secret", "example.com")]
    [InlineData("http://user:pw@intranet.acme.in/a", "intranet.acme.in")]
    [InlineData("192.168.1.5:3000/admin", "192.168.1.5")]
    [InlineData("bücher.de", "xn--bcher-kva.de")]
    [InlineData("chrome://settings", null)]
    [InlineData("edge://newtab", null)]
    [InlineData("about:blank", null)]
    [InlineData("file:///C:/secret.txt", null)]
    [InlineData("how to file taxes", null)]           // search text typed into the address bar
    [InlineData("localhost:5173", null)]
    [InlineData("[::1]:80", null)]
    [InlineData("999.1.1.1", null)]
    [InlineData("a..b", null)]
    [InlineData("-bad.com", null)]
    [InlineData("", null)]
    [InlineData(null, null)]
    public void Normalize_KeepsOnlyTheHost(string? raw, string? expected) => Assert.Equal(expected, WebDomain.Normalize(raw));

    [Theory]
    [InlineData("chrome", true)] [InlineData("msedge", true)] [InlineData("firefox", true)]
    [InlineData("brave", true)] [InlineData("opera", true)] [InlineData("Chrome", true)]
    [InlineData("excel", false)] [InlineData("code", false)] [InlineData(null, false)]
    public void BrowserList(string? name, bool expected) => Assert.Equal(expected, BrowserApps.IsBrowser(name));
}

public class WebsiteTrackerTests
{
    private readonly FakeClock _clock = new();
    private readonly FakeForeground _fg = new();
    private readonly FakeIdle _idle = new();
    private readonly FakeDomains _domains = new();
    private readonly InMemoryActivityQueue _queue = new();
    private readonly Guid _emp = Guid.NewGuid(), _ws = Guid.NewGuid();

    private ActivityTracker Make(bool websites = true)
    {
        var t = new ActivityTracker(_fg, _idle, _clock, _queue, domains: _domains);
        t.Start(_emp, _ws);
        t.WebsiteTracking = websites;
        return t;
    }

    private List<ActivityEvent> Apps() =>
        _queue.Peek(_emp, 1000).Where(e => e.Kind == ActivityKind.App).ToList();

    [Fact]
    public void BrowserSegment_CarriesTheDomain_AndSplitsWhenTheSiteChanges()
    {
        var t = Make();
        _fg.Current = new(20, "chrome"); _domains.Value = "https://github.com/arun"; t.Tick();
        Assert.Equal("github.com", t.CurrentDomain);
        _clock.Advance(60); _domains.Value = "mail.google.com/mail/u/0"; t.Tick();
        _clock.Advance(30); t.Stop();
        var apps = Apps();
        Assert.Equal(["github.com", "mail.google.com"], apps.Select(a => a.Domain).ToArray());
        Assert.Equal([60L, 30L], apps.Select(a => a.DurationSeconds).ToArray());
        Assert.All(apps, a => Assert.Equal("chrome", a.AppName));
    }

    [Fact]
    public void NonBrowser_NeverAsksForADomain()
    {
        var t = Make();
        _fg.Current = new(5, "excel"); _domains.Value = "github.com"; t.Tick();
        _clock.Advance(30); t.Stop();
        Assert.Equal(0, _domains.Calls);
        Assert.Null(Apps().Single().Domain);
    }

    [Fact]
    public void WebsiteTrackingOff_RecordsTheBrowserButNoDomain()
    {
        var t = Make(websites: false);
        _fg.Current = new(20, "chrome"); _domains.Value = "github.com"; t.Tick();
        _clock.Advance(30); t.Stop();
        Assert.Equal(0, _domains.Calls);
        var e = Apps().Single();
        Assert.Equal("chrome", e.AppName); Assert.Null(e.Domain);
    }

    [Fact]
    public void TurningWebsiteTrackingOff_ClosesTheWebsiteSegmentAtOnce()
    {
        var t = Make();
        _fg.Current = new(20, "chrome"); _domains.Value = "github.com"; t.Tick();
        _clock.Advance(40); t.WebsiteTracking = false;
        _clock.Advance(20); t.Tick(); _clock.Advance(20); t.Stop();
        var apps = Apps();
        Assert.Equal("github.com", apps[0].Domain); Assert.Equal(40, apps[0].DurationSeconds);
        Assert.All(apps.Skip(1), a => Assert.Null(a.Domain));
    }

    [Fact]
    public void DomainArrivingJustAfterTheBrowserCameForward_DoesNotSplitTheSegment()
    {
        var t = Make();
        _fg.Current = new(20, "chrome"); _domains.Value = null; t.Tick();
        _clock.Advance(2); _domains.Value = "github.com"; t.Tick();
        _clock.Advance(30); t.Stop();
        var e = Apps().Single();
        Assert.Equal("github.com", e.Domain); Assert.Equal(32, e.DurationSeconds);
    }

    [Fact]
    public void FullAddressFromTheReader_IsReducedBeforeItIsQueued()
    {
        var t = Make();
        _fg.Current = new(20, "msedge"); _domains.Value = "https://portal.acme.in/hr/salary?id=42"; t.Tick();
        _clock.Advance(10); t.Stop();
        Assert.Equal("portal.acme.in", Apps().Single().Domain);
    }

    [Fact]
    public void AReaderFailure_NeverStopsTracking()
    {
        var t = new ActivityTracker(_fg, _idle, _clock, _queue, domains: new ThrowingDomains());
        t.Start(_emp, _ws); t.WebsiteTracking = true;
        _fg.Current = new(20, "firefox"); t.Tick(); _clock.Advance(15); t.Stop();
        var e = Apps().Single();
        Assert.Equal("firefox", e.AppName); Assert.Null(e.Domain);
    }

    private sealed class ThrowingDomains : IBrowserDomainProvider
    {
        public string? GetDomain(ForegroundApp app) => throw new InvalidOperationException("UI Automation failed");
    }
}
