using AutoCatalog.Records;
using Xunit;
namespace AutoCatalog.Tests;

public sealed class ChatTests
{
    [Fact]
    public void OnlyChatViewBuildsExactTargets()
    {
        List<ChatNode> nodes = [
        new("question","q1","问题一"),new("answer","a1",""),new("heading","h1","步骤"),new("heading","h2","样例"),
 new("question","q2","问题二"),new("answer","a2",""),new("code","x","# 代码"),
 new("question","q3","问题三"),new("answer","a3",""),new("heading","h3","步骤")];
        Assert.Null(ChatReader.Read("Codex", nodes));
        Assert.Null(ChatReader.Read("Work", nodes));
        var view = ChatReader.Read("Chat", nodes)!;
        Assert.NotNull(view);
        Assert.Equal(new[] { 2, 0, 1 }, view.Turns.Select(t => t.Headings.Length));
        Assert.Equal(new[] { 0, 2, 3, 4, 7, 9 }, view.Targets);
    }
}
