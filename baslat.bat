@echo off
chcp 65001 >nul
title Tayga Gorev Sohbeti
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js kurulu degil. nodejs.org adresinden kurun. & pause & exit /b 1)
start "" http://localhost:4200
node server.js
pause
