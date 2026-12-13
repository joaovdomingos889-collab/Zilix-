@echo off
chcp 65001 >nul
title Zilix Certificados - Demonstracao
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo O Node.js nao foi encontrado. Instale em https://nodejs.org e abra este arquivo de novo.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Instalando dependencias pela primeira vez. Isso leva alguns minutos...
  call npm install
  if errorlevel 1 (
    echo Falha na instalacao. Tire um print desta janela e envie ao Claude.
    pause
    exit /b 1
  )
)
echo.
echo Abrindo o navegador em instantes. Para PARAR, feche esta janela.
start "" cmd /c "timeout /t 25 >nul & start http://localhost:3000"
call npm run demo
pause
