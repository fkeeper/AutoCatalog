using System.Reflection;
using System.Runtime.InteropServices;
using Xunit;

namespace AutoCatalog.Tests;

public sealed class ScaffoldTests
{
    [Fact]
    public void RecordsAssemblyLoadsInX64TestProcess()
    {
        // Loading the library should require no database or running browser.
        Assert.Equal(Architecture.X64, RuntimeInformation.ProcessArchitecture);
        var library = Assembly.Load("AutoCatalog.Records");
        Assert.Null(library.EntryPoint);
    }
}
