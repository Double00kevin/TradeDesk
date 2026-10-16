@echo off
rem TradeDesk one-click launcher. Double-click to start; "TradeDesk.cmd stop" to stop.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\desk\TradeDesk.ps1" %*
