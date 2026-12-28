@echo off
chcp 65001 >nul
title AETERNA - preparar lector de Favoritos
cd /d "%~dp0"
node lector.js preparar
pause
