@echo off
setlocal
pushd "%~dp0"
if not exist "dist\planner\index.js" (
  call npm run build
  if errorlevel 1 goto fail
)
echo Use an isolated DSH profile with deepseek-account and deepseek-flash only.
echo Each task still requires review and approval. No changes to desktop settings.
choice /c YN /n /m "Allow this model in the isolated profile? [Y/N] "
if errorlevel 2 goto done
node "bin\agent-rolecast.mjs" panel --dsh --models deepseek-flash --open
if errorlevel 1 goto fail
:done
popd
exit /b 0
:fail
echo Check Node.js 24, the DSH install and your sign-in.
pause
popd
exit /b 1
