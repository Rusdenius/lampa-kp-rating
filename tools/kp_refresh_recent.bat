@echo off
rem Обновление базы: текущий и предыдущий год (задача KpRatingRefreshRecent, раз в 3 дня)
set PATH=C:\Program Files\Git\cmd;%PATH%
cd /d D:\DEV\lampa-kp-rating
py tools\kp_refresh.py recent >> tools\refresh_recent_task.log 2>&1
