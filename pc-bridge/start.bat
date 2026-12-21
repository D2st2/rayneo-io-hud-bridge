@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动雷鸟 iO 歌词 HUD 电脑桥接服务...
node server.mjs
pause
