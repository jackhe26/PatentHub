# Build an ISO image from a folder using IMAPI2 (no extra tools required).
# Usage: powershell -ExecutionPolicy Bypass -File build-iso.ps1 -Source D:\win7-test -Path D:\win7-test\payload.iso -VolumeName WIN7TEST
param(
    [Parameter(Mandatory = $true)][string]$Source,
    [Parameter(Mandatory = $true)][string]$Path,
    [string]$VolumeName = 'PAYLOAD'
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $Source)) { throw "source folder not found: $Source" }
if (Test-Path -LiteralPath $Path) { Remove-Item -LiteralPath $Path -Force }

$fsi = New-Object -ComObject IMAPI2FS.MsftFileSystemImage
$fsi.FileSystemsToCreate = 3        # IMAPI_FS_FILESYSTEM_ISO9660 | IMAPI_FS_FILESYSTEM_JOLIET
$fsi.VolumeName = $VolumeName
$fsi.Root.AddTree((Resolve-Path -LiteralPath $Source).Path, $false)

$image = $fsi.CreateResultImage().ImageStream
$out = [System.IO.File]::Create($Path)
$buf = New-Object byte[] 65536
$count = 0
try {
    do {
        $image.Read($buf, $buf.Length, [ref]$count) | Out-Null
        if ($count -gt 0) { $out.Write($buf, 0, $count) }
    } while ($count -gt 0)
}
finally {
    $out.Close()
    [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($image)
    [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($fsi)
}

$f = Get-Item -LiteralPath $Path
Write-Host ("ISO created: {0} ({1:N1} MB)" -f $f.FullName, ($f.Length / 1MB))
