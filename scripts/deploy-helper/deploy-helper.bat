@echo off
chcp 65001 >nul
cd /d "%~dp0..\.."
where node >nul 2>nul
if errorlevel 1 goto nonode
node scripts\deploy-helper\server.js
goto end
:nonode
echo 找不到 Node.js，請先到 https://nodejs.org 安裝 LTS 版，再重新雙擊這個檔案。
:end
echo.
pause
