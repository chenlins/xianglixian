@echo off
chcp 65001 >nul
cd /d "%~dp0"
node desktop.mjs --ports
if errorlevel 1 pause
