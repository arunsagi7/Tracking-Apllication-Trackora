using Trackora.Core.Abstractions;
using Trackora.Core.Models;
using Trackora.Infrastructure.Http;

namespace Trackora.Infrastructure.Services;

/// <summary>
/// Fetches the signed-in employee's assigned tasks. Read-only: the desktop app only displays them.
/// Uses the same authenticated API client (bearer header, automatic refresh) as every other call.
/// </summary>
public sealed class MyTaskService : IMyTaskService
{
    // The desktop shows a compact list; one page of the most recent assignments is plenty.
    private const int PageSize = 50;

    private readonly IApiClient _api;

    public MyTaskService(IApiClient api) => _api = api;

    public async Task<IReadOnlyList<TaskItem>> GetMyTasksAsync(CancellationToken ct = default)
    {
        var page = await _api
            .SendAsync<Page<TaskItem>>(HttpMethod.Get, $"tasks/mine?page=1&page_size={PageSize}", ct: ct)
            .ConfigureAwait(false);
        return page.Items;
    }
}
