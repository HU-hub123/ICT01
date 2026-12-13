@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist "node_modules" (
  echo 第一次启动，正在安装依赖，请稍等...
  call npm install
  if errorlevel 1 goto :fail
)

if not exist ".next\BUILD_ID" (
  echo 正在构建，请稍等...
  call npm run build
  if errorlevel 1 goto :fail
)

start "cognitive-scaffold-server" /min cmd /c "npm run start -- -p 3000"
timeout /t 5 /nobreak >nul
start "" http://localhost:3000

echo.
echo 认知脚手架已启动：http://localhost:3000
echo 服务在最小化的窗口里运行；关闭那个窗口即可停止。
echo.
pause
exit /b 0

:fail
echo.
echo 启动失败，请把上面的报错发给开发者。
pause
exit /b 1
