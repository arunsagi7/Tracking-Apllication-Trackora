using Trackora.Core.Display;

namespace Trackora.Tests;

public class ClockTextTests
{
    [Fact]
    public void Long_ShowsHoursMinutesSeconds()
    {
        Assert.Equal("06:49:20", ClockText.Long(new TimeSpan(6, 49, 20)));
        Assert.Equal("00:00:00", ClockText.Long(TimeSpan.FromSeconds(-5)));
        Assert.Equal("101:00:00", ClockText.Long(TimeSpan.FromHours(101)));
    }

    [Fact]
    public void Short_SwitchesToHoursAfterAnHour()
    {
        Assert.Equal("04:20", ClockText.Short(new TimeSpan(0, 4, 20)));
        Assert.Equal("min : sec", ClockText.ShortUnit(new TimeSpan(0, 4, 20)));
        Assert.Equal("01:05", ClockText.Short(new TimeSpan(1, 5, 59)));
        Assert.Equal("hr : min", ClockText.ShortUnit(new TimeSpan(1, 5, 59)));
    }

    [Fact]
    public void Ago_IsFriendly()
    {
        var now = new DateTimeOffset(2026, 12, 8, 12, 0, 0, TimeSpan.Zero);
        Assert.Equal("just now", ClockText.Ago(now.AddSeconds(-20), now));
        Assert.Equal("5 min ago", ClockText.Ago(now.AddMinutes(-5), now));
        Assert.Equal("2 h ago", ClockText.Ago(now.AddHours(-2), now));
        Assert.Equal("1 day ago", ClockText.Ago(now.AddDays(-1), now));
    }

    [Fact]
    public void Compact_ForLists()
    {
        Assert.Equal("1h 05m", ClockText.Compact(new TimeSpan(1, 5, 0)));
        Assert.Equal("12m", ClockText.Compact(TimeSpan.FromMinutes(12)));
        Assert.Equal("40s", ClockText.Compact(TimeSpan.FromSeconds(40)));
    }
}

public class AppNamesTests
{
    [Theory]
    [InlineData("msedge", "Microsoft Edge")]
    [InlineData("CHROME.exe", "Google Chrome")]
    [InlineData("Figma", "Figma")]
    [InlineData("", "Unknown")]
    public void Display_UsesFriendlyNames(string raw, string expected) => Assert.Equal(expected, AppNames.Display(raw));
}

public class BreakCountdownTests
{
    [Fact]
    public void CountsDownFromThePlan_ThenCountsUpOnceOver()
    {
        var (h1, c1, o1) = BreakCountdown.Compute(60, TimeSpan.FromSeconds(40));
        Assert.Equal(("Break end in", new TimeSpan(0, 59, 20), false), (h1, c1, o1));
        var (h2, c2, o2) = BreakCountdown.Compute(15, TimeSpan.FromMinutes(17));
        Assert.Equal(("Break over by", TimeSpan.FromMinutes(2), true), (h2, c2, o2));
    }

    [Fact]
    public void UnknownPlans_FallBackToTheDefault()
    {
        Assert.Equal(BreakCountdown.DefaultPlanMinutes, BreakCountdown.Normalize(45));
        Assert.Equal(15, BreakCountdown.Normalize(15));
    }
}
