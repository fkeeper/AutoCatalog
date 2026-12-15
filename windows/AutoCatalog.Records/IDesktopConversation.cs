namespace AutoCatalog.Records;

// Future desktop adapters issue a new snapshot ID when the session or branch changes.
// No window discovery, process startup or UI automation is performed by this contract.
public sealed record DesktopSnapshot(string SnapshotId, ChatCapture Capture, Scope? Scope, int? TotalTurns);

public interface IDesktopConversation
{
    ValueTask<DesktopSnapshot?> CaptureAsync(CancellationToken cancellation);

    // Reject stale snapshots and missing targets instead of matching by title.
    ValueTask<bool> NavigateAsync(string snapshotId, string itemId, CancellationToken cancellation);
}
