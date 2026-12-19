@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0" || exit /b 1
title Horoof - Local device test
set "ONLINE="
set "RENDER="
set "RENDER_EXTERNAL_URL="
set "PUBLIC_URL="
set "HOROOF_SUPERVISED="
set "NODE=node"
if exist "runtime\node.exe" set "NODE=runtime\node.exe"
if not exist "data\device-test\" mkdir "data\device-test"
if not exist "data\device-test\" exit /b 1
echo اختبار الأجهزة على الشبكة المحلية فقط. حفظ منفصل وبنوك للقراءة فقط.
echo لإيقاف الاختبار وحفظه اضغط Ctrl+C قبل إغلاق النافذة.
"%NODE%" server\index.js --host 0.0.0.0 --port 3010 --fixed-port --short-port 0 --no-tunnel --no-port-file --state-file data\device-test\state.json --read-only-banks --open-screen
if errorlevel 1 pause
