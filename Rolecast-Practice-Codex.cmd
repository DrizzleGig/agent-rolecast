@echo off
setlocal
pushd "%~dp0"
if not exist "dist\planner\index.js" (
  call npm run build
  if errorlevel 1 goto fail
)
node "bin\agent-rolecast.mjs" evaluate --panel codex --open
if errorlevel 1 goto fail
popd
exit /b 0
:fail
echo Rolecast needs Node.js 24 or later. For a source checkout run npm ci and npm run build.
pause
popd
exit /b 1
