<#
.SYNOPSIS
    无限画布局域网 Windows 服务器定时备份脚本（SQLite 在线热备 + 团队资产库 robocopy 增量镜像）
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\scripts\backup-lan-server.ps1 -DataRoot "D:\haukuen-CANVAS\data" -BackupRoot "\\NAS\CanvasBackup"
#>
param(
    [string]$DataRoot = "D:\haukuen-CANVAS\data",
    [string]$TeamAssetRoot = "D:\haukuen-CANVAS\data\team-assets",
    [string]$BackupRoot = "E:\CanvasBackup",
    [int]$KeepDBSnapshots = 14
)

$ErrorActionPreference = "Stop"
$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$dbSource = Join-Path $DataRoot "infinite-canvas.db"
$dbBackupDir = Join-Path $BackupRoot "db-snapshots"
$assetBackupDir = Join-Path $BackupRoot "team-assets"

New-Item -ItemType Directory -Force -Path $dbBackupDir, $assetBackupDir | Out-Null

Write-Output "[$stamp] 1/3 开始热备份 SQLite 数据库..."
if (Test-Path $dbSource) {
    $dbTarget = Join-Path $dbBackupDir "infinite-canvas_$stamp.db"
    if (Get-Command sqlite3 -ErrorAction SilentlyContinue) {
        & sqlite3 $dbSource "VACUUM INTO '$($dbTarget -replace '''','''''')';"
    } elseif (Get-Command python -ErrorAction SilentlyContinue) {
        python -c "import sqlite3, sys; src=sqlite3.connect(sys.argv[1]); dst=sqlite3.connect(sys.argv[2]); src.backup(dst); dst.close(); src.close()" $dbSource $dbTarget
    } else {
        Copy-Item -Path $dbSource -Destination $dbTarget -Force
        if (Test-Path "$dbSource-wal") { Copy-Item -Path "$dbSource-wal" -Destination "$dbTarget-wal" -Force }
    }
    Write-Output "  数据库快照已生成: $dbTarget"

    # 清理超出保留数量的旧数据库快照
    Get-ChildItem -Path $dbBackupDir -Filter "infinite-canvas_*.db" |
        Sort-Object LastWriteTime -Descending |
        Select-Object -Skip $KeepDBSnapshots |
        Remove-Item -Force -ErrorAction SilentlyContinue
} else {
    Write-Warning "未找到数据库文件: $dbSource"
}

Write-Output "[$stamp] 2/3 开始增量镜像团队资产目录（跳过 .thumbs 缩略图缓存）..."
if (Test-Path $TeamAssetRoot) {
    # robocopy 返回码 0-7 均为成功
    & robocopy $TeamAssetRoot $assetBackupDir /MIR /R:2 /W:3 /MT:8 /XD ".thumbs" /NFL /NDL /NP
    if ($LASTEXITCODE -gt 7) {
        throw "robocopy 失败，退出码: $LASTEXITCODE"
    }
    Write-Output "  团队资产目录同步完成 -> $assetBackupDir"
} else {
    Write-Warning "未找到团队资产目录: $TeamAssetRoot"
}

Write-Output "[$stamp] 3/3 全部备份完成！"
