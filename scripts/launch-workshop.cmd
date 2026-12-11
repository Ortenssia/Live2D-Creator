@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Grimoire Atelier - 魔导工坊

if not defined PORT set "PORT=3470"
set "WORKSHOP_DIR="

if exist "%~dp0..\Workshop\package.json" (
    for %%I in ("%~dp0..\Workshop") do set "WORKSHOP_DIR=%%~fI"
) else if exist "%~dp0..\package.json" (
    for %%I in ("%~dp0..") do set "WORKSHOP_DIR=%%~fI"
) else if exist "%~dp0package.json" (
    for %%I in ("%~dp0.") do set "WORKSHOP_DIR=%%~fI"
)

if not defined WORKSHOP_DIR (
    echo [错误] 未找到 Workshop 目录，请确认此入口位于 E:\Elaina\Startup 或 Workshop\scripts 下。
    pause
    exit /b 1
)

where node >nul 2>&1
if errorlevel 1 (
    echo [错误] 未检测到 Node.js，请先安装 Node.js 18+ 后重试。
    pause
    exit /b 1
)

rem If Atelier is already running on PORT, just open the browser and exit cleanly.
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:%PORT%/api/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { Start-Process 'http://localhost:%PORT%'; exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 (
    echo [魔导工坊] 已在 http://localhost:%PORT% 运行，已为你打开浏览器。
    exit /b 0
)

pushd "%WORKSHOP_DIR%"

if not exist "node_modules" (
    echo [魔导工坊] 首次启动，正在安装依赖...
    call npm install
    if errorlevel 1 (
        echo [错误] 依赖安装失败。
        popd
        pause
        exit /b 1
    )
)

if not exist "dist\index.html" (
    echo [魔导工坊] 正在构建前端资源...
    call npm run build
    if errorlevel 1 (
        echo [错误] 前端构建失败。
        popd
        pause
        exit /b 1
    )
)

echo ==================================================
echo   魔导工坊 · Grimoire Atelier
echo   地址: http://localhost:%PORT%
echo   提示: 关闭此窗口即可停止工坊服务
echo ==================================================

if not "%ATELIER_NO_BROWSER%"=="1" (
    start "" /b powershell -NoProfile -Command "for ($i = 0; $i -lt 40; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:%PORT%/api/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { Start-Process 'http://localhost:%PORT%'; break } } catch {}; Start-Sleep -Milliseconds 300 }"
)

call npm run start
set "EXIT_CODE=%ERRORLEVEL%"
popd

if not "%EXIT_CODE%"=="0" (
    echo [魔导工坊] 服务异常退出（退出码 %EXIT_CODE%）。
    pause
)
exit /b %EXIT_CODE%
