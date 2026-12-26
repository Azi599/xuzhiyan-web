@echo off
chcp 65001 >nul
setlocal
title 许知言 · 知识星图
cd /d "%~dp0"

set "NODE_CMD="
if defined NODE_BIN if exist "%NODE_BIN%" set "NODE_CMD=%NODE_BIN%"
if not defined NODE_CMD (
    for /f "delims=" %%i in ('where node 2^>nul') do (
        if not defined NODE_CMD set "NODE_CMD=%%i"
    )
)
if not defined NODE_CMD (
    echo 未检测到 Node.js，请先安装 Node.js 18 或更高版本：https://nodejs.org/
    pause
    exit /b 1
)

echo 正在启动许知言本地服务...
echo 访问地址: http://127.0.0.1:18790/
echo 关闭本窗口即可停止全部本地服务。
start "" http://127.0.0.1:18790/
"%NODE_CMD%" "server\report_server.mjs"
pause
