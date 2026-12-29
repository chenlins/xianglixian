@echo off
chcp 65001 >nul
cd /d "%~dp0"
node desktop.mjs --no-open
if errorlevel 1 pause
